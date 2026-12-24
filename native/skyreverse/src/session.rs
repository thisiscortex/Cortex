//! One skyreverse drive session: peer connection, reservation, media tasks
//! and the computer.* command loop. Shared by the one-shot CLI (print sink)
//! and the socket daemon (channel sink). A session always runs to one of the
//! Done reasons; the caller tells tasks apart by TaskSpec, not by this module.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use bytes::Bytes;
use rtc::peer_connection::transport::RTCIceCandidateInit;
use rtc::rtp_transceiver::RTCRtpTransceiverDirection;
use tokio::sync::{Notify, mpsc};
use tokio::time::timeout;
use webrtc::data_channel::{DataChannel, DataChannelEvent};
use webrtc::peer_connection::{PeerConnectionEventHandler, RTCSessionDescription, SettingEngine};

use crate::exec::ComputerHandler;
use crate::{audio, peer, protocol, signal, video};

/// What to drive in one session.
pub struct TaskSpec {
    pub prompt: String,
    pub effort: Option<String>,
    pub wait_secs: u64,
    /// Stream real screen video. The model stays silent without it.
    pub screen: bool,
    /// Send microphone audio: None = silence, Some("default") or Some(name).
    /// The realtime model is deaf (proven 21/12: 0 commands over voice), so
    /// the daemon never sets this; kept so the one-shot CLI keeps its shape.
    pub mic: Option<String>,
}

/// A follow-up task for a session kept open after it reported an outcome.
pub struct NextTask {
    pub prompt: String,
    pub wait_secs: u64,
    pub sink: Arc<dyn EventSink>,
    pub cancel: Arc<Notify>,
}

/// How long a finished session waits for a follow-up before closing.
const KEEP_WARM: Duration = Duration::from_secs(300);

/// Structured session events. The CLI prints them; the daemon forwards them
/// (plus the task id) over its socket, so Jarvis can narrate a live run.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum SessionEvent {
    Started {
        session_id: String,
        computer: String,
    },
    Command {
        batch: String,
        op: String,
        command_id: String,
        command: String,
    },
    ResultsSent {
        batch: String,
    },
    Message {
        kind: String,
        text: String,
    },
    Done {
        reason: String,
        tail: Vec<String>,
    },
}

/// Where session events go.
pub trait EventSink: Send + Sync {
    fn emit(&self, ev: SessionEvent);
}

/// CLI sink: same lines as the original one-shot client, so existing audit
/// parsers keep working.
pub struct PrintSink;

impl EventSink for PrintSink {
    fn emit(&self, ev: SessionEvent) {
        match ev {
            SessionEvent::Started { session_id, computer } => {
                println!("[+{}ms] session.created: {session_id}", ms());
                println!("computer: {}", truncate(&computer, 400));
            }
            SessionEvent::Command { batch, op, command_id, command } => {
                println!(
                    "[+{}ms] COMMAND batch={batch} op={op} id={command_id} :: {}",
                    ms(),
                    truncate(&command, 500)
                );
            }
            SessionEvent::ResultsSent { .. } => println!("[+{}ms] RESULTS sent", ms()),
            SessionEvent::Message { kind, text } => {
                if kind.is_empty() {
                    println!("{}", truncate(&text, 500));
                } else {
                    println!("MSG {kind}: {}", truncate(&text, 500));
                }
            }
            SessionEvent::Done { reason, .. } => println!("{reason}"),
        }
    }
}

/// Daemon sink: forwards events to the owning socket task.
#[derive(Clone)]
pub struct ChannelSink {
    pub tx: mpsc::UnboundedSender<SessionEvent>,
}

impl EventSink for ChannelSink {
    fn emit(&self, ev: SessionEvent) {
        let _ = self.tx.send(ev);
    }
}

enum Ev {
    Open,
    Message(String),
    Closed,
}

/// Milliseconds since process start, so a slow run can be split into
/// reservation / ICE / model-thinking / idle-exit segments afterwards.
static T0: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
fn ms() -> u128 {
    T0.get_or_init(Instant::now).elapsed().as_millis()
}

fn truncate(s: &str, n: usize) -> String {
    let taken: String = s.chars().take(n).collect();
    if taken.len() >= s.len() {
        taken
    } else {
        format!("{taken}…")
    }
}

/// Run one drive session to a Done reason. `cancel` (Notify) lets the daemon
/// stop a live session instantly: the loop breaks, the peer connection is
/// closed, and Done{reason: "cancelled"} is emitted.
pub async fn run_session(
    spec: TaskSpec,
    mut sink: Arc<dyn EventSink>,
    mut cancel: Arc<Notify>,
    mut follow: Option<mpsc::Receiver<NextTask>>,
) -> Result<()> {
    // Without Screen Recording, macOS silently returns wallpaper-only frames:
    // the model then drives a "blank desktop" for minutes. Fail fast instead,
    // and ask once so the app shows up in the System Settings list.
    #[cfg(target_os = "macos")]
    if spec.screen {
        let access = core_graphics::access::ScreenCaptureAccess;
        if !access.preflight() {
            access.request();
            anyhow::bail!("screen recording permission missing: allow this app under System Settings > Privacy & Security > Screen & System Audio Recording, then reopen it");
        }
    }
    let events = peer::Events::new(|msg| eprintln!("{msg}"));
    let no_tcp: &[&str] = &[];
    let pc = peer::build(
        SettingEngine::default(),
        events.clone() as Arc<dyn PeerConnectionEventHandler>,
        &peer::ANY_ADDRS,
        no_tcp,
    )
    .await?;

    let audio_track = peer::SampleTrack::add(
        &pc,
        peer::opus(),
        "mic",
        RTCRtpTransceiverDirection::Sendrecv,
    )
    .await?;
    let video_track = peer::SampleTrack::add(
        &pc,
        peer::h264(),
        "screen",
        RTCRtpTransceiverDirection::Sendonly,
    )
    .await?;

    let dc: Arc<dyn DataChannel> = pc
        .create_data_channel("", Some(peer::command_channel()))
        .await?;
    let (tx, mut rx) = mpsc::channel::<Ev>(64);
    let dc_rx = Arc::clone(&dc);
    tokio::spawn(async move {
        while let Some(event) = dc_rx.poll().await {
            match event {
                DataChannelEvent::OnOpen => {
                    let _ = tx.send(Ev::Open).await;
                }
                DataChannelEvent::OnMessage(msg) => {
                    match String::from_utf8(msg.data.to_vec()) {
                        Ok(raw) => {
                            let _ = tx.send(Ev::Message(raw)).await;
                        }
                        Err(_) => eprintln!("MSG non-UTF8 (ignored)"),
                    }
                }
                DataChannelEvent::OnClose => {
                    let _ = tx.send(Ev::Closed).await;
                }
                DataChannelEvent::OnError => eprintln!("[rtc] channel error"),
                _ => {}
            }
        }
    });

    pc.set_local_description(pc.create_offer(None).await?)
        .await?;
    timeout(Duration::from_secs(5), events.gathered())
        .await
        .context("ICE gathering timeout")?;
    let offer = pc
        .local_description()
        .await
        .context("missing local offer")?;

    let local_candidates = offer.sdp.lines().filter(|l| l.starts_with("a=candidate:")).count();
    for line in offer.sdp.lines().filter(|l| {
        l.starts_with("m=")
            || l.starts_with("a=group:")
            || l.starts_with("a=candidate:")
            || l.starts_with("a=fingerprint:")
            || l.starts_with("a=setup:")
            || l.starts_with("a=ice-ufrag:")
            || l.starts_with("a=mid:")
            || l.starts_with("a=sendrecv")
            || l.starts_with("a=recvonly")
            || l.starts_with("a=sendonly")
            || l.starts_with("a=inactive")
    }) {
        eprintln!("[offer] {line}");
    }
    let creds = crate::auth::load()?;
    let session = protocol::build_session_with(
        if spec.prompt.is_empty() { None } else { Some(spec.prompt.as_str()) },
        spec.effort.as_deref(),
    );
    // Stop during sign-in or a slow reservation must not start screen sharing.
    let (session_id, answer_sdp) = tokio::select! {
        biased;
        _ = cancel.notified() => {
            drop(creds);
            pc.close().await?;
            sink.emit(SessionEvent::Done { reason: "cancelled".into(), tail: Vec::new() });
            return Ok(());
        }
        answer = signal::reserve(&creds.token, creds.account.as_deref(), session, offer.sdp) => answer?,
    };
    drop(creds);
    eprintln!(
        "[reserve] 201 session: {}",
        session_id.as_deref().unwrap_or("(unknown)")
    );
    eprintln!(
        "[sdp] local candidates={} remote candidates={}",
        local_candidates,
        answer_sdp.lines().filter(|l| l.starts_with("a=candidate:")).count()
    );
    for line in answer_sdp.lines().filter(|l| {
        l.starts_with("m=")
            || l.starts_with("a=group:")
            || l.starts_with("a=candidate:")
            || l.starts_with("a=setup:")
            || l.starts_with("a=ice-ufrag:")
            || l.starts_with("a=mid:")
            || l.starts_with("a=sendrecv")
            || l.starts_with("a=recvonly")
            || l.starts_with("a=sendonly")
            || l.starts_with("a=inactive")
    }) {
        eprintln!("[answer] {line}");
    }
    pc.set_remote_description(RTCSessionDescription::answer(answer_sdp.clone())?)
        .await?;
    // Belt and suspenders: re-add the answer's candidates explicitly. If the
    // set_remote path already delivered them this is a harmless duplicate;
    // if it skipped them, this is what forms the pairs.
    {
        let mut mline: u16 = 0;
        let mut mid = String::new();
        let mut seen_m = false;
        for line in answer_sdp.lines() {
            if line.starts_with("m=") {
                if seen_m {
                    mline += 1;
                }
                seen_m = true;
            } else if let Some(v) = line.strip_prefix("a=mid:") {
                mid = v.trim().to_string();
            } else if let Some(cand) = line.strip_prefix("a=candidate:") {
                let init = RTCIceCandidateInit {
                    candidate: format!("candidate:{cand}"),
                    sdp_mid: if mid.is_empty() { None } else { Some(mid.clone()) },
                    sdp_mline_index: Some(mline),
                    ..Default::default()
                };
                match pc.add_ice_candidate(init).await {
                    Ok(()) => eprintln!("[trickle] re-added remote candidate (mid={mid} mline={mline})"),
                    Err(e) => eprintln!("[trickle] re-add failed: {e:#}"),
                }
            }
        }
    }
    events.mark_offer_sent();

    // Media tasks die with the session: every write goes through the peer
    // connection, so closing it fails their next write and they break out.
    let mut handler = ComputerHandler::new().context("init input (enigo)")?;
    // Media task handles: aborted when the session ends, so a slow capture
    // can never outlive its session as a zombie (that used to pile up hung
    // screencaptures and wedge the whole machine).
    let mut media_tasks = Vec::new();
    let driving = Arc::new(AtomicBool::new(true));
    if spec.screen {
        let track = Arc::clone(&video_track);
        let ev = events.clone();
        let driving = Arc::clone(&driving);
        media_tasks.push(tokio::spawn(async move {
            let mut enc = match video::FrameEncoder::new() {
                Ok(e) => e,
                Err(e) => {
                    eprintln!("[video] encoder: {e:#}");
                    return;
                }
            };
            // 300ms tick with JPEG capture: a fullscreen shot costs
            // ~250ms, so this loop sustains ~3fps with fresh frames. Stats
            // every 30s prove the real rate (tick slips if capture lags).
            // Skip missed ticks: after a slow capture the loop must take a
            // fresh screenshot, never burst through a backlog of stale ones.
            let mut tick = tokio::time::interval(Duration::from_millis(300));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut prev = Instant::now();
            let mut frames: u64 = 0;
            let mut cap_us: u128 = 0;
            let mut enc_us: u128 = 0;
            let mut stat_at = Instant::now();
            loop {
                tick.tick().await;
                if !driving.load(Ordering::Relaxed) {
                    continue;
                }
                let t0 = Instant::now();
                // Native in-process capture first (no fork, fast under
                // load); fall back to the screencapture subprocess when it
                // fails (permissions, odd pixel depth).
                let native = video::capture_native();
                let t1 = Instant::now();
                let data = match native {
                    Ok((rgb, w, h)) => enc.encode_rgb(&rgb, w, h),
                    Err(native_err) => {
                        eprintln!("[video] native failed ({native_err:#}), trying screencapture");
                        match video::capture_shot().await.and_then(|s| enc.encode_png(&s)) {
                            Ok(d) => Ok(d),
                            Err(e) => Err(e),
                        }
                    }
                };
                let t2 = Instant::now();
                let data = match data {
                    Ok(d) => d,
                    Err(e) => {
                        eprintln!("[video] {e:#}");
                        continue;
                    }
                };
                frames += 1;
                cap_us += t1.duration_since(t0).as_micros();
                enc_us += t2.duration_since(t1).as_micros();
                if stat_at.elapsed() >= Duration::from_secs(30) {
                    eprintln!(
                        "[video] {frames} frames: capture avg {}ms encode avg {}ms",
                        cap_us / frames.max(1) as u128 / 1000,
                        enc_us / frames.max(1) as u128 / 1000
                    );
                    frames = 0;
                    cap_us = 0;
                    enc_us = 0;
                    stat_at = Instant::now();
                }
                if data.is_empty() || !ev.connected() {
                    continue;
                }
                let now = Instant::now();
                let dur = now
                    .saturating_duration_since(prev)
                    .clamp(Duration::from_millis(1), Duration::from_millis(2000));
                prev = now;
                if let Err(e) = track.write(Bytes::from(data), dur).await {
                    eprintln!("[video] write: {e:#}");
                    break;
                }
            }
        }));
    }

    // Microphone is best effort: failure means silence, like the Python client.
    // spec.mic = None keeps the line silent (the daemon always runs silent:
    // voice goes through skyvoice.sh, never through the realtime channel).
    if let Some(want) = spec.mic.as_deref() {
        let mic_res = if want.eq_ignore_ascii_case("default") {
            audio::open_default()
        } else {
            audio::open_named(want)
        };
        match mic_res {
            Ok(mut mic) => {
                let track = Arc::clone(&audio_track);
                let ev = events.clone();
                media_tasks.push(tokio::spawn(async move {
                    let mut enc = match opus::Encoder::new(
                        audio::SAMPLE_RATE,
                        opus::Channels::Stereo,
                        opus::Application::Voip,
                    ) {
                        Ok(e) => e,
                        Err(e) => {
                            eprintln!("[mic] opus: {e}");
                            return;
                        }
                    };
                    let mut out = [0u8; 4000];
                    let mut sent: u64 = 0;
                    let mut peak: f32 = 0.0;
                    let mut window = Instant::now();
                    while let Some(frame) = mic.rx.recv().await {
                        if !ev.connected() {
                            continue;
                        }
                        let energy = (frame
                            .iter()
                            .map(|v| {
                                let s = *v as f32 / 32768.0;
                                s * s
                            })
                            .sum::<f32>()
                            / frame.len().max(1) as f32)
                            .sqrt();
                        if energy > peak {
                            peak = energy;
                        }
                        let n = match enc.encode(&frame, &mut out) {
                            Ok(n) => n,
                            Err(e) => {
                                eprintln!("[mic] encode: {e}");
                                continue;
                            }
                        };
                        if let Err(e) = track
                            .write(
                                Bytes::copy_from_slice(&out[..n]),
                                Duration::from_millis(20),
                            )
                            .await
                        {
                            eprintln!("[mic] write: {e:#}");
                            break;
                        }
                        sent += 1;
                        if window.elapsed() >= Duration::from_secs(5) {
                            eprintln!("[mic] sent={sent} peak_rms={peak:.3}");
                            sent = 0;
                            peak = 0.0;
                            window = Instant::now();
                        }
                    }
                }));
            }
            Err(e) => {
                eprintln!("[mic] khong mo duoc mic ({e:#}); chay tiep trong im lang")
            }
        }
    } else {
        eprintln!("[mic] off (silence)");
    }

    // ---- command loop ------------------------------------------------------
    let mut deadline = if spec.wait_secs == 0 {
        None
    } else {
        Some(Instant::now() + Duration::from_secs(spec.wait_secs))
    };
    // Two tiers: before the first command batch the model can take 12s+
    // to think (90s budget). After a batch, silence is not proof of success.
    // Ask for a missing label once within the existing 20s window. Keep this well below the caller's wait budget
    // (240s by default), or a finished run is reported as budget exhausted. Any message
    // resets the timer; an explicit stop/hangup still exits immediately.
    const IDLE_PRE_COMMAND: Duration = Duration::from_secs(90);
    const IDLE_POST_COMMAND: Duration = Duration::from_secs(20);
    let mut last_msg = Instant::now();
    const REPORT_AFTER: Duration = Duration::from_secs(7);
    const REPORT_REQUEST: &str = concat!(
        "Look at the screen now. If finished, draw a text1 ink reply in the top left corner ",
        "using the screen annotation tool. Its text must begin with TASK_DONE: ",
        "followed by the visible result, or TASK_FAILED: and the reason if unsuccessful. ",
        "Do not click or type to answer. Never repeat a previous action."
    );
    let mut saw_command = false;
    let mut request_report = spec.screen && spec.prompt.contains("TASK_DONE:");
    let mut tail: Vec<String> = Vec::new();
    // Daemon cancel arrives here even while blocked in recv(); closing pc
    // afterwards fails the media tasks' next write so they die too.
    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_loop = Arc::clone(&cancelled);
    // A follow-up gets less patience before its first command: the model is
    // already connected, so silence means it did not take the message.
    let mut pre_command = IDLE_PRE_COMMAND;
    let mut done_sent = false;
    let reason: String = 'tasks: loop {
    let mut report_sent = false;
    let mut acknowledged = false;
    let reason: String = loop {
        if cancelled_loop.load(Ordering::Relaxed) {
            break "cancelled".to_string();
        }
        if let Some(end) = deadline {
            if Instant::now() >= end {
                break "wait budget exhausted".to_string();
            }
        }
        let idle_budget = if saw_command { IDLE_POST_COMMAND } else { pre_command };
        let idle_left = idle_budget.saturating_sub(last_msg.elapsed());
        if idle_left.is_zero() {
            break format!("idle {}s sau message cuoi: dong session som", idle_budget.as_secs());
        }
        tokio::select! {
            biased;
            _ = cancel.notified() => {
                cancelled_loop.store(true, Ordering::Relaxed);
                break "cancelled".to_string();
            }
            _ = tokio::time::sleep(deadline.map_or(idle_left, |end| end.saturating_duration_since(Instant::now()))), if deadline.is_some() => {
                break "wait budget exhausted".to_string();
            }
            _ = tokio::time::sleep(idle_left) => {
                break format!("idle {}s sau message cuoi: dong session som", idle_budget.as_secs());
            }
            got = rx.recv() => {
                let Some(ev) = got else { break "channel closed".to_string() };
                last_msg = Instant::now();
                match ev {
                    Ev::Open => sink.emit(SessionEvent::Message { kind: String::new(), text: format!("[+{}ms] channel open: id=0 label=''", ms()) }),
                    Ev::Closed => break "session.closed (channel)".to_string(),
                    Ev::Message(raw) => {
                        let v: serde_json::Value = match serde_json::from_str(&raw) {
                            Ok(v) => v,
                            Err(_) => {
                                sink.emit(SessionEvent::Message { kind: "non-JSON".to_string(), text: truncate(&raw, 200) });
                                continue;
                            }
                        };
                        let kind = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
                        match kind {
                            "session.created" => {
                                let id = v.pointer("/session/id").and_then(|s| s.as_str()).unwrap_or("?").to_string();
                                let computer = v.pointer("/session/computer").map(|c| c.to_string()).unwrap_or_default();
                                push_tail(&mut tail, format!("session.created: {id}"));
                                sink.emit(SessionEvent::Started { session_id: id, computer });
                            }
                            "computer.commands" => {
                                saw_command = true;
                                let batch = v.get("batch_seq").map(|b| b.to_string()).unwrap_or_default();
                                let updates: Vec<serde_json::Value> = v.get("updates").and_then(|u| u.as_array()).cloned().unwrap_or_default();
                                for u in &updates {
                                    let op = u.get("op").and_then(|o| o.as_str()).unwrap_or("?").to_string();
                                    let cid = u.get("command_id").and_then(|c| c.as_str()).unwrap_or("?").to_string();
                                    let cmd = u.get("command").map(|c| c.to_string()).unwrap_or_default();
                                    push_tail(&mut tail, format!("COMMAND batch={batch} op={op} id={cid}"));
                                    sink.emit(SessionEvent::Command { batch: batch.clone(), op, command_id: cid, command: truncate(&cmd, 500) });
                                }
                                let results = tokio::select! {
                                    biased;
                                    _ = cancel.notified() => {
                                        cancelled_loop.store(true, Ordering::Relaxed);
                                        break "cancelled".to_string();
                                    }
                                    results = handler.handle_updates(&updates) => results,
                                };
                                if !results.is_empty() {
                                    let evt = protocol::results_event(results, &handler.held_modifiers());
                                    if let Err(e) = dc.send_text(&evt.to_string()).await {
                                        break format!("results send failed: {e:#}");
                                    }
                                    push_tail(&mut tail, format!("RESULTS sent batch={batch}"));
                                    sink.emit(SessionEvent::ResultsSent { batch });
                                    acknowledged = true;
                                    last_msg = Instant::now();
                                }
                                if handler.stopped {
                                    break "stop/hangup -> dong session".to_string();
                                }
                                // The model announces the outcome with an annotation:
                                // end now instead of waiting out the idle timer.
                                if updates.iter().any(|u| u["op"] == "ready" && u.get("command").is_some_and(reports_outcome)) {
                                    break "outcome reported".to_string();
                                }
                            }
                            "session.closed" => {
                                let why = v.get("reason").map(|r| r.to_string()).unwrap_or_default();
                                break format!("session.closed: {why}");
                            }
                            _ => sink.emit(SessionEvent::Message { kind: kind.to_string(), text: truncate(&raw, 500) }),
                        }
                    }
                }
            }
            // Prioritize queued commands and Stop over the reminder. Never replay
            // the task, extend the idle timer or infer success from an input ACK.
            _ = tokio::time::sleep(REPORT_AFTER.saturating_sub(last_msg.elapsed())),
                if request_report && acknowledged && !report_sent => {
                report_sent = true;
                let event = protocol::text_event(REPORT_REQUEST).to_string();
                tokio::select! {
                    biased;
                    _ = cancel.notified() => break "cancelled".to_string(),
                    result = timeout(Duration::from_secs(2), dc.send_text(&event)) => {
                        let sent = matches!(result, Ok(Ok(_)));
                        sink.emit(SessionEvent::Message {
                            kind: "outcome.request".to_string(),
                            text: if sent { "sent" } else { "unavailable" }.to_string(),
                        });
                    }
                }
            }
        }
    };
    // A parked connection can outlive the task by minutes. Never park with
    // input held or carry modifiers into the next task.
    handler.release_all();
    // Only a clean, self-reported end leaves a session worth reusing.
    let Some(next_tasks) = follow.as_mut().filter(|_| reason == "outcome reported") else {
        break 'tasks reason;
    };
    driving.store(false, Ordering::Relaxed);
    sink.emit(SessionEvent::Done { reason: reason.clone(), tail: tail.clone() });
    eprintln!("[warm] parked for up to {}s", KEEP_WARM.as_secs());
    let park = tokio::time::sleep(KEEP_WARM);
    tokio::pin!(park);
    let next = loop {
        tokio::select! {
            _ = &mut park => break None,
            next = next_tasks.recv() => break next,
            got = rx.recv() => match got {
                None | Some(Ev::Closed) => break None,
                Some(Ev::Message(raw)) => {
                    // Nothing is executed without a task; only notice the end.
                    let kind = serde_json::from_str::<serde_json::Value>(&raw)
                        .ok()
                        .and_then(|v| v.get("type").and_then(|t| t.as_str()).map(str::to_string))
                        .unwrap_or_default();
                    if kind == "session.closed" || kind == "error" {
                        break None;
                    }
                }
                Some(Ev::Open) => {}
            }
        }
    };
    let Some(next) = next else {
        done_sent = true;
        break 'tasks reason;
    };
    eprintln!("[warm] follow-up on the open session");
    sink = next.sink;
    cancel = next.cancel;
    driving.store(true, Ordering::Relaxed);
    // Let fresh frames arrive before the model is asked to act on them.
    tail.clear();
    tokio::select! {
        biased;
        _ = cancel.notified() => break 'tasks "cancelled".to_string(),
        _ = tokio::time::sleep(Duration::from_millis(700)) => {}
    }
    saw_command = false;
    request_report = spec.screen && next.prompt.contains("TASK_DONE:");
    pre_command = Duration::from_secs(30);
    last_msg = Instant::now();
    deadline = (next.wait_secs != 0).then(|| Instant::now() + Duration::from_secs(next.wait_secs));
    if let Err(e) = dc.send_text(&protocol::text_event(&next.prompt).to_string()).await {
        break 'tasks format!("follow-up send failed: {e:#}");
    }
    };

    driving.store(false, Ordering::Relaxed);
    // Belt and suspenders: media tasks usually exit on their own when the
    // next track write fails, but a task parked in a slow capture would
    // survive as a zombie. Abort them all; the 10s capture timeout plus
    // kill_on_drop reaps any in-flight screencapture.
    for t in media_tasks {
        t.abort();
    }
    pc.close().await?;
    let done_tail = tail.clone();
    if !done_sent {
        sink.emit(SessionEvent::Done { reason: reason.clone(), tail: done_tail });
    }
    // One-shot CLI compat: the old client printed the exit reason and
    // "closed" on stdout.
    if std::env::var("SKYREVERSE_QUIET_DONE").is_err() {
        println!("[+{}ms] {reason}", ms());
        println!("closed");
    }
    Ok(())
}

fn push_tail(tail: &mut Vec<String>, line: String) {
    tail.push(line);
    if tail.len() > 60 {
        tail.remove(0);
    }
}

/// Only status annotations count. Typed or on-screen text cannot end a session.
fn reports_outcome(cmd: &serde_json::Value) -> bool {
    let annotation = cmd["type"] == "computer.label"
        || (cmd["type"] == "computer.ink" && cmd["tool"] == "text1");
    annotation && cmd
            .get("text")
            .and_then(|t| t.as_str())
            .is_some_and(|t| t.starts_with("TASK_DONE:") || t.starts_with("TASK_FAILED:"))
}

#[cfg(test)]
mod outcome_tests {
    use super::reports_outcome;
    use serde_json::json;

    #[test]
    fn screen_tasks_advertise_and_recognize_text_ink() {
        let session = crate::protocol::build_session(Some("Report TASK_DONE: after checking"));
        assert_eq!(session["computer"]["drawing"]["supported"][0], "ink");
        assert!(crate::protocol::build_session(None)["computer"].get("drawing").is_none());
        for text in ["TASK_DONE: 731 visible", "TASK_FAILED: editor missing"] {
            assert!(reports_outcome(&json!({"type":"computer.ink","tool":"text1","text":text})));
            assert!(!reports_outcome(&json!({"type":"computer.ink","tool":"pen","text":text})));
        }
        assert!(!reports_outcome(&json!({"type":"computer.ink","tool":"text1","text":"731"})));
    }

    #[test]
    fn only_an_outcome_label_ends_the_session() {
        assert!(reports_outcome(&json!({"type": "computer.label", "text": "TASK_DONE: typed"})));
        assert!(reports_outcome(&json!({"type": "computer.label", "text": "TASK_FAILED: blank"})));
        assert!(!reports_outcome(&json!({"type": "computer.text", "text": "TASK_DONE: typed"})));
        assert!(!reports_outcome(&json!({"type": "computer.label", "text": "working on it"})));
    }
}
