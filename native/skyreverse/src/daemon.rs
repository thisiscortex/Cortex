//! Socket daemon: one long-lived skyreverse process driving many tasks.
//!
//! Wire protocol is NDJSON over a Unix socket or Windows named pipe. Client -> server, one object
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
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
#[cfg(unix)]
use tokio::net::UnixListener;
use tokio::sync::{mpsc, Mutex, Notify};

use crate::session::{run_session, ChannelSink, EventSink, NextTask, SessionEvent, TaskSpec};

struct LiveTask {
    id: String,
    cancel: Arc<Notify>,
}

struct Daemon {
    /// The one running task, if any.
    live: Mutex<Option<LiveTask>>,
    /// Socket writers by connection, so events reach the owner even when
    /// they are emitted from the session task.
    writers: Mutex<HashMap<u64, Arc<Mutex<DynWriter>>>>,
    next_conn: Mutex<u64>,
    shutdown: Notify,
    /// Last moment the slot became free; drives idle auto-shutdown.
    idle_since: Mutex<std::time::Instant>,
    /// The session kept open for the last owner's next task.
    warm: Mutex<Option<Warm>>,
}

type DynWriter = Pin<Box<dyn AsyncWrite + Send>>;

/// Reused only by the same owner with the same reasoning effort, so one chat
/// never continues another chat's conversation.
struct Warm {
    owner: String,
    effort: Option<String>,
    screen: bool,
    tasks: mpsc::Sender<NextTask>,
}

async fn send(writer: &Arc<Mutex<DynWriter>>, v: &Value) {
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
fn new_daemon() -> Arc<Daemon> {
    Arc::new(Daemon {
        live: Mutex::new(None),
        writers: Mutex::new(HashMap::new()),
        next_conn: Mutex::new(0),
        shutdown: Notify::new(),
        idle_since: Mutex::new(Instant::now()),
        warm: Mutex::new(None),
    })
}

pub async fn run(socket_path: &str, idle_shutdown_secs: u64) -> Result<()> {
    #[cfg(unix)]
    return run_unix(socket_path, idle_shutdown_secs).await;
    #[cfg(windows)]
    return run_windows(socket_path, idle_shutdown_secs).await;
}

#[cfg(unix)]
async fn run_unix(socket_path: &str, idle_shutdown_secs: u64) -> Result<()> {
    let _ = std::fs::remove_file(socket_path);
    let listener = UnixListener::bind(socket_path).context("bind daemon socket")?;
    eprintln!(
        "[daemon] listening on {socket_path} pid={}",
        std::process::id()
    );
    let daemon = new_daemon();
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

#[cfg(windows)]
fn valid_pipe_name(path: &str) -> bool {
    let Some(suffix) = path.strip_prefix(r"\\.\pipe\cortex-skyreverse-") else {
        return false;
    };
    (32..=64).contains(&suffix.len()) && suffix.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(windows)]
fn current_user_sid() -> Result<String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree};
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    struct HandleGuard(windows_sys::Win32::Foundation::HANDLE);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    let mut token = null_mut();
    anyhow::ensure!(
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } != 0,
        "OpenProcessToken failed: {}",
        std::io::Error::last_os_error()
    );
    let token = HandleGuard(token);
    let mut bytes = 0u32;
    unsafe {
        GetTokenInformation(token.0, TokenUser, null_mut(), 0, &mut bytes);
    }
    anyhow::ensure!(
        bytes >= std::mem::size_of::<TOKEN_USER>() as u32,
        "GetTokenInformation returned no size"
    );
    let mut buffer = vec![0u8; bytes as usize];
    anyhow::ensure!(
        unsafe {
            GetTokenInformation(
                token.0,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                bytes,
                &mut bytes,
            )
        } != 0,
        "GetTokenInformation failed: {}",
        std::io::Error::last_os_error()
    );
    let user = unsafe { (buffer.as_ptr() as *const TOKEN_USER).read_unaligned() };
    let mut string_sid = null_mut();
    anyhow::ensure!(
        unsafe { ConvertSidToStringSidW(user.User.Sid, &mut string_sid) } != 0,
        "ConvertSidToStringSidW failed: {}",
        std::io::Error::last_os_error()
    );
    let mut len = 0usize;
    unsafe {
        while *string_sid.add(len) != 0 {
            len += 1;
        }
    }
    let value = String::from_utf16(unsafe { std::slice::from_raw_parts(string_sid, len) })
        .context("decode current user SID")?;
    unsafe {
        LocalFree(string_sid.cast());
    }
    Ok(value)
}

#[cfg(windows)]
const PIPE_INSTANCES: usize = 16;

#[cfg(windows)]
fn create_secure_pipe(
    path: &str,
    first: bool,
) -> Result<tokio::net::windows::named_pipe::NamedPipeServer> {
    use std::ptr::null_mut;
    use tokio::net::windows::named_pipe::ServerOptions;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;

    anyhow::ensure!(
        valid_pipe_name(path),
        "invalid Windows Skyreverse pipe name"
    );
    let sid = current_user_sid()?;
    // Protected DACL: deny network/anonymous, then grant only this user SID.
    let sddl = format!("D:P(D;;GA;;;NU)(D;;GA;;;AN)(A;;GA;;;{sid})");
    let wide: Vec<u16> = sddl.encode_utf16().chain(std::iter::once(0)).collect();
    let mut descriptor = null_mut();
    anyhow::ensure!(
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                wide.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            )
        } != 0,
        "build pipe security descriptor failed: {}",
        std::io::Error::last_os_error()
    );
    let mut attrs = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor,
        bInheritHandle: 0,
    };
    let mut options = ServerOptions::new();
    options
        .first_pipe_instance(first)
        .max_instances(PIPE_INSTANCES)
        .reject_remote_clients(true);
    let created = unsafe {
        options.create_with_security_attributes_raw(
            path,
            (&mut attrs as *mut SECURITY_ATTRIBUTES).cast(),
        )
    };
    unsafe {
        LocalFree(descriptor.cast());
    }
    Ok(created.context("create private Windows named pipe")?)
}

#[cfg(windows)]
async fn run_windows(socket_path: &str, idle_shutdown_secs: u64) -> Result<()> {
    let daemon = new_daemon();
    let mut listener = create_secure_pipe(socket_path, true)?;
    eprintln!(
        "[daemon] private Windows pipe ready pid={}",
        std::process::id()
    );
    let mut tasks = tokio::task::JoinSet::new();
    let mut idle_tick =
        tokio::time::interval(Duration::from_secs(idle_shutdown_secs.min(30).max(1)));
    idle_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                eprintln!("[daemon] Ctrl+C, shutting down");
                break;
            }
            _ = daemon.shutdown.notified() => break,
            _ = idle_tick.tick(), if idle_shutdown_secs > 0 => {
                let live = daemon.live.lock().await;
                let idle_for = daemon.idle_since.lock().await.elapsed().as_secs();
                if live.is_none() && idle_for >= idle_shutdown_secs {
                    eprintln!("[daemon] idle {idle_for}s with no task: shutting down");
                    break;
                }
                continue;
            }
            // Reserve one instance for the listener. At capacity wait for a
            // client to leave instead of failing the daemon on pipe creation.
            connected = listener.connect(), if tasks.len() + 1 < PIPE_INSTANCES => {
                connected.context("accept Windows named pipe")?;
                // Create the next accepting instance before handing this one
                // to its client. status/cancel/shutdown must remain reachable
                // while a task-owning connection stays open.
                let next = create_secure_pipe(socket_path, false)?;
                let connected = std::mem::replace(&mut listener, next);
                let daemon2 = Arc::clone(&daemon);
                tasks.spawn(async move {
                    if let Err(error) = handle_conn_tracked(daemon2, connected).await {
                        eprintln!("[daemon] conn error: {error:#}");
                    }
                });
            }
            Some(joined) = tasks.join_next(), if !tasks.is_empty() => {
                if let Err(error) = joined { eprintln!("[daemon] connection task failed: {error}"); }
            }
        }
    }
    let live = daemon.live.lock().await;
    if let Some(task) = live.as_ref() {
        task.cancel.notify_one();
    }
    drop(live);
    tasks.abort_all();
    while tasks.join_next().await.is_some() {}
    Ok(())
}

/// handle_conn plus owner tracking: records (task id, conn) on run_task and
/// cancels that exact task if its connection drops.
async fn handle_conn_tracked<S>(daemon: Arc<Daemon>, stream: S) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let conn: u64 = {
        let mut n = daemon.next_conn.lock().await;
        *n += 1;
        *n
    };
    let (rh, wh) = tokio::io::split(stream);
    {
        let mut writers = daemon.writers.lock().await;
        writers.insert(conn, Arc::new(Mutex::new(Box::pin(wh))));
    }
    let mut my_task: Option<String> = None;
    let mut lines = BufReader::new(rh).lines();
    let writer = {
        let writers = daemon.writers.lock().await;
        Arc::clone(writers.get(&conn).context("missing own writer")?)
    };
    let mut read_error = None;
    loop {
        let line = match lines.next_line().await {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(error) => {
                read_error = Some(error);
                break;
            }
        };
        let v: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                send(&writer, &json!({"event":"error","error":"not JSON"})).await;
                continue;
            }
        };
        match v.get("cmd").and_then(|c| c.as_str()) {
            Some("run_task") => {
                let id = v
                    .get("id")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                let prompt = v
                    .get("prompt")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                if id.is_empty() || prompt.is_empty() {
                    send(
                        &writer,
                        &json!({"event":"error","id":id,"error":"run_task needs id + prompt"}),
                    )
                    .await;
                    continue;
                }
                let effort = v.get("effort").and_then(|s| s.as_str()).map(str::to_string);
                let wait_secs = v.get("wait_secs").and_then(|s| s.as_u64()).unwrap_or(150);
                let screen = v.get("screen").and_then(|s| s.as_bool()).unwrap_or(true);
                let owner = v
                    .get("owner")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                // Claim single flight BEFORE spawning so my_task is accurate.
                let claimed = {
                    let mut live = daemon.live.lock().await;
                    if live.is_some() {
                        false
                    } else {
                        let cancel = Arc::new(Notify::new());
                        *live = Some(LiveTask {
                            id: id.clone(),
                            cancel: Arc::clone(&cancel),
                        });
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
                            let task = NextTask {
                                prompt: prompt.clone(),
                                wait_secs,
                                sink: Arc::clone(&sink),
                                cancel: Arc::clone(&cancel),
                            };
                            let owner_key = (!owner.is_empty()).then_some(owner);
                            let mut warm = daemon2.warm.lock().await;
                            let reused = match (warm.as_ref(), owner_key.as_ref()) {
                                (Some(w), Some(owner))
                                    if w.owner == *owner
                                        && w.effort == effort
                                        && w.screen == screen =>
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
                                    *warm = Some(Warm {
                                        owner,
                                        effort: effort.clone(),
                                        screen,
                                        tasks,
                                    });
                                    follow
                                });
                                if follow.is_none() {
                                    *warm = None;
                                }
                                drop(warm);
                                let spec = TaskSpec {
                                    prompt,
                                    effort,
                                    wait_secs,
                                    screen,
                                    mic: None,
                                };
                                tokio::spawn(async move {
                                    let failed = Arc::clone(&sink);
                                    if let Err(e) = run_session(spec, sink, cancel, follow).await {
                                        failed.emit(SessionEvent::Done {
                                            reason: format!("error: {e:#}"),
                                            tail: Vec::new(),
                                        });
                                    }
                                });
                            }
                            // One line per batch/done in the daemon log: a silent
                            // session is diagnosable without the socket.
                            let mut finished = false;
                            while let Some(ev) = rx.recv().await {
                                match &ev {
                                    SessionEvent::Command {
                                        batch,
                                        op,
                                        command_id,
                                        ..
                                    } => {
                                        eprintln!(
                                            "[daemon] {id2} batch={batch} op={op} id={command_id}"
                                        );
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
    if let Some(error) = read_error {
        return Err(error).context("read daemon connection");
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
