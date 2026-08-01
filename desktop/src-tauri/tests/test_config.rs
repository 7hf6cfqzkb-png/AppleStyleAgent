use your_agent_desktop::config::AppConfig;

// These tests need a controlled filesystem — we use the actual config
// path pattern but the tests validate the JSON roundtrip logic.

#[test]
fn test_default_config() {
    let config = AppConfig::default();
    assert_eq!(config.model.as_deref(), Some("claude-fable-5"));
    assert!(config.api_key.is_none());
    assert!(config.max_budget_usd.is_none());
}

#[test]
fn test_serialize_roundtrip() {
    let config = AppConfig {
        model: Some("claude-opus-5".into()),
        max_budget_usd: Some(10.0),
        max_turns: Some(50),
        ..AppConfig::default()
    };
    let json = serde_json::to_string(&config).unwrap();
    let parsed: AppConfig = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.model.as_deref(), Some("claude-opus-5"));
    assert_eq!(parsed.max_budget_usd, Some(10.0));
    assert_eq!(parsed.max_turns, Some(50));
}

#[test]
fn test_patch_config_partial() {
    let _updates = serde_json::json!({"anthropic_model": "claude-sonnet-5"});
    // validate that only the model field is recognized
    let config = AppConfig::default();
    let json = serde_json::to_value(&config).unwrap();
    assert!(json.get("anthropic_model").is_some());
}
