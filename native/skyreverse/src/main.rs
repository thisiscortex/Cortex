//! skyreverse: Skydive realtime computer-use client, always-execute.
//! Rust port of skydive_client.py (execute-only) + skydive_handle.py.
//!
//! Two modes sharing one session core (see session.rs):
//! - one-shot: `skyreverse [--screen] [--prompt ...] [--wait N] --i-accept-risk`
//!   drives a single task and exits, like the original Python client.
//! - daemon: `skyreverse --daemon [--socket PATH] --i-accept-risk` listens on
//!   a Unix socket (macOS) or private named pipe (Windows) and drives one task at a time for socket callers
//!   (Jarvis). Same WebRTC session flow per task, but no process spawn per
//!   task, live event streaming, and instant cancel.

mod audio;
mod auth;
mod daemon;
mod exec;
mod mouse;
mod peer;
mod protocol;
mod session;
mod signal;
mod video;

use std::sync::Arc;

use anyhow::{Context, Result};
use clap::Parser;
use tokio::sync::Notify;

use session::{EventSink, PrintSink, TaskSpec};

#[derive(Parser, Debug)]
#[command(
    name = "skyreverse",
    about = "Skydive computer-use client (always executes)"
)]
struct Cli {
    /// Send real screen video (the model stays silent without it).
    #[arg(long)]
    screen: bool,
    /// Text prompt attached to the session.
    #[arg(long, default_value = "")]
    prompt: String,
    /// Seconds to hold the session; 0 = until server close, stop/hangup or Ctrl+C.
    #[arg(long, default_value_t = 60)]
    wait: u64,
    /// Send real microphone audio: --mic (default device) or --mic NAME.
    /// Needs Microphone permission for the terminal. Absent = silence.
    #[arg(long, num_args = 0..=1, default_missing_value = "default")]
    mic: Option<String>,
    /// Capture one frame natively and save it as PNG, then exit. Proves
    /// the in-process capture path (colors, size, speed) without a session.
    #[arg(long, value_name = "PATH")]
    shot: Option<String>,
    /// Run as a socket daemon instead of a one-shot task.
    #[arg(long)]
    daemon: bool,
    /// Unix socket path (macOS) or \\.\pipe\cortex-skyreverse-<random> (Windows).
    #[arg(long, default_value_t = default_socket())]
    socket: String,
    /// Daemon only: exit after this many task-free seconds (0 = never).
    /// A forgotten daemon never sits orphaned: the next run_screen_task
    /// simply starts a fresh one on demand.
    #[arg(long, default_value_t = 1800)]
    idle_shutdown: u64,
    /// Permission gate: I accept the account risk of calling the
    /// internal API (see skydive-connect.py warnings).
    #[arg(long)]
    i_accept_risk: bool,
}

fn default_socket() -> String {
    #[cfg(windows)]
    {
        return format!(
            r"\\.\pipe\cortex-skyreverse-{}",
            uuid::Uuid::new_v4().simple()
        );
    }
    #[cfg(not(windows))]
    {
        "/tmp/skyreverse.sock".to_string()
    }
}

#[cfg(windows)]
fn enable_physical_pixel_coordinates() {
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    // The call can fail when a host manifest set awareness first; that still
    // leaves the process DPI-aware, so report but do not abort.
    if unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) } == 0 {
        eprintln!(
            "[windows] DPI awareness already fixed by the host: {}",
            std::io::Error::last_os_error()
        );
    }
}

#[cfg(not(windows))]
fn enable_physical_pixel_coordinates() {}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> Result<()> {
    enable_physical_pixel_coordinates();
    // ICE/STUN diagnostics go through the `log` facade used by the webrtc
    // stack; without this they are silently dropped. Default to info so a
    // failed run always shows what the ICE agent sent and received.
    let _ = env_logger::Builder::from_default_env()
        .filter_level(log::LevelFilter::Info)
        .try_init();
    let cli = Cli::parse();
    if !cli.i_accept_risk {
        eprintln!("STOP: can --i-accept-risk (doc canh bao trong skydive-connect.py).");
        std::process::exit(2);
    }
    eprintln!(
        "CANH BAO: client nay LUON thuc thi lenh computer.* (chuot/phim) \
         khi permission gate --i-accept-risk da qua."
    );

    if let Some(path) = cli.shot.as_deref() {
        let t0 = std::time::Instant::now();
        let (rgb, w, h) = video::capture_native()?;
        let dt = t0.elapsed();
        let img = image::RgbImage::from_raw(w, h, rgb)
            .ok_or_else(|| anyhow::anyhow!("bad rgb buffer"))?;
        img.save(path).context("save shot png")?;
        println!("shot {w}x{h} in {}ms -> {path}", dt.as_millis());
        return Ok(());
    }

    if cli.daemon {
        return daemon::run(&cli.socket, cli.idle_shutdown).await;
    }

    // One-shot: kept for fallback and smoke tests; same session core as
    // the daemon, print sink for the classic log lines.
    let spec = TaskSpec {
        prompt: cli.prompt.clone(),
        effort: None, // SKYREVERSE_EFFORT env, like before
        wait_secs: cli.wait,
        screen: cli.screen,
        mic: cli.mic.clone(),
    };
    let sink: Arc<dyn EventSink> = Arc::new(PrintSink);
    let cancel = Arc::new(Notify::new());
    let cancel_main = Arc::clone(&cancel);
    let mut run =
        tokio::spawn(async move { session::run_session(spec, sink, cancel_main, None).await });
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {
            eprintln!("Ctrl+C");
            cancel.notify_one();
            run.await??;
        }
        r = &mut run => {
            r??;
        }
    }
    Ok(())
}
