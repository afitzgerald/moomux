use moomux_client::{Action, Endpoint};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

#[tokio::test]
async fn only_a_tagged_add_failure_offers_git_initialization() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
    };
    for (method, code, choice) in [
        ("AddProject", Some("not_git_repo"), true),
        ("AddProject", None, false),
        ("UpdateProject", Some("not_git_repo"), false),
    ] {
        let expected = json!({"method":method,"args":{"name":"trial","proj":{"repo":"/synthetic/trial","collapsed":true}}});
        let action: Action = serde_json::from_value(expected.clone()).unwrap();
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            assert_eq!(serde_json::from_str::<Value>(&line).unwrap(), expected);
            let reply = json!({"err":"not a git repository","code":code});
            peer.write_all(reply.to_string().as_bytes()).await.unwrap();
        };
        let (reply, ()) = tokio::join!(endpoint.action(action), serve);
        if choice {
            assert_eq!(reply.unwrap(), json!({"code":"not_git_repo"}));
        } else {
            assert_eq!(reply.unwrap_err().to_string(), "not a git repository");
        }
    }
}
