//! Reads ~/.codex/auth.json like skydive_client.py.
//! Token stays in RAM only: never printed, never written anywhere else.

use anyhow::{Context, Result};
use serde_json::Value;
use std::path::PathBuf;

pub struct Creds {
    pub token: String,
    pub account: Option<String>,
}

pub fn load() -> Result<Creds> {
    let home = std::env::var("HOME").context("HOME is not set")?;
    let mut path = PathBuf::from(home);
    path.push(".codex/auth.json");
    let raw =
        std::fs::read_to_string(&path).with_context(|| format!("read {}", path.display()))?;
    let v: Value = serde_json::from_str(&raw).context("parse auth.json")?;
    if v.pointer("/auth_mode").and_then(Value::as_str) != Some("chatgpt") {
        anyhow::bail!("auth.json is not chatgpt auth_mode");
    }
    let token = v
        .pointer("/tokens/access_token")
        .and_then(Value::as_str)
        .context("missing tokens.access_token")?
        .to_owned();
    if token.is_empty() {
        anyhow::bail!("tokens.access_token is empty");
    }
    let account = v
        .pointer("/tokens/account_id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(Creds { token, account })
}
