use moomux_client::Action;
use serde_json::{from_value, json, to_value};

#[test]
fn folder_actions_preserve_core_method_and_argument_names() {
    for request in [
        json!({"method":"CreateFolder","args":{"name":"Release"}}),
        json!({"method":"RenameFolder","args":{"name":"Release","new_name":"Shipping"}}),
        json!({"method":"SetSessionArchived","args":{"id":"s1","on":false}}),
        json!({"method":"DeleteFolder","args":{"name":"Shipping"}}),
    ] {
        let action: Action = from_value(request.clone()).unwrap();
        assert_eq!(to_value(action).unwrap(), request);
    }
}
