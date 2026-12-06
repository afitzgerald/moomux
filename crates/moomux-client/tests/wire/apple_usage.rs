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
    for frame in [
        json!({"views":null}),
        json!({"views":{},"usage":null,"codex_usage":null,"usage_setup":null}),
        json!({"views":{},"usage":"bad","codex_usage":[],"usage_setup":17}),
    ] {
        let snapshot: Snapshot = from_value(frame).unwrap();
        assert!(snapshot.usage.is_none() && snapshot.codex_usage.is_none());
        assert!(snapshot.usage_setup.is_none());
    }
}
