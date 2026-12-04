use moomux_client::{Action, Session};
use serde_json::{from_value, json, to_value};

#[test]
fn deletion_protection_survives_watch_and_uses_the_released_write_contract() {
    let mut row = json!({"id":"fixture","project":"demo","name":"disposable"});
    assert!(!from_value::<Session>(row.clone()).unwrap().protected);
    row["protected"] = json!(true);
    assert_eq!(
        to_value(from_value::<Session>(row).unwrap()).unwrap()["protected"],
        true
    );
    let request = json!({"method":"SetSessionProtected","args":{"id":"fixture","on":true}});
    let action = from_value::<Action>(request.clone()).unwrap();
    assert_eq!(to_value(action).unwrap(), request);
}
