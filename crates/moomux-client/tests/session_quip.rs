use moomux_client::Snapshot;
use serde_json::{from_value, json, to_value};

#[test]
fn watch_preserves_served_quip_without_requiring_it() {
    let snapshot: Snapshot = from_value(json!({"views":{
        "active":{"state":"working","quip":"Keeping the herd moving."},
        "older":{"state":"parked"}
    }}))
    .unwrap();
    let wire = to_value(snapshot).unwrap();
    assert_eq!(wire["views"]["active"]["quip"], "Keeping the herd moving.");
    assert!(wire["views"]["older"]["quip"].is_null());
}
