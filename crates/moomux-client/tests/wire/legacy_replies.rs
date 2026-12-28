use moomux_client::{Action, Endpoint};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

async fn fixture() -> (TcpListener, Endpoint) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = Endpoint::Tcp {
        host: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
    };
    (listener, endpoint)
}

#[tokio::test]
async fn parked_attach_keeps_fresh_start_and_resume_distinct() {
    let (listener, endpoint) = fixture().await;
    let fresh = json!({"method":"StartFresh","args":{"id":"p:a","agent":"codex"}});
    let resume = json!({"method":"EnsureTmux","args":{"id":"p:a"}});
    for (request, response) in [
        (fresh.clone(), json!({"result":{"hint":"trust hooks"}})),
        (fresh, json!({"err":"unknown method \"StartFresh\""})),
        (resume, json!({"err":"cannot verify ownership"})),
    ] {
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            assert_eq!(serde_json::from_str::<Value>(&line).unwrap(), request);
            peer.write_all(response.to_string().as_bytes())
                .await
                .unwrap();
        };
        let action = serde_json::from_value(request.clone()).unwrap();
        let (reply, ()) = tokio::join!(endpoint.action(action), serve);
        if let Some(error) = response["err"].as_str() {
            assert_eq!(reply.unwrap_err().to_string(), error);
        } else {
            assert_eq!(reply.unwrap(), response["result"]);
        }
    }
}

#[tokio::test]
async fn null_views_is_an_empty_tick_not_a_disconnection() {
    let (listener, endpoint) = fixture().await;
    let server = tokio::spawn(async move {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"method\":\"Watch\"}\n");
        peer.write_all(concat!(
            "{\"views\":null}\n",
            "{\"sessions\":[{\"id\":\"1\",\"name\":\"Trial\",\"project\":\"p\"}],\"views\":{\"1\":{}}}\n",
            "{\"sessions\":[{\"id\":\"1\",\"name\":\"Trial\",\"project\":\"p\",\"last_opened\":\"2026-11-28T16:00:00Z\"}],\"views\":{}}\n",
            "{\"states\":{},\"quips\":{}}\n",
        ).as_bytes()).await.unwrap();
    });
    let mut watch = endpoint.watch().await.unwrap();
    let empty = watch.next_snapshot().await.unwrap();
    assert!(empty.views.is_empty());
    assert!(empty.sessions.unwrap_or_default().is_empty());
    let next = watch.next_snapshot().await.unwrap();
    let sessions = next.sessions.unwrap();
    assert_eq!(sessions[0].id, "1");
    assert!(sessions[0].last_opened.is_none());
    assert!(next.views["1"].state.is_empty());
    let populated = watch.next_snapshot().await.unwrap();
    let forwarded = serde_json::to_value(populated).unwrap();
    assert_eq!(
        forwarded["sessions"][0]["last_opened"],
        "2026-11-28T16:00:00Z"
    );
    // A pre-derived Watch frame has no views key at all: not an empty list.
    assert!(watch.next_snapshot().await.is_err());
    server.await.unwrap();
}

#[tokio::test]
async fn sparse_diff_file_and_status_results_cross_the_action_boundary_unchanged() {
    let commit = "a1b2c3d4".repeat(5);
    let base_request = json!({"method":"ReadBaseFile","args":{"id":"1","path":"old.md","commit":commit}});
    let cases = [
        (Action::Diff { id: "1".into() }, json!({"ok": true})),
        (
            Action::Diff { id: "1".into() },
            json!({"patch":"--- a/old\n+++ b/old\n@@ -1 +1 @@\n-a\n+b\n"}),
        ),
        (
            Action::Diff { id: "1".into() },
            json!({"truncated":true,"patch":"diff --git a/file b/file\n@@ -1 +1 @@\n"}),
        ),
        (
            serde_json::from_value(base_request.clone()).unwrap(),
            json!({"ok":true,"commit":commit}),
        ),
        (
            Action::ReadFile {
                id: "1".into(),
                path: "/w/a".into(),
            },
            json!({"path": "/w/a"}),
        ),
        (Action::WorktreeStatus { id: "1".into() }, json!({})),
        (
            Action::ChangeSummary { id: "1".into() },
            json!({"ok": true}),
        ),
    ];
    let (listener, endpoint) = fixture().await;
    for (action, expected) in cases {
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut request = String::new();
            peer.read_line(&mut request).await.unwrap();
            let request: Value = serde_json::from_str(&request).unwrap();
            assert_eq!(request["args"]["id"], "1");
            if expected.get("commit").is_some() {
                assert_eq!(request, base_request);
            }
            peer.write_all(json!({"result": expected}).to_string().as_bytes())
                .await
                .unwrap();
        };
        let (reply, ()) = tokio::join!(endpoint.action(action), serve);
        assert_eq!(reply.unwrap(), expected);
    }
}

#[tokio::test]
async fn diff_adds_hunkwork_files_alongside_the_original_core_result() {
    // Consecutive files from Hunkwork v0.1.0's real Git multi-file.diff fixture.
    let patch = "\
diff --git a/added.go b/added.go
new file mode 100644
index 0000000..5786b13
--- /dev/null
+++ b/added.go
@@ -0,0 +1,2 @@
+brand
+new
diff --git a/blob.bin b/blob.bin
new file mode 100644
index 0000000..0f49c4a
Binary files /dev/null and b/blob.bin differ
diff --git a/moved.txt b/dir/moved.txt
similarity index 100%
rename from moved.txt
rename to dir/moved.txt
";
    let result = json!({"ok":true,"patch":patch,"base":"main","uncommitted":["added.go"]});
    let (listener, endpoint) = fixture().await;
    let serve = async {
        let mut peer = BufReader::new(listener.accept().await.unwrap().0);
        let mut request = String::new();
        peer.read_line(&mut request).await.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&request).unwrap(),
            json!({"method":"Diff","args":{"id":"1"}})
        );
        peer.write_all(json!({"result":result}).to_string().as_bytes())
            .await
            .unwrap();
    };
    let (reply, ()) = tokio::join!(endpoint.action(Action::Diff { id: "1".into() }), serve);
    let mut reply = reply.unwrap();
    let files = reply.as_object_mut().unwrap().remove("hunkwork_files").unwrap();
    assert_eq!(reply, result);
    assert_eq!(files, json!([
        {"path":"added.go","status":"added","additions":2,"deletions":0,
         "patch":"@@ -0,0 +1,2 @@\n+brand\n+new","binary":false},
        {"path":"blob.bin","status":"added","additions":0,"deletions":0,"patch":null,"binary":true},
        {"path":"dir/moved.txt","previousPath":"moved.txt","status":"renamed",
         "additions":0,"deletions":0,"patch":"","binary":false}
    ]));
}

#[tokio::test]
async fn changes_requests_and_replies_cross_the_action_boundary() {
    let head = "a".repeat(40);
    let base = "b".repeat(40);
    let patch = concat!(
        "diff --git a/notes.md b/notes.md\n",
        "--- a/notes.md\n+++ b/notes.md\n@@ -1 +1 @@\n-before\n+after\n",
    );
    // Changes truncates at file boundaries; a retained file is still renderable.
    let working = json!({"ok":true,"patch":patch,"truncated":true,"base_commit":head,"revision":null});
    let mut parsed = working.clone();
    parsed["hunkwork_files"] = json!([{
        "path":"notes.md","status":"modified","additions":1,"deletions":1,
        "patch":"@@ -1 +1 @@\n-before\n+after","binary":false
    }]);
    let upstream = json!({"kind":"upstream","hashes":base});
    let remotes = json!({"kind":"remotes","hashes":[base]});
    let commits = json!([{"hash":head,"parents":[base],"refs":["refs/heads/main"],
        "author":"Morgan Lee","email":"morgan@example.test","timestamp":"1796313600","subject":"Update notes"}]);
    let history = json!({"commits":commits,"more":true,"basis":"Branch history","head":head,"unpushed_base":null});
    let unborn = json!({"commits":[],"more":false,"basis":"No commits yet."});
    let mut unpushed = history.clone();
    unpushed["unpushed_base"] = upstream.clone();
    let mut commit = parsed.clone();
    commit["revision"] = json!(head);
    commit["base_commit"] = json!(base);
    commit["message"] = json!("Update notes");
    commit["truncated"] = json!(false);
    // Keep the core's parsed files as supplied, even if the patch is present.
    commit["hunkwork_files"][0]["patch"] = json!("@@ -1 +1 @@\n-original\n+updated");
    let context = json!({"before":"before\n","after":"after\n"});
    let (listener, endpoint) = fixture().await;
    for (request, response, expected) in [
        (json!({"kind":"working","include_ignored":true}), json!({"result":working}), parsed.clone()),
        (json!({"kind":"working"}), json!({"result":working}), parsed),
        (
            json!({"kind":"history","offset":0,"head":null}),
            json!({"result":history}),
            history,
        ),
        (
            json!({"kind":"history","offset":0,"head":null}),
            json!({"result":unborn}),
            unborn.clone(),
        ),
        (
            json!({"kind":"unpushed","offset":0,"head":null,"unpushed_base":null}),
            json!({"result":unborn}),
            unborn,
        ),
        (
            json!({"kind":"unpushed","offset":40,"head":head,"unpushed_base":upstream}),
            json!({"result":unpushed}),
            unpushed,
        ),
        (
            json!({"kind":"unpushed","offset":40,"head":head,"unpushed_base":remotes}),
            json!({"err":"History revision is no longer available."}),
            Value::Null,
        ),
        (
            json!({"kind":"commit","hash":head}),
            json!({"result":commit}),
            commit.clone(),
        ),
        (
            json!({"kind":"range","from":base,"to":head}),
            json!({"result":commit}),
            commit,
        ),
        (
            json!({"kind":"context","base":base,"revision":null,"path":"notes.md","old_path":"draft.md"}),
            json!({"result":context}),
            context,
        ),
        (
            json!({"kind":"working"}),
            json!({"err":"unknown method \"Changes\""}),
            Value::Null,
        ),
    ] {
        let wire = json!({"method":"Changes","args":{"id":"p:notes","request":request}});
        let action = serde_json::from_value(wire.clone()).unwrap();
        let serve = async {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            assert_eq!(serde_json::from_str::<Value>(&line).unwrap(), wire);
            peer.write_all(response.to_string().as_bytes())
                .await
                .unwrap();
        };
        let (reply, ()) = tokio::join!(endpoint.action(action), serve);
        if let Some(error) = response["err"].as_str() {
            assert_eq!(reply.unwrap_err().to_string(), error);
        } else {
            assert_eq!(reply.unwrap(), expected);
        }
    }
}
