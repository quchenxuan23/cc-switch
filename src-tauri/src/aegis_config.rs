use crate::config::{atomic_write_private, get_home_dir};
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use url::Url;

const API_FORMATS: &[&str] = &[
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
];
const REASONING_EFFORTS: &[&str] = &["minimal", "low", "medium", "high", "xhigh", "max"];
const TOP_LEVEL_FIELDS: &[&str] = &[
    "provider",
    "api",
    "base_url",
    "api_key",
    "model",
    "reasoning_effort",
    "max_steps",
    "wrap_up_ms",
    "repro_grace_ms",
    "judge_model",
    "swap_models",
    "tracks",
];
const MODEL_FIELDS: &[&str] = &["provider", "api", "model", "base_url", "reasoning_effort"];
const TRACK_FIELDS: &[&str] = &[
    "lane",
    "prompt",
    "hypothesis",
    "model",
    "provider",
    "api",
    "base_url",
    "reasoning_effort",
];
const PRESERVED_TUNING_FIELDS: &[&str] = &["max_steps", "wrap_up_ms", "repro_grace_ms"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AegisModelConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api: Option<String>,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AegisTrackConfig {
    pub lane: String,
    pub prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hypothesis: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AegisConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_steps: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wrap_up_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repro_grace_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub judge_model: Option<AegisModelConfig>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub swap_models: Option<Vec<AegisModelConfig>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracks: Option<Vec<AegisTrackConfig>>,
}

static WRITE_LOCK: Mutex<()> = Mutex::new(());

pub fn get_aegis_config_dir() -> PathBuf {
    if let Some(dir) = crate::settings::get_override_dir(&crate::app_config::AppType::Aegis) {
        return dir;
    }
    if let Some(test_home) = std::env::var_os("CC_SWITCH_TEST_HOME") {
        return PathBuf::from(test_home).join(".aegis-v3");
    }

    #[cfg(windows)]
    if let Some(wsl_dir) = detected_wsl_config_dir() {
        return wsl_dir;
    }

    get_home_dir().join(".aegis-v3")
}

#[cfg(windows)]
fn detected_wsl_config_dir() -> Option<PathBuf> {
    let distro = std::env::var("AEGIS_WSL_DISTRO")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Ubuntu-Pwn".to_owned());
    let candidate = PathBuf::from(format!(r"\\wsl.localhost\{distro}\root\.aegis-v3"));
    candidate.exists().then_some(candidate)
}

pub fn get_aegis_config_path() -> PathBuf {
    get_aegis_config_dir().join("config.json")
}

fn config_error(message: impl Into<String>) -> AppError {
    AppError::Config(format!("Invalid AEGIS configuration: {}", message.into()))
}

fn is_valid_http_url(raw: &str) -> bool {
    if raw.chars().any(char::is_whitespace) {
        return false;
    }
    match Url::parse(raw) {
        Ok(parsed) => matches!(parsed.scheme(), "http" | "https") && parsed.has_host(),
        Err(_) => false,
    }
}

fn read_trimmed_string(
    object: &Map<String, Value>,
    key: &str,
    required: bool,
    max_len: Option<usize>,
) -> Result<Option<String>, AppError> {
    match object.get(key) {
        None | Some(Value::Null) => {
            if required {
                Err(config_error(format!("'{key}' is required")))
            } else {
                Ok(None)
            }
        }
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                if required {
                    Err(config_error(format!("'{key}' cannot be empty")))
                } else {
                    Ok(None)
                }
            } else if max_len.is_some_and(|limit| trimmed.chars().count() > limit) {
                Err(config_error(format!(
                    "'{key}' exceeds {} characters",
                    max_len.unwrap()
                )))
            } else {
                Ok(Some(trimmed.to_owned()))
            }
        }
        Some(_) => Err(config_error(format!("'{key}' must be a string"))),
    }
}

fn validate_choice(value: Option<&str>, allowed: &[&str], field: &str) -> Result<(), AppError> {
    if value.is_some_and(|v| !allowed.contains(&v)) {
        return Err(config_error(format!("unsupported '{field}' value")));
    }
    Ok(())
}

fn sanitize_model(value: &Value, track: bool, reject_unknown: bool) -> Result<Value, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| config_error("model entries must be objects"))?;
    if reject_unknown {
        let allowed = if track { TRACK_FIELDS } else { MODEL_FIELDS };
        for key in object.keys() {
            if !allowed.contains(&key.as_str()) {
                return Err(config_error(format!("unknown field '{key}'")));
            }
        }
    }
    let mut clean = Map::new();

    if track {
        let lane = read_trimmed_string(object, "lane", true, Some(64))?.unwrap();
        let prompt = read_trimmed_string(object, "prompt", true, Some(4000))?.unwrap();
        clean.insert("lane".to_owned(), Value::String(lane));
        clean.insert("prompt".to_owned(), Value::String(prompt));
        if let Some(hypothesis) = read_trimmed_string(object, "hypothesis", false, Some(600))? {
            clean.insert("hypothesis".to_owned(), Value::String(hypothesis));
        }
        if let Some(model) = read_trimmed_string(object, "model", false, Some(160))? {
            clean.insert("model".to_owned(), Value::String(model));
        }
    } else {
        let model = read_trimmed_string(object, "model", true, Some(160))?.unwrap();
        clean.insert("model".to_owned(), Value::String(model));
    }

    if let Some(provider) = read_trimmed_string(object, "provider", false, Some(64))? {
        clean.insert("provider".to_owned(), Value::String(provider));
    }
    if let Some(api) = read_trimmed_string(object, "api", false, Some(64))? {
        validate_choice(Some(&api), API_FORMATS, "api")?;
        clean.insert("api".to_owned(), Value::String(api));
    }
    if let Some(base_url) = read_trimmed_string(object, "base_url", false, None)? {
        if !is_valid_http_url(&base_url) {
            return Err(config_error("'base_url' must be a valid http(s) URL"));
        }
        clean.insert("base_url".to_owned(), Value::String(base_url));
    }
    if let Some(effort) = read_trimmed_string(object, "reasoning_effort", false, Some(32))? {
        validate_choice(Some(&effort), REASONING_EFFORTS, "reasoning_effort")?;
        clean.insert("reasoning_effort".to_owned(), Value::String(effort));
    }

    Ok(Value::Object(clean))
}

fn sanitize_config(value: &Value, reject_unknown: bool) -> Result<Value, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| config_error("the root must be an object"))?;
    if reject_unknown {
        for key in object.keys() {
            if !TOP_LEVEL_FIELDS.contains(&key.as_str()) {
                return Err(config_error(format!("unknown field '{key}'")));
            }
        }
    }
    let mut clean = Map::new();

    // All top-level fields in AEGIS v3 `AegisUserConfigSchema` are optional; any present field
    // is strictly validated and blank optional strings are omitted so Zod `.min(1)` / `.url()` pass.
    if let Some(provider) = read_trimmed_string(object, "provider", false, Some(64))? {
        clean.insert("provider".to_owned(), Value::String(provider));
    }
    if let Some(api) = read_trimmed_string(object, "api", false, Some(64))? {
        validate_choice(Some(&api), API_FORMATS, "api")?;
        clean.insert("api".to_owned(), Value::String(api));
    }
    if let Some(base_url) = read_trimmed_string(object, "base_url", false, None)? {
        if !is_valid_http_url(&base_url) {
            return Err(config_error("'base_url' must be a valid http(s) URL"));
        }
        clean.insert("base_url".to_owned(), Value::String(base_url));
    }
    if let Some(api_key) = read_trimmed_string(object, "api_key", false, Some(512))? {
        clean.insert("api_key".to_owned(), Value::String(api_key));
    }
    if let Some(model) = read_trimmed_string(object, "model", false, Some(160))? {
        clean.insert("model".to_owned(), Value::String(model));
    }
    if let Some(effort) = read_trimmed_string(object, "reasoning_effort", false, Some(32))? {
        validate_choice(Some(&effort), REASONING_EFFORTS, "reasoning_effort")?;
        clean.insert("reasoning_effort".to_owned(), Value::String(effort));
    }

    if let Some(val) = object.get("max_steps").filter(|v| !v.is_null()) {
        let Some(n) = val.as_u64().filter(|n| (1..=10_000).contains(n)) else {
            return Err(config_error(
                "'max_steps' must be an integer between 1 and 10000",
            ));
        };
        clean.insert("max_steps".to_owned(), Value::Number(n.into()));
    }
    for field in ["wrap_up_ms", "repro_grace_ms"] {
        if let Some(val) = object.get(field).filter(|v| !v.is_null()) {
            let Some(n) = val.as_u64().filter(|n| *n <= 300_000) else {
                return Err(config_error(format!(
                    "'{field}' must be an integer between 0 and 300000"
                )));
            };
            clean.insert(field.to_owned(), Value::Number(n.into()));
        }
    }

    if let Some(judge) = object.get("judge_model").filter(|v| !v.is_null()) {
        clean.insert(
            "judge_model".to_owned(),
            sanitize_model(judge, false, reject_unknown)?,
        );
    }
    for (field, is_track, limit) in [("swap_models", false, 16), ("tracks", true, 3)] {
        if let Some(items) = object.get(field).filter(|v| !v.is_null()) {
            let items = items
                .as_array()
                .ok_or_else(|| config_error(format!("'{field}' must be an array")))?;
            if items.len() > limit {
                return Err(config_error(format!(
                    "'{field}' supports at most {limit} entries"
                )));
            }
            let sanitized = items
                .iter()
                .map(|item| sanitize_model(item, is_track, reject_unknown))
                .collect::<Result<Vec<_>, _>>()?;
            clean.insert(field.to_owned(), Value::Array(sanitized));
        }
    }

    clean.retain(|k, _| TOP_LEVEL_FIELDS.contains(&k.as_str()));
    Ok(Value::Object(clean))
}

/// Pure in-memory validation for `ProviderService::validate_provider_settings` (never writes disk).
pub fn validate_provider(settings_config: &Value) -> Result<(), AppError> {
    sanitize_config(settings_config, true)?;
    Ok(())
}

pub fn read_aegis_config() -> Result<Value, AppError> {
    let path = get_aegis_config_path();
    read_config_at(&path)
}

pub fn write_aegis_config(settings_config: &Value) -> Result<(), AppError> {
    let _guard = crate::sync_utils::lock_file_operation(&WRITE_LOCK);
    let path = get_aegis_config_path();
    write_config_at(&path, settings_config)
}

fn write_config_at(path: &Path, settings_config: &Value) -> Result<(), AppError> {
    let incoming = sanitize_config(settings_config, false)?;
    let existing = read_config_at(path)?;
    let mut final_map = incoming.as_object().cloned().expect("sanitized object");

    // Preserve only user runtime tuning overrides (`max_steps`, `wrap_up_ms`, `repro_grace_ms`)
    // if the newly activated provider didn't explicitly specify them. Never carry stale
    // `judge_model`, `swap_models`, `tracks`, or `api_key` across provider switches.
    if let Some(existing_map) = existing.as_object() {
        for key in PRESERVED_TUNING_FIELDS {
            if !final_map.contains_key(*key) {
                if let Some(val) = existing_map.get(*key) {
                    final_map.insert((*key).to_owned(), val.clone());
                }
            }
        }
    }

    let final_value = sanitize_config(&Value::Object(final_map), true)?;
    let mut contents = serde_json::to_vec_pretty(&final_value)
        .map_err(|error| config_error(format!("could not serialize JSON: {error}")))?;
    contents.push(b'\n');
    atomic_write_private(path, &contents)
}

fn read_config_at(path: &Path) -> Result<Value, AppError> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Value::Object(Map::new()));
        }
        Err(error) => return Err(AppError::io(path, error)),
    };
    let value: Value = serde_json::from_str(&text)
        .map_err(|error| config_error(format!("invalid JSON: {error}")))?;
    sanitize_config(&value, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        json!({
            "provider": "anthropic",
            "api": "anthropic-messages",
            "base_url": "http://127.0.0.1:18799",
            "api_key": "secret",
            "model": "glm-5.4",
            "reasoning_effort": "max",
            "judge_model": {"provider":"anthropic", "api":"anthropic-messages", "model":"judge", "base_url": "", "reasoning_effort":"low"},
            "swap_models": [],
            "tracks": [{"lane":"track-dsf", "prompt":"verify findings", "hypothesis":"check crypto", "base_url": "  "}]
        })
    }

    #[test]
    fn config_round_trips_through_strict_types_including_max_effort_and_inherited_tracks() {
        let clean = sanitize_config(&sample(), true).unwrap();
        assert!(clean["judge_model"].get("base_url").is_none());
        assert!(clean["tracks"][0].get("base_url").is_none());
        assert!(clean["tracks"][0].get("model").is_none());
        assert_eq!(clean["reasoning_effort"], "max");
        assert_eq!(clean["tracks"][0]["hypothesis"], "check crypto");
        let typed: AegisConfig = serde_json::from_value(clean.clone()).unwrap();
        assert_eq!(typed.provider.as_deref(), Some("anthropic"));
        assert_eq!(typed.tracks.as_ref().unwrap().len(), 1);
        assert_eq!(serde_json::from_value::<AegisConfig>(clean).unwrap(), typed);
    }

    #[test]
    fn partial_root_config_and_empty_api_key_are_valid() {
        let partial = json!({ "model": "glm-5.4", "reasoning_effort": "max", "api_key": "   " });
        assert!(validate_provider(&partial).is_ok());
        let clean = sanitize_config(&partial, true).unwrap();
        assert!(clean.get("api_key").is_none());
        assert_eq!(clean["model"], "glm-5.4");
    }

    #[test]
    fn strict_validation_rejects_unknown_fields_and_malformed_urls() {
        let mut with_extra = sample();
        with_extra["unexpected"] = json!(true);
        assert!(validate_provider(&with_extra).is_err());

        let mut space_url = sample();
        space_url["base_url"] = json!("http://x y");
        assert!(validate_provider(&space_url).is_err());

        let mut ftp_url = sample();
        ftp_url["base_url"] = json!("ftp://bad.invalid");
        assert!(validate_provider(&ftp_url).is_err());

        let mut bad_effort = sample();
        bad_effort["reasoning_effort"] = json!("turbo");
        assert!(validate_provider(&bad_effort).is_err());

        let mut too_many_tracks = sample();
        too_many_tracks["tracks"] = json!([{}, {}, {}, {}]);
        assert!(validate_provider(&too_many_tracks).is_err());
    }

    #[test]
    fn provider_switch_preserves_tuning_only_and_clears_stale_swarm_fields() {
        let root = std::env::temp_dir().join(format!("ccs-aegis-test-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("config.json");
        std::fs::write(
            &path,
            serde_json::to_vec(&json!({
                "provider":"old",
                "api":"openai-responses",
                "base_url":"https://old.invalid",
                "api_key":"old-key",
                "model":"old-model",
                "reasoning_effort":"medium",
                "max_steps":77,
                "wrap_up_ms":0,
                "repro_grace_ms":8000,
                "tracks":[{"lane":"stale","prompt":"old","model":"stale-m"}],
                "judge_model":{"model":"stale-judge"},
                "junk":true
            }))
            .unwrap(),
        )
        .unwrap();
        write_config_at(
            &path,
            &json!({
                "model":"glm-5.4",
                "reasoning_effort":"max"
            }),
        )
        .unwrap();
        let saved = read_config_at(&path).unwrap();
        assert_eq!(saved["max_steps"], 77);
        assert_eq!(saved["wrap_up_ms"], 0);
        assert_eq!(saved["repro_grace_ms"], 8000);
        assert!(saved.get("junk").is_none());
        assert!(saved.get("tracks").is_none());
        assert!(saved.get("judge_model").is_none());
        assert!(saved.get("api_key").is_none());
        assert_eq!(saved["model"], "glm-5.4");
        assert_eq!(saved["reasoning_effort"], "max");
        std::fs::remove_dir_all(root).unwrap();
    }
}
