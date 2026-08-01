use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AppConfig {
    #[serde(rename = "anthropic_api_key", skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(rename = "anthropic_base_url", skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(rename = "anthropic_model", skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(rename = "max_budget_usd", skip_serializing_if = "Option::is_none")]
    pub max_budget_usd: Option<f64>,
    #[serde(rename = "max_turns", skip_serializing_if = "Option::is_none")]
    pub max_turns: Option<u32>,
    #[serde(rename = "last_session_id", skip_serializing_if = "Option::is_none")]
    pub last_session_id: Option<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            api_key: None,
            base_url: None,
            model: Some("claude-fable-5".into()),
            max_budget_usd: None,
            max_turns: None,
            last_session_id: None,
        }
    }
}

pub fn config_dir() -> PathBuf {
    dirs_next::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".your_agent")
}

pub fn config_path() -> PathBuf {
    config_dir().join("config.json")
}

pub fn read_config() -> Result<AppConfig, Box<dyn std::error::Error>> {
    let path = config_path();
    if !path.exists() {
        let config = AppConfig::default();
        write_config(&config)?;
        return Ok(config);
    }
    let content = std::fs::read_to_string(&path)?;
    let config: AppConfig = serde_json::from_str(&content)?;
    Ok(config)
}

pub fn write_config(config: &AppConfig) -> Result<(), Box<dyn std::error::Error>> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir)?;
    let content = serde_json::to_string_pretty(config)?;
    std::fs::write(config_path(), content)?;
    Ok(())
}

pub fn patch_config(updates: serde_json::Value) -> Result<AppConfig, Box<dyn std::error::Error>> {
    let mut config = read_config()?;
    if let Some(obj) = updates.as_object() {
        if let Some(v) = obj.get("anthropic_model") {
            config.model = v.as_str().map(|s| s.to_string());
        }
        if let Some(v) = obj.get("max_budget_usd") {
            config.max_budget_usd = v.as_f64();
        }
        if let Some(v) = obj.get("max_turns") {
            config.max_turns = v.as_u64().map(|n| n as u32);
        }
        if let Some(v) = obj.get("last_session_id") {
            config.last_session_id = v.as_str().map(|s| s.to_string());
        }
    }
    write_config(&config)?;
    Ok(config)
}
