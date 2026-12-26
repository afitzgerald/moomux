use moomux_client::{Action, Endpoint};
use serde_json::{json, Value};
use std::{cell::Cell, io, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};

const SEND_PROMPT: &str =
    r#"{"method":"SendPrompt","args":{"id":"p:claude","prompt":"Check both files."}}"#;
const SEND_CODEX_REPLY: &str = r#"{"method":"SendCodexReply","args":{"id":"p:codex","thread":"thread-1","token":"opaque-token","prompt":"Check both files."}}"#;

const STOP_CHAT_TURN: &str =
    r#"{"method":"StopChatTurn","args":{"id":"p:codex","thread":"thread-1","token":"one-turn"}}"#;
const STEER_CHAT_TURN: &str = r#"{"method":"SteerChatTurn","args":{"id":"p:codex","thread":"thread-1","token":"steer-one-turn","prompt":"Check both files."}}"#;
const CHAT_WRITES: [&str; 4] = [
    SEND_PROMPT,
    SEND_CODEX_REPLY,
    STOP_CHAT_TURN,
    STEER_CHAT_TURN,
];
const OPEN_CHAT_QUESTION: &str = r#"{"method":"OpenChatQuestion","args":{"id":"p:codex","thread":"thread-1","token":"question-offer"}}"#;
const ANSWER_CHAT_QUESTION: &str = r#"{"method":"AnswerChatQuestion","args":{"id":"p:codex","thread":"thread-1","token":"option-seal"}}"#;

async fn fixture() -> (TcpListener, Endpoint) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
    };
    (listener, endpoint)
}

async fn read_request(listener: &TcpListener, expected: &str) -> BufReader<tokio::net::TcpStream> {
    let mut peer = BufReader::new(listener.accept().await.unwrap().0);
    let mut request = String::new();
    peer.read_line(&mut request).await.unwrap();
    assert!(request.ends_with('\n'));
    assert_eq!(
        serde_json::from_str::<Value>(&request).unwrap(),
        serde_json::from_str::<Value>(expected).unwrap()
    );
    peer
}

async fn action_round_trip(request: &str, response: &str) -> io::Result<Value> {
    let (listener, endpoint) = fixture().await;
    let action: Action = serde_json::from_str(request).unwrap();
    let received = Cell::new(false);
    let peer = async {
        let mut peer = read_request(&listener, request).await;
        received.set(true);
        peer.write_all(response.as_bytes()).await.unwrap();
        drop(peer);
        listener.accept().await.unwrap();
        panic!("client sent another request after {request}");
    };
    let reply = timeout(Duration::from_secs(5), async {
        tokio::select! {
            reply = endpoint.action(action) => reply,
            _ = peer => unreachable!(),
        }
    })
    .await
    .expect("client did not finish after the peer closed");
    assert!(received.get(), "client did not send {request}");
    reply
}

#[tokio::test]
async fn codex_reads_keep_the_exact_opt_ins_and_reply_capabilities() {
    for (request, response) in [
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex"}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"items":[{"id":"512","role":"assistant","kind":"text","ts":"","text":"Done."}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true}}"#,
            r#"{"result":{"thread":"","more":false,"items":[],"choices":[{"thread":"thread-1","title":"Check the receipt","started_at":"2025-11-01T12:00:00Z"}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"choice":"thread-1"}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"items":[{"id":"512","role":"assistant","kind":"text","ts":"","text":"Done."}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"check_reply":true}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_token":"opaque-token","items":[{"id":"512","role":"assistant","kind":"text","ts":"","text":"Done.","extra":{"format":2}}],"extra":{"revision":3}},"future_metadata":true}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"check_reply":true}}"#,
            r#"{"result":{"thread":"thread-1","more":true,"reply_busy":true,"items":[{"id":"1024","role":"user","kind":"text","ts":"","text":"Check both files.","cut":true}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"check_reply":true}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"items":[{"id":"512","role":"assistant","kind":"text","ts":"","text":"Still available."}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","check_reply":true,"check_actions":["stop"]}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_busy":true,"items":[{"id":"512","role":"user","kind":"text","ts":"","text":"Check the files."}],"actions":{"stop":{"token":"one-turn"},"future":{}}}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","check_reply":true,"check_actions":["stop","question"]}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_busy":true,"waiting_for":"input","items":[{"id":"512","role":"user","kind":"text","ts":"","text":"Check the files."}],"actions":{"stop":{"token":"one-turn"},"question":{"token":"question-offer"}}}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","check_reply":true,"check_actions":["stop","question"]}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_busy":true,"waiting_for":"input","items":[{"id":"512","role":"user","kind":"text","ts":"","text":"Check the files."}],"actions":{"stop":{"token":"one-turn"}}}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","check_reply":true,"check_actions":["stop","question","steer"]}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_busy":true,"items":[{"id":"512","role":"user","kind":"text","ts":"","text":"Check the files."}],"actions":{"stop":{"token":"one-turn"},"steer":{"token":"steer-one-turn"}}}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","check_reply":true,"check_actions":["stop","question","steer"]}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"reply_busy":true,"items":[{"id":"512","role":"user","kind":"text","ts":"","text":"Check the files."}],"actions":{"stop":{"token":"one-turn"}}}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"work":true}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"revision":"seen","work_cut":true,"items":[{"id":"512:0","role":"assistant","kind":"tool_call","ts":"2025-11-01T12:00:01.120Z","tool":"shell","tool_id":"exec-1","summary":"go test ./...","text":"{\"command\":\"go test ./...\"}"},{"id":"512:1","role":"user","kind":"tool_result","ts":"2025-11-01T12:00:09.340Z","tool_id":"exec-1","text":"ok"}]}}"#,
        ),
        (
            r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"check_reply":true,"work":true,"revision":"seen"}}"#,
            r#"{"result":{"thread":"thread-1","more":false,"revision":"seen","unchanged":true,"reply_busy":true,"items":[]}}"#,
        ),
        (
            r#"{"method":"ConversationHistory","args":{"id":"p:codex","before":"opaque-cursor","work":true}}"#,
            r#"{"result":{"reset":false,"more":false,"items":[{"id":"128:0","role":"assistant","kind":"thinking","ts":"2025-11-01T11:59:00.000Z","text":"Check the cache first."}]}}"#,
        ),
    ] {
        let expected: Value = serde_json::from_str(response).unwrap();
        assert_eq!(
            action_round_trip(request, response).await.unwrap(),
            expected["result"],
            "{request}"
        );
    }

    let request = r#"{"method":"CodexMessages","args":{"id":"p:codex","allow_choices":true,"choice":"thread-1"}}"#;
    let refusal = r#"{"err":"selected conversation no longer available"}"#;
    assert_eq!(
        action_round_trip(request, refusal)
            .await
            .unwrap_err()
            .to_string(),
        "selected conversation no longer available"
    );
}

#[tokio::test]
async fn opening_a_chat_question_preserves_the_card_and_refusals() {
    let card = r#"{"result":{"header":"Album","question":"Which album?","options":[{"label":"Trips","description":"Travel photos.","token":"option-seal"},{"label":"Family","token":"other-option-seal"}],"extra":{"future":true}}}"#;
    let expected: Value = serde_json::from_str(card).unwrap();
    assert_eq!(
        action_round_trip(OPEN_CHAT_QUESTION, card).await.unwrap(),
        expected["result"]
    );
    assert_eq!(
        action_round_trip(
            OPEN_CHAT_QUESTION,
            r#"{"err":"unknown method \"OpenChatQuestion\""}"#,
        )
        .await
        .unwrap_err()
        .to_string(),
        "unknown method \"OpenChatQuestion\""
    );
}

#[tokio::test]
async fn answering_a_chat_question_requires_a_resolution_and_never_retries() {
    for (response, expected) in [
        (
            r#"{"result":{"resolved":true,"extra":{"future":true}}}"#,
            json!({"resolved":true,"extra":{"future":true}}),
        ),
        (
            r#"{"result":{"unconfirmed":true,"extra":{"future":true}}}"#,
            json!({"unconfirmed":true,"extra":{"future":true}}),
        ),
    ] {
        assert_eq!(
            action_round_trip(ANSWER_CHAT_QUESTION, response)
                .await
                .unwrap(),
            expected
        );
    }
    for response in [
        "",
        r#"{"result":{"resolved":"#,
        r#"{"result":{"ok":true}}"#,
        r#"{"result":{"resolved":"true"}}"#,
        r#"{"result":{"resolved":true,"unconfirmed":true}}"#,
        r#"{"result":{"resolved":true,"ok":false}}"#,
        r#"{"result":{"resolved":true},"err":false}"#,
    ] {
        assert_eq!(
            action_round_trip(ANSWER_CHAT_QUESTION, response)
                .await
                .unwrap(),
            json!({"unconfirmed":true}),
            "{response}"
        );
    }
    let refusal = r#"{"result":{"resolved":true},"err":"question changed during verification"}"#;
    assert_eq!(
        action_round_trip(ANSWER_CHAT_QUESTION, refusal)
            .await
            .unwrap_err()
            .to_string(),
        "question changed during verification"
    );
}

#[tokio::test]
async fn claude_stream_preserves_legacy_frames_and_opaque_history_cursor() {
    for first in [
        r#"{"reset":true,"more":true,"items":[{"id":"m:0","ts":"","role":"user","kind":"text","text":"Check the receipt."}]}"#,
        r#"{"reset":true,"transcript":"opaque-transcript","more":true,"before":"opaque-cursor","recap":{"request":"Check the receipt."},"items":[{"id":"m:0","ts":"","role":"user","kind":"text","text":"Check the receipt.","annotation":{"future":true}}]}"#,
    ] {
        let (listener, endpoint) = fixture().await;
        let since = r#"{"reset":false,"more":false,"items":[{"id":"n:0","ts":"","role":"assistant","kind":"text","text":"Done."}]}"#;
        let request = r#"{"method":"Conversation","args":{"id":"p:claude","draft":true}}"#;
        let server = async {
            let mut peer = read_request(&listener, request).await;
            peer.write_all(
                format!("{{\"result\":{{\"ok\":true}}}}\n{first}\n{since}\n").as_bytes(),
            )
            .await
            .unwrap();
            if first.contains("opaque-cursor") {
                let mut history = read_request(
                    &listener,
                    r#"{"method":"ConversationHistory","args":{"id":"p:claude","before":"opaque-cursor"}}"#,
                )
                .await;
                history.write_all(br#"{"result":{"reset":false,"more":false,"items":[{"id":"older:0","ts":"","role":"user","kind":"text","text":"Original question."}]}}"#)
                    .await
                    .unwrap();
            }
        };
        let client = async {
            let mut stream = endpoint.conversation("p:claude").await.unwrap();
            let opening = stream.next_frame().await.unwrap();
            assert_eq!(opening, serde_json::from_str::<Value>(first).unwrap());
            if let Some(before) = opening["before"].as_str() {
                let history = endpoint
                    .action(Action::ConversationHistory {
                        id: "p:claude".into(),
                        before: before.into(),
                        work: None,
                    })
                    .await
                    .unwrap();
                assert_eq!(
                    history,
                    json!({"reset":false,"more":false,"items":[{"id":"older:0","ts":"","role":"user","kind":"text","text":"Original question."}]})
                );
            }
            assert_eq!(
                stream.next_frame().await.unwrap(),
                serde_json::from_str::<Value>(since).unwrap()
            );
        };
        timeout(Duration::from_secs(5), async {
            tokio::join!(client, server)
        })
        .await
        .expect("chat stream or history request did not finish");
    }
}

#[tokio::test]
async fn chat_writes_keep_confirmation_uncertainty_and_explicit_refusals() {
    for request in CHAT_WRITES {
        for (response, outcome) in [
            (
                r#"{"result":{"ok":true,"extra":{"future":true}}}"#,
                json!({"ok":true,"extra":{"future":true}}),
            ),
            (
                r#"{"result":{"unconfirmed":true,"extra":{"future":true}}}"#,
                json!({"unconfirmed":true,"extra":{"future":true}}),
            ),
        ] {
            assert_eq!(action_round_trip(request, response).await.unwrap(), outcome);
        }
        for response in [
            r#"{"result":{"ok":true},"err":"session changed during verification"}"#,
            r#"{"result":{"ok":true},"err":"session changed during verification","code":{"future":true}}"#,
        ] {
            assert_eq!(
                action_round_trip(request, response)
                    .await
                    .unwrap_err()
                    .to_string(),
                "session changed during verification"
            );
        }
    }
    assert_eq!(
        action_round_trip(
            SEND_CODEX_REPLY,
            r#"{"err":"unknown method \"SendCodexReply\""}"#
        )
        .await
        .unwrap_err()
        .to_string(),
        "unknown method \"SendCodexReply\""
    );
}

#[tokio::test]
async fn broken_chat_write_acknowledgements_leave_delivery_unconfirmed() {
    for request in CHAT_WRITES {
        for response in ["", r#"{"result":{"ok":"#, "invalid json"] {
            let reply = action_round_trip(request, response).await;
            assert_eq!(reply.unwrap(), json!({"unconfirmed":true}), "{response}");
        }
    }
}

#[tokio::test]
async fn reset_after_chat_request_starts_leaves_delivery_unconfirmed() {
    for request in [SEND_PROMPT, SEND_CODEX_REPLY, STEER_CHAT_TURN] {
        let mut message: Value = serde_json::from_str(request).unwrap();
        message["args"]["prompt"] = "x".repeat(64 * 1024).into();
        let action = serde_json::from_value(message).unwrap();
        let (listener, endpoint) = fixture().await;
        let server = async {
            let (mut peer, _) = listener.accept().await.unwrap();
            assert_eq!(peer.read_u8().await.unwrap(), b'{');
            socket2::SockRef::from(&peer)
                .set_linger(Some(Duration::ZERO))
                .unwrap();
        };
        let (response, ()) = timeout(Duration::from_secs(5), async {
            tokio::join!(endpoint.action(action), server)
        })
        .await
        .expect("chat write did not finish after the reset");
        assert_eq!(response.unwrap(), json!({"unconfirmed":true}));
    }
}

#[tokio::test]
async fn ambiguous_chat_write_acknowledgements_leave_delivery_unconfirmed() {
    for request in CHAT_WRITES {
        for response in [
            r#"{}"#,
            r#"{"result":null}"#,
            r#"{"result":[]}"#,
            r#"{"result":{}}"#,
            r#"{"result":{"ok":"true"}}"#,
            r#"{"result":{"ok":false}}"#,
            r#"{"result":{"ok":true,"unconfirmed":true}}"#,
            r#"{"result":{"ok":true,"unconfirmed":"true"}}"#,
            r#"{"result":{"ok":true},"err":false}"#,
        ] {
            let reply = action_round_trip(request, response).await;
            assert_eq!(reply.unwrap(), json!({"unconfirmed":true}), "{response}");
        }
    }
}

#[tokio::test]
async fn chat_write_connection_failure_stays_an_error() {
    // The endpoint rejects documentation addresses before opening a socket.
    let endpoint = Endpoint::Tcp {
        host: "192.0.2.1".into(),
        port: 9,
    };
    for request in CHAT_WRITES {
        let action = serde_json::from_str(request).unwrap();
        let error = timeout(Duration::from_secs(5), endpoint.action(action))
            .await
            .unwrap()
            .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
    }
}
