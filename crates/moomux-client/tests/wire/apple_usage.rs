use moomux_client::Snapshot;
use serde_json::{from_value, json, to_value, Value};

#[test]
fn watch_preserves_usage_metadata_and_tolerates_absent_or_bad_optional_fields() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/apple-usage.json")).unwrap();
    let wire = to_value(from_value::<Snapshot>(fixture.clone()).unwrap()).unwrap();
    for key in ["usage", "codex_usage", "usage_setup"] {
        assert_eq!(wire[key], fixture[key]);
    }
    assert!(wire["antigravity_usage"].is_null());

    // Older core response with no antigravity_usage field.
    let older: Snapshot = serde_json::from_str(
        r#"{"views":{},"usage":{"status":"ok","windows":[]},"codex_usage":{"status":"idle","windows":[]}}"#,
    )
    .unwrap();
    assert!(older.usage.is_some());
    assert!(older.codex_usage.is_some());
    assert!(older.antigravity_usage.is_none());

    // Newer core response with antigravity_usage populated.
    let with_agy = serde_json::from_str::<Snapshot>(
        r#"{
            "views":{},
            "antigravity_usage":{
                "status":"ok",
                "updated_at":"2026-12-27T19:24:44Z",
                "windows":[
                    {"kind":"session","name":"5h","percent":42,"resets_at":"2026-12-27T21:49:59Z","level":"ok","headline":true}
                ],
                "tokens":{"window_days":30,"input":100,"output":20,"cache_read":30,"cache_write":40},
                "limit_resets":{"available_count":1,"redeemable_count":1}
            }
        }"#,
    )
    .unwrap();
    let agy_wire = to_value(with_agy).unwrap();
    assert_eq!(agy_wire["antigravity_usage"]["status"], "ok");
    assert_eq!(agy_wire["antigravity_usage"]["windows"][0]["percent"], 42);
    assert_eq!(agy_wire["antigravity_usage"]["tokens"]["input"], 100);
    assert_eq!(
        agy_wire["antigravity_usage"]["limit_resets"]["available_count"],
        1
    );

    for frame in [
        json!({"views":null}),
        json!({"views":{},"usage":null,"codex_usage":null,"antigravity_usage":null,"usage_setup":null}),
        json!({"views":{},"usage":"bad","codex_usage":[],"antigravity_usage":42,"usage_setup":17}),
    ] {
        let snapshot: Snapshot = from_value(frame).unwrap();
        assert!(
            snapshot.usage.is_none()
                && snapshot.codex_usage.is_none()
                && snapshot.antigravity_usage.is_none()
        );
        assert!(snapshot.usage_setup.is_none());
    }
}
