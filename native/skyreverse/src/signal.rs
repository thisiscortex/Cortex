//! POST {session, transport} -> 201 {session.id, transport.sdp}.
//! Bearer token lives only in this call's headers, mirroring the Python client.

use anyhow::{Context, Result};
use serde_json::Value;
use std::time::Duration;

/// Fail fast instead of hanging until the caller's watchdog kills us: a
/// reservation that never answers is a network/auth problem, not patience.
const RESERVE_TIMEOUT: Duration = Duration::from_secs(25);

pub const SIGNAL_URL: &str = "https://chatgpt.com/realtime/sd";
#[cfg(target_os = "macos")]
pub const USER_AGENT: &str = "Skydive/1.0 (macOS) SkydiveEvents/1";
#[cfg(windows)]
pub const USER_AGENT: &str = "Skydive/1.0 (Windows) SkydiveEvents/1";

/// Returns (session_id, answer_sdp).
pub async fn reserve(
    token: &str,
    account: Option<&str>,
    session: Value,
    offer_sdp: String,
) -> Result<(Option<String>, String)> {
    let client = reqwest::Client::builder()
        .timeout(RESERVE_TIMEOUT)
        .build()
        .context("build http client")?;
    let mut req = client
        .post(SIGNAL_URL)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("User-Agent", USER_AGENT)
        .json(&serde_json::json!({
            "session": session,
            "transport": {"type": "webrtc", "dcid": 0, "sdp": offer_sdp}
        }));
    if let Some(a) = account {
        if !a.is_empty() {
            req = req.header("chatgpt-account-id", a);
        }
    }
    let res = req.send().await.context("POST realtime/sd")?;
    let status = res.status();
    anyhow::ensure!(status.is_success(), "reservation HTTP {status}");
    let body: Value = res.json().await.context("decode reservation answer")?;
    let answer = body
        .pointer("/transport/sdp")
        .and_then(Value::as_str)
        .context("missing transport.sdp")?
        .to_owned();
    let id = body
        .pointer("/session/id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok((id, answer))
}
