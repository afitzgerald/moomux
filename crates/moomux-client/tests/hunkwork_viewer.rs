use moomux_client::{Action, Endpoint};
use serde_json::{json, Value};
use std::process::{Command, Stdio};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

// Upstream v0.1.0, rust/tests/fixtures/multi-file.diff, byte-for-byte.
const PATCH: &str = include_str!("../../../tests/fixtures/hunkwork-multi-file.diff");

async fn diff_reply(patch: &str, truncated: bool) -> Value {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let endpoint = Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
    };
    let serve = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&request).unwrap(),
            json!({"method":"Diff","args":{"id":"7"}})
        );
        let wire = json!({"result":{
            "ok":true, "base":"main", "uncommitted":["added.go"],
            "patch":patch, "truncated":truncated
        }});
        peer.write_all(wire.to_string().as_bytes()).await.unwrap();
    };
    let (result, ()) = tokio::join!(endpoint.action(Action::Diff { id: "7".into() }), serve);
    result.unwrap()
}

#[tokio::test]
#[ignore = "requires npm run build and installed Chrome (or CHROME_BIN)"]
async fn real_diff_replies_render_and_refresh_to_readable_raw_text() {
    let complete = diff_reply(PATCH, false).await;
    assert_eq!(complete["hunkwork_files"].as_array().unwrap().len(), 12);
    let capped = diff_reply(PATCH, true).await;
    assert!(capped.get("hunkwork_files").is_none());
    let partial = diff_reply(PATCH.split_once("+new\n").unwrap().0, true).await;
    assert!(partial.get("hunkwork_files").is_none());

    let mut browser = Command::new("node")
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
        .arg("tests/hunkwork-viewer.mjs")
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    serde_json::to_writer(browser.stdin.take().unwrap(), &[complete, capped, partial]).unwrap();
    assert!(browser.wait().unwrap().success());
}
