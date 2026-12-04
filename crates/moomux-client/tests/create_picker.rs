use moomux_client::Action;
use serde_json::{from_value, json, to_value};

#[test]
fn create_picker_preserves_core_fields_and_omits_unset_native_agent() {
    let discovery = json!({"method":"OpenCodeOptions","args":{"project":"Example"}});
    let action: Action = from_value(discovery.clone()).unwrap();
    assert_eq!(to_value(action).unwrap(), discovery);

    let mut create = json!({"method":"CreateSession","args":{"req":{
        "Project":"Example","Name":"","Agent":"opencode","Branch":"","BaseBranch":"",
        "Ticket":"","PR":"","Prompt":"","Model":"default","Thinking":"","AutoSubmit":true
    }}});
    let action: Action = from_value(create.clone()).unwrap();
    assert_eq!(to_value(action).unwrap(), create);

    create["args"]["req"]["OpenCodeAgent"] = json!("plan");
    create["args"]["req"]["Model"] = json!("provider/model#high");
    let action: Action = from_value(create.clone()).unwrap();
    assert_eq!(to_value(action).unwrap(), create);
}
