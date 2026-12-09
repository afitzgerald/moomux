use moomux_client::Endpoint;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

async fn server() -> (TcpListener, Endpoint) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
    };
    (listener, endpoint)
}

// The core sends its first snapshot on its next tick, up to 2 s away, unless
// asked: the list stayed empty that long on every launch and reconnect.
#[tokio::test]
async fn watch_asks_for_its_first_snapshot_at_once() {
    let (listener, endpoint) = server().await;
    let daemon = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        assert_eq!(line, "{\"method\":\"Watch\"}\n");
        line.clear();
        tokio::time::timeout(std::time::Duration::from_secs(1), peer.read_line(&mut line))
            .await
            .expect("no nudge after the Watch request")
            .unwrap();
        assert_eq!(line, "{\"nudge\":true}\n");
    };
    let client = async { endpoint.watch().await.unwrap() };
    tokio::join!(daemon, client);
}

#[tokio::test]
async fn watch_nudge_keeps_the_same_socket_and_buffered_frames() {
    let (listener, endpoint) = server().await;
    let daemon = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        assert_eq!(line, "{\"method\":\"Watch\"}\n");
        line.clear();
        peer.read_line(&mut line).await.unwrap(); // watch()'s own first nudge
        assert_eq!(line, "{\"nudge\":true}\n");
        peer.write_all(b"{\"sessions\":[],\"views\":{}}\n{\"sessions\":[],\"views\":{},\"err\":\"buffered\"}\n")
            .await.unwrap();
        line.clear();
        peer.read_line(&mut line).await.unwrap();
        assert_eq!(line, "{\"nudge\":true}\n");
        peer.write_all(b"{\"sessions\":[],\"views\":{},\"err\":\"refreshed\"}\n").await.unwrap();
    };
    let client = async {
        let mut watch = endpoint.watch().await.unwrap();
        assert!(watch.next_snapshot().await.unwrap().err.is_none());
        watch.nudge().await.unwrap();
        assert_eq!(watch.next_snapshot().await.unwrap().err.as_deref(), Some("buffered"));
        assert_eq!(watch.next_snapshot().await.unwrap().err.as_deref(), Some("refreshed"));
    };
    tokio::join!(daemon, client);
}

#[tokio::test]
async fn ghostty_config_wire_formats() {
    let (listener, endpoint) = server().await;
    for reply in [
        include_str!("../../../tests/fixtures/ghostty-config.json"),
        r#"{"result":{}}"#,
        r#"{"result":{"ghostty":{"text":"","files":[]}}}"#,
        r#"{"err":"unknown method \"GhosttyConfig\""}"#,
        r#"{"err":"temporarily unavailable"}"#,
    ] {
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut request = String::new();
            peer.read_line(&mut request).await.unwrap();
            assert_eq!(request, "{\"method\":\"GhosttyConfig\"}\n");
            let line: serde_json::Value = serde_json::from_str(reply).unwrap();
            peer.write_all(line.to_string().as_bytes()).await.unwrap();
            line
        };
        let (answer, wire) = tokio::join!(endpoint.action(moomux_client::Action::GhosttyConfig), serve);
        if let Some(error) = wire["err"].as_str() {
            assert_eq!(answer.unwrap_err().to_string(), error);
        } else {
            assert_eq!(answer.unwrap(), wire["result"]);
        }
    }
}

#[tokio::test]
async fn attach_preserves_first_frame_and_keystroke_channel() {
    let (listener, endpoint) = server().await;
    let daemon = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&line).unwrap(),
            serde_json::json!({"method":"Attach","args":{"id":"demo","cols":80,"rows":24}})
        );
        peer.write_all(b"{\"result\":{\"ok\":true,\"attach\":\"token\"}}\n\x1b\xff")
            .await
            .unwrap();
        assert_eq!(peer.read_u8().await.unwrap(), b'y');
        assert!(peer.read_u8().await.is_err());
    });
    let mut pane = endpoint.attach("demo", 80, 24).await.unwrap();
    assert_eq!(pane.resize_token.as_deref(), Some("token"));
    assert_eq!(pane.stream.read_u16().await.unwrap(), 0x1bff);
    pane.stream.write_all(b"y").await.unwrap();
    drop(pane);
    daemon.await.unwrap();
}

#[tokio::test]
async fn failed_list_is_not_an_empty_list() {
    let (listener, endpoint) = server().await;
    let daemon = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"method\":\"Sessions\"}\n");
        peer.write_all(br#"{"err":"store unavailable"}"#)
            .await
            .unwrap();
    });
    assert_eq!(
        endpoint.sessions().await.unwrap_err().to_string(),
        "store unavailable"
    );
    daemon.await.unwrap();
}

// A bridge in front of the core (socat with its 0.5 s default, WSL's localhost
// relay) can drop the reply once the client half-closes. The fake drops it the
// same way, so a client that half-closes fails here.
#[tokio::test]
async fn one_shot_call_keeps_its_write_side_open() {
    let (listener, endpoint) = server().await;
    let daemon = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        let mut more = [0u8; 1];
        let wait = std::time::Duration::from_millis(200);
        if let Ok(Ok(0)) = tokio::time::timeout(wait, peer.read(&mut more)).await {
            return; // half-closed: drop the connection unanswered
        }
        peer.write_all(br#"{"result":{"sessions":[]}}"#)
            .await
            .unwrap();
    });
    assert!(endpoint.sessions().await.unwrap().is_empty());
    daemon.await.unwrap();
}

#[tokio::test]
async fn resize_compatibility_on_the_wire() {
    let (listener, endpoint) = server().await;
    for token in [None, Some(""), Some("issued-token")] {
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            let mut ack = serde_json::json!({"result":{"ok":true}});
            if let Some(value) = token {
                ack["result"]["attach"] = value.into();
            }
            peer.write_all(format!("{ack}\n").as_bytes()).await.unwrap();
        };
        let (pane, ()) = tokio::join!(endpoint.attach("s", 80, 24), serve);
        assert_eq!(
            pane.unwrap().resize_token.as_deref(),
            token.filter(|s| !s.is_empty())
        );
    }
    for refused in [false, true] {
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&line).unwrap(),
                serde_json::json!({"method":"ResizeAttach","args":{"attach":"issued-token","cols":96,"rows":32}})
            );
            let reply = if refused {
                r#"{"err":"ResizeAttach unsupported"}"#
            } else {
                r#"{"result":{"ok":true}}"#
            };
            peer.write_all(reply.as_bytes()).await.unwrap();
        };
        let (reply, ()) = tokio::join!(endpoint.resize("issued-token", 96, 32), serve);
        assert_eq!(
            reply.err().map(|e| e.to_string()),
            refused.then(|| "ResizeAttach unsupported".into())
        );
    }
}

#[tokio::test]
async fn watch_keeps_sessions_when_optional_update_metadata_is_missing_or_malformed() {
    let (listener, endpoint) = server().await;
    let daemon = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"method\":\"Watch\"}\n");
        // Read watch()'s nudge: closing with it unread resets the socket,
        // and the client can lose the snapshots still in flight.
        request.clear();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"nudge\":true}\n");
        for update in [
            None,
            Some(serde_json::json!({"latest":42})),
            Some(serde_json::json!({"current":"0.6.99","latest":"0.6.106","url":"https://example.invalid"})),
        ] {
            let mut frame = serde_json::json!({"views":{}, "sessions":[{"name":"Fixture","project":"p","id":"fixture"}]});
            if let Some(update) = update {
                frame["update_available"] = update;
            }
            peer.write_all(format!("{frame}\n").as_bytes()).await.unwrap();
        }
    });
    let mut watch = endpoint.watch().await.unwrap();
    for available in [false, false, true] {
        let frame = watch.next_snapshot().await.unwrap();
        assert_eq!(frame.sessions.unwrap()[0].id, "fixture");
        let wire = serde_json::to_value(frame.update_available).unwrap();
        if available {
            assert_eq!(wire, serde_json::json!({"current":"0.6.99","latest":"0.6.106"}));
        } else {
            assert!(wire.is_null());
        }
    }
    daemon.await.unwrap();
}

#[tokio::test]
async fn watcher_warning_preserves_sessions_and_the_next_snapshot_replaces_them() {
    let (listener, endpoint) = server().await;
    let daemon = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"method\":\"Watch\"}\n");
        // Read watch()'s nudge: closing with it unread resets the socket,
        // and the client can lose the snapshots still in flight.
        request.clear();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"nudge\":true}\n");
        let snapshots = [
            r#"{"views":{},"sessions":[{"id":"1","name":"trial","project":"p","agent":"codex"}],"err":"agent data unavailable"}"#,
            r#"{"views":{},"sessions":[]}"#,
        ];
        for snapshot in snapshots {
            peer.write_all(snapshot.as_bytes()).await.unwrap();
            peer.write_all(b"\n").await.unwrap();
        }
    });
    let mut watch = endpoint.watch().await.unwrap();
    let first = watch.next_snapshot().await.unwrap();
    assert_eq!(first.err.as_deref(), Some("agent data unavailable"));
    let sessions = first.sessions.unwrap();
    assert_eq!(sessions[0].id, "1");
    assert_eq!(sessions[0].agent.as_deref(), Some("codex"));
    assert!(watch
        .next_snapshot()
        .await
        .unwrap()
        .sessions
        .unwrap()
        .is_empty());
    assert!(watch.next_snapshot().await.is_err());
    daemon.await.unwrap();
}

#[tokio::test]
async fn reattach_retries_transport_failures_and_stops_on_core_refusal() {
    use std::time::Duration;
    assert_eq!(
        (0..6).map(|n| moomux_client::reconnect_delay(n).as_secs()).collect::<Vec<_>>(),
        [1, 2, 4, 8, 8, 8]
    );
    let (listener, endpoint) = server().await;
    let daemon = async {
        // Two dropped connections, then an acknowledged AttachExisting.
        for _ in 0..2 {
            drop(listener.accept().await.unwrap().0);
        }
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        assert!(line.contains("AttachExisting"));
        peer.write_all(b"{\"result\":{\"ok\":true,\"attach\":\"t\"}}\n").await.unwrap();
        // Then the core says the session is gone: no more retries.
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        line.clear();
        peer.read_line(&mut line).await.unwrap();
        peer.write_all(b"{\"err\":\"no such session\"}\n").await.unwrap();
    };
    let client = async {
        let none = |_| Duration::ZERO;
        let attached = endpoint.reattach("a", 80, 24, none).await.unwrap();
        assert_eq!(attached.resize_token.as_deref(), Some("t"));
        let gone = endpoint.reattach("a", 80, 24, none).await.err().unwrap();
        assert_eq!(gone.to_string(), "no such session");
    };
    tokio::join!(daemon, client);
}

#[tokio::test]
async fn attach_existing_falls_back_to_live_checked_attach_on_older_cores() {
    use std::time::Duration;
    let (listener, endpoint) = server().await;
    // Each request is one connection: read its line, answer, return the line.
    let answer = |reply: &'static str| {
        let listener = &listener;
        async move {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            peer.write_all(reply.as_bytes()).await.unwrap();
            peer.shutdown().await.unwrap();
            serde_json::from_str::<serde_json::Value>(&line).unwrap()
        }
    };
    let unknown = "{\"err\":\"unknown method \\\"AttachExisting\\\"\"}\n";
    let none = |_| Duration::ZERO;

    // (a) A dropped Capture reply is reported as a disconnect. A new attempt
    // checks liveness again before falling back to Attach.
    let daemon = async {
        assert_eq!(answer(unknown).await["method"], "AttachExisting");
        assert_eq!(answer("").await["method"], "Capture");
        assert_eq!(answer(unknown).await["method"], "AttachExisting");
        let capture = answer("{\"result\":{\"screens\":{\"a\":\"\"}}}\n").await;
        assert_eq!(capture, serde_json::json!({"method":"Capture","args":{"ids":["a"]}}));
        let attach = answer("{\"result\":{\"ok\":true,\"attach\":\"t\"}}\nFRAME").await;
        assert_eq!(attach["method"], "Attach");
        assert_eq!(attach["args"]["id"], "a");
    };
    // Bounded so a missing fallback fails instead of hanging on the next accept.
    let client = async {
        let error = endpoint.attach_existing("a", 80, 24).await.err().unwrap();
        assert_eq!(error.kind(), std::io::ErrorKind::UnexpectedEof);
        assert_eq!(
            error.to_string(),
            "The computer disconnected before sending a complete reply."
        );
        endpoint.attach_existing("a", 80, 24).await
    };
    let (_, attached) = tokio::time::timeout(Duration::from_secs(5), async { tokio::join!(daemon, client) })
        .await
        .expect("fallback never sent Capture and Attach");
    let mut attached = attached.unwrap();
    assert_eq!(attached.resize_token.as_deref(), Some("t"));
    let mut frame = String::new();
    attached.stream.read_to_string(&mut frame).await.unwrap();
    assert_eq!(frame, "FRAME");

    // (b) Parked session: Capture omits it, so no Attach and no retry.
    let daemon = async {
        assert_eq!(answer(unknown).await["method"], "AttachExisting");
        assert_eq!(answer("{\"result\":{\"screens\":{}}}\n").await["method"], "Capture");
    };
    let (_, gone) = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(daemon, endpoint.reattach("a", 80, 24, none))
    })
    .await
    .expect("fallback never sent Capture");
    assert_eq!(gone.err().unwrap().to_string(), "Session is no longer live");
    let more = tokio::time::timeout(Duration::from_millis(200), listener.accept()).await;
    assert!(more.is_err(), "sent another request after the live check failed");
}

#[tokio::test]
async fn conversation_streams_frames() {
    let (listener, endpoint) = server().await;
    let daemon = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        let request: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(request, serde_json::json!({"method":"Conversation","args":{"id":"moomux:a"}}));
        // The ok line and the first frames arrive in one packet: none may be lost.
        peer.write_all(b"{\"result\":{\"ok\":true}}\n{\"reset\":true,\"more\":true,\"items\":[{\"id\":\"u:0\",\"kind\":\"text\"}]}\n{\"reset\":false,\"more\":false,\"items\":[]}\n")
            .await.unwrap();
    };
    let client = async {
        let mut chat = endpoint.conversation("moomux:a").await.unwrap();
        let first = chat.next_frame().await.unwrap();
        assert_eq!(first["reset"], true);
        assert_eq!(first["items"][0]["id"], "u:0");
        assert_eq!(chat.next_frame().await.unwrap()["reset"], false);
        chat
    };
    let (_, mut chat) = tokio::join!(daemon, client);
    let end = chat.next_frame().await.unwrap_err();
    assert_eq!(end.kind(), std::io::ErrorKind::UnexpectedEof);
}

#[tokio::test]
async fn conversation_reports_unknown_method() {
    let (listener, endpoint) = server().await;
    let daemon = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        peer.write_all(b"{\"err\":\"unknown method \\\"Conversation\\\"\"}\n").await.unwrap();
    };
    let (_, result) = tokio::join!(daemon, endpoint.conversation("moomux:a"));
    let err = result.err().expect("an older core refuses Conversation");
    assert_eq!(err.to_string(), "unknown method \"Conversation\"");
}

// A computer's LAN or public address must never get a connection, however the
// platform routes it. Port 9 on a documentation address would hang if tried.
#[tokio::test]
async fn tcp_refuses_addresses_outside_the_tailnet() {
    for host in ["192.0.2.1", "198.51.100.7", "2001:db8::1"] {
        let endpoint = Endpoint::Tcp { host: host.into(), port: 9 };
        let err = tokio::time::timeout(std::time::Duration::from_secs(1), endpoint.sessions())
            .await
            .expect("a non-tailnet address must fail at once")
            .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied, "{host}");
        assert!(err.to_string().contains("only connects through Tailscale"));
    }
}
