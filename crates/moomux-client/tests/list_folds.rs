use moomux_client::{Action, Snapshot};
use serde_json::{from_value, json, to_value};

#[test]
fn adjacent_project_moves_preserve_the_core_request() {
    for delta in [-1, 1] {
        let request = json!({"method":"MoveProject","args":{"name":"Moomux","delta":delta}});
        assert_eq!(
            to_value(from_value::<Action>(request.clone()).unwrap()).unwrap(),
            request
        );
    }
}

#[test]
fn collapse_requests_and_hidden_layout_rows_survive_the_webview_boundary() {
    for request in [
        json!({"method":"SetProjectCollapsed","args":{"project":"Moomux","on":false}}),
        json!({"method":"SetFolderCollapsed","args":{"name":"Release","on":true}}),
    ] {
        assert_eq!(
            to_value(from_value::<Action>(request.clone()).unwrap()).unwrap(),
            request
        );
    }
    let layout = json!({
        "views": {},
        "rows": {"Moomux":[{"folder":"Release","collapsed":true},
                           {"folder":"Release","id":"0","hidden":true}]},
        "folder_rows":[{"kind":"folder","folder":"Release","collapsed":true},
                       {"kind":"project","folder":"Release","project":"Moomux","hidden":true},
                       {"kind":"session","id":"0","folder":"Release","project":"Moomux","hidden":true}]
    });
    let wire = to_value(from_value::<Snapshot>(layout).unwrap()).unwrap();
    assert_eq!(wire["rows"]["Moomux"][0]["collapsed"], true);
    assert_eq!(wire["rows"]["Moomux"][1]["id"], "0");
    assert_eq!(wire["folder_rows"][0]["collapsed"], true);
    assert_eq!(wire["folder_rows"][1]["hidden"], true);
    assert_eq!(wire["folder_rows"][2]["hidden"], true);
    assert_eq!(wire["folder_rows"][2]["id"], "0");
}
