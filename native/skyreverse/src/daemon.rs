//! Socket daemon: one long-lived skyreverse process driving many tasks.
//!
//! Wire protocol is NDJSON over a Unix socket. Client -> server, one object
//! per line:
//!   {"cmd":"run_task","id":"t1","prompt":"...","effort":"medium","wait_secs":150,"screen":true}
//!   {"cmd":"cancel","id":"t1"}
//!   {"cmd":"status"}
//!   {"cmd":"shutdown"}
//! Server -> client, one object per line (every reply carries the task id
//! except status/bye):
//!   {"event":"started","id":"t1","session":"rtc_..."}
//!   {"event":"command","id":"t1","batch":"1","op":"ready","command_id":"...","command":"..."}
//!   {"event":"results","id":"t1","batch":"1"}
//!   {"event":"message","id":"t1","kind":"...","text":"..."}
//!   {"event":"done","id":"t1","reason":"idle 40s ...","tail":[...]}
//!   {"event":"error","id":"t1","error":"busy: ..."}  (run refused, nothing started)
//!   {"event":"status","busy":false,"task":null}
//!   {"event":"bye"}
//!
//! Single flight: one task at a time; a second run_task is refused, never
//! queued, so two callers can never fight over the mouse. If the owning
//! socket drops mid-task the task is cancelled: a dead Jarvis must not
//! leave the driver holding the mouse.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::net::unix::OwnedWriteHalf;
use tokio::sync::{Mutex, Notify, mpsc};

use crate::session::{ChannelSink, EventSink, NextTask, SessionEvent, TaskSpec, run_session};

struct LiveTask {
    id: String,
    cancel: Arc<Notify>,
}

struct Daemon {
    /// The one running task, if any.
    live: Mutex<Option<LiveTask>>,
    /// Socket writers by connection, so events reach the owner even when
    /// they are emitted from the session task.
    writers: Mutex<HashMap<u64, Arc<Mutex<OwnedWriteHalf>>>>,
    next_conn: Mutex<u64>,
    shutdown: Notify,
    /// Last moment the slot became free; drives idle auto-shutdown.
    idle_since: Mutex<std::time::Instant>,
    /// The session kept open for the last owner's next task.
    warm: Mutex<Option<Warm>>,
}

/// Reused only by the same owner with the same reasoning effort, so one chat
/// never continues another chat's conversation.
struct Warm {
    owner: String,
    effort: Option<String>,
    screen: bool,
    tasks: mpsc::Sender<NextTask>,
}

async fn send(writer: &Arc<Mutex<OwnedWriteHalf>>, v: &Value) {
    let line = format!("{v}\n");
    let mut w = writer.lock().await;
    let _ = w.write_all(line.as_bytes()).await;
}

async fn cancel_task(daemon: &Daemon, id: &str) {
    let live = daemon.live.lock().await;
    if let Some(t) = live.as_ref() {
        if t.id == id {
            t.cancel.notify_one();
        }
    }
}

/// Release the single-flight slot for exactly `id` and stamp the moment:
/// the idle watchdog measures task-free time from here.
async fn release(daemon: &Daemon, id: &str) {
    let mut live = daemon.live.lock().await;
    if live.as_ref().map(|t| t.id.as_str()) == Some(id) {
        *live = None;
        *daemon.idle_since.lock().await = Instant::now();
    }
}

/// Run the daemon until `shutdown` or Ctrl+C. One task at a time; a task
/// started by a connection that later drops is cancelled (tracked in
/// handle_conn_tracked). With idle_shutdown_secs > 0 the daemon also exits
/// on its own after that many task-free seconds, so a forgotten daemon
/// never sits orphaned forever: the next run_screen_task simply starts a
/// fresh one through ensureDaemonSocket.
pub async fn run(socket_path: &str, idle_shutdown_secs: u64) -> Result<()> {
    let _ = std::fs::remove_file(socket_path);
    let listener = UnixListener::bind(socket_path).context("bind daemon socket")?;
    eprintln!("[daemon] listening on {socket_path} pid={}", std::process::id());
    let daemon = Arc::new(Daemon {
        live: Mutex::new(None),
        writers: Mutex::new(HashMap::new()),
        next_conn: Mutex::new(0),
        shutdown: Notify::new(),
        idle_since: Mutex::new(Instant::now()),
        warm: Mutex::new(None),
    });
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                eprintln!("[daemon] Ctrl+C, shutting down");
                break;
            }
            _ = daemon.shutdown.notified() => break,
            _ = tokio::time::sleep(Duration::from_secs(idle_shutdown_secs.min(30).max(1))), if idle_shutdown_secs > 0 => {
                let live = daemon.live.lock().await;
                let idle_for = daemon.idle_since.lock().await.elapsed().as_secs();
                if live.is_none() && idle_for >= idle_shutdown_secs {
                    eprintln!("[daemon] idle {idle_for}s with no task: shutting down");
                    break;
                }
            }
            accepted = listener.accept() => {
                let (stream, _) = accepted.context("accept")?;
                let daemon2 = Arc::clone(&daemon);
                tokio::spawn(async move {
                    if let Err(e) = handle_conn_tracked(daemon2, stream).await {
                        eprintln!("[daemon] conn error: {e:#}");
                    }
                });
            }
        }
    }
    // Stop any live task before exiting.
    {
        let live = daemon.live.lock().await;
        if let Some(t) = live.as_ref() {
            t.cancel.notify_one();
        }
    }
    let _ = std::fs::remove_file(socket_path);
    Ok(())
}

/// handle_conn plus owner tracking: records (task id, conn) on run_task and
/// cancels that exact task if its connection drops.
async fn handle_conn_tracked(daemon: Arc<Daemon>, stream: UnixStream) -> Result<()> {
    let conn: u64 = {
        let mut n = daemon.next_conn.lock().await;
        *n += 1;
        *n
    };
    let (rh, wh) = stream.into_split();
    {
        let mut writers = daemon.writers.lock().await;
        writers.insert(conn, Arc::new(Mutex::new(wh)));
    }
    let mut my_task: Option<String> = None;
    let mut lines = BufReader::new(rh).lines();
    let writer = {
        let writers = daemon.writers.lock().await;
        Arc::clone(writers.get(&conn).context("missing own writer")?)
    };
    while let Some(line) = lines.next_line().await? {
        let v: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                send(&writer, &json!({"event":"error","error":"not JSON"})).await;
                continue;
            }
        };
        match v.get("cmd").and_then(|c| c.as_str()) {
            Some("run_task") => {
                let id = v.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
                let prompt = v.get("prompt").and_then(|s| s.as_str()).unwrap_or("").to_string();
                if id.is_empty() || prompt.is_empty() {
                    send(&writer, &json!({"event":"error","id":id,"error":"run_task needs id + prompt"})).await;
                    continue;
                }
                let effort = v.get("effort").and_then(|s| s.as_str()).map(str::to_string);
                let wait_secs = v.get("wait_secs").and_then(|s| s.as_u64()).unwrap_or(150);
                let screen = v.get("screen").and_then(|s| s.as_bool()).unwrap_or(true);
                let owner = v.get("owner").and_then(|s| s.as_str()).unwrap_or("").to_string();
                // Claim single flight BEFORE spawning so my_task is accurate.
                let claimed = {
                    let mut live = daemon.live.lock().await;
                    if live.is_some() {
                        false
                    } else {
                        let cancel = Arc::new(Notify::new());
                        *live = Some(LiveTask { id: id.clone(), cancel: Arc::clone(&cancel) });
                        // Spawn the session with the slot already held.
                        let daemon2 = Arc::clone(&daemon);
                        let id2 = id.clone();
                        tokio::spawn(async move {
                            let writer2 = {
                                let writers = daemon2.writers.lock().await;
                                match writers.get(&conn) {
                                    Some(w) => Arc::clone(w),
                                    None => {
                                        release(&daemon2, &id2).await;
                                        return;
                                    }
                                }
                            };
                            let (tx, mut rx) = mpsc::unbounded_channel::<SessionEvent>();
                            let sink: Arc<dyn EventSink> = Arc::new(ChannelSink { tx });
                            let task = NextTask { prompt: prompt.clone(), wait_secs, sink: Arc::clone(&sink), cancel: Arc::clone(&cancel) };
                            let owner_key = (!owner.is_empty()).then_some(owner);
                            let mut warm = daemon2.warm.lock().await;
                            let reused = match (warm.as_ref(), owner_key.as_ref()) {
                                (Some(w), Some(owner))
                                    if w.owner == *owner && w.effort == effort && w.screen == screen =>
                                {
                                    w.tasks.try_send(task).is_ok()
                                }
                                _ => false,
                            };
                            if reused {
                                eprintln!("[daemon] {id2} reuses the warm session");
                                drop(sink);
                                drop(warm);
                            } else {
                                // Dropping the old sender closes a parked session.
                                let follow = owner_key.map(|owner| {
                                    let (tasks, follow) = mpsc::channel::<NextTask>(1);
                                    *warm = Some(Warm { owner, effort: effort.clone(), screen, tasks });
                                    follow
                                });
                                if follow.is_none() {
                                    *warm = None;
                                }
                                drop(warm);
                                let spec = TaskSpec { prompt, effort, wait_secs, screen, mic: None };
                                tokio::spawn(async move {
                                    let failed = Arc::clone(&sink);
                                    if let Err(e) = run_session(spec, sink, cancel, follow).await {
                                        failed.emit(SessionEvent::Done { reason: format!("error: {e:#}"), tail: Vec::new() });
                                    }
                                });
                            }
                            // One line per batch/done in the daemon log: a silent
                            // session is diagnosable without the socket.
                            let mut finished = false;
                            while let Some(ev) = rx.recv().await {
                                match &ev {
                                    SessionEvent::Command { batch, op, command_id, .. } => {
                                        eprintln!("[daemon] {id2} batch={batch} op={op} id={command_id}");
                                    }
                                    SessionEvent::Done { reason, .. } => {
                                        eprintln!("[daemon] {id2} done: {reason}");
                                        finished = true;
                                        // Free the slot before the caller can ask again.
                                        release(&daemon2, &id2).await;
                                    }
                                    _ => {}
                                }
                                let mut v = serde_json::to_value(&ev).unwrap_or(json!({}));
                                v["id"] = Value::String(id2.clone());
                                send(&writer2, &v).await;
                                if finished {
                                    break;
                                }
                            }
                            if !finished {
                                release(&daemon2, &id2).await;
                                send(&writer2, &json!({"event":"done","id":id2,"reason":"session closed","tail":[]})).await;
                            }
                        });
                        true
                    }
                };
                if claimed {
                    my_task = Some(id);
                } else {
                    send(&writer, &json!({"event":"error","id":id,"error":"busy: another task is driving the screen"})).await;
                }
            }
            Some("cancel") => {
                let id = v.get("id").and_then(|s| s.as_str()).unwrap_or("");
                cancel_task(&daemon, id).await;
            }
            Some("status") => {
                let live = daemon.live.lock().await;
                let (busy, task) = match live.as_ref() {
                    Some(t) => (true, Value::String(t.id.clone())),
                    None => (false, Value::Null),
                };
                send(&writer, &json!({"event":"status","busy":busy,"task":task})).await;
            }
            Some("shutdown") => {
                send(&writer, &json!({"event":"bye"})).await;
                daemon.shutdown.notify_one();
                break;
            }
            _ => {
                send(&writer, &json!({"event":"error","error":"unknown cmd (run_task|cancel|status|shutdown)"})).await;
            }
        }
    }
    // Owner went away: cancel exactly its own task, if still live.
    if let Some(id) = my_task {
        let live = daemon.live.lock().await;
        if live.as_ref().map(|t| t.id.as_str()) == Some(id.as_str()) {
            t_cancel(&live, &id);
        }
    }
    {
        let mut writers = daemon.writers.lock().await;
        writers.remove(&conn);
    }
    Ok(())
}

fn t_cancel(live: &Option<LiveTask>, id: &str) {
    if let Some(t) = live.as_ref() {
        if t.id == id {
            t.cancel.notify_one();
        }
    }
}
