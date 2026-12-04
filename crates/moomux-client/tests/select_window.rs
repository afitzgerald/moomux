use moomux_client::Action;
use serde_json::{from_value, json, to_value};

#[test]
fn window_swipe_uses_core_action_and_signed_delta() {
    for delta in [1, -1] {
        let request = json!({"method":"SelectWindow","args":{"id":"trial:echo","delta":delta}});
        let action: Action = from_value(request.clone()).unwrap();
        assert_eq!(to_value(action).unwrap(), request);
    }
}
