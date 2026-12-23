//! Microphone capture via an ffmpeg AVFoundation subprocess, delivering
//! stereo 48 kHz s16le 20 ms frames for the Opus encoder.
//! Stereo is required: we negotiate `opus/48000/2`, and mono packets in a
//! stereo stream decode wrong server-side (the model hears silence).
//!
//! The previous cpal backend opened the device successfully but never
//! delivered a single callback on this machine (no OS mic indicator, no
//! frames), most likely grabbing a silent virtual device or a stream macOS
//! never starts. ffmpeg is proven on this exact host, and lets the user
//! pick a device by name substring (the box has several virtual mics).
//! Best effort like the Python client: no usable device means silence
//! (the audio track simply sends nothing), never a hard failure.

use anyhow::{Context, Result};
use std::io::Read;
use std::process::{Child, Command, Stdio};
use tokio::sync::mpsc;

pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: usize = 2;
pub const FRAME_LEN: usize = 960; // samples per channel; 20 ms @ 48 kHz
pub const FRAME_BYTES: usize = FRAME_LEN * CHANNELS * 2;

pub struct Mic {
    _child: Child,
    pub rx: mpsc::Receiver<Vec<i16>>,
}

impl Drop for Mic {
    fn drop(&mut self) {
        let _ = self._child.kill();
    }
}

pub fn device_label(device: &str) -> String {
    device.to_string()
}

pub fn open_default() -> Result<Mic> {
    open_ffmpeg("default")
}

/// Pick an input by substring (case-insensitive), e.g. --mic MacBook.
/// ffmpeg resolves ":<query>" against AVFoundation device names.
pub fn open_named(query: &str) -> Result<Mic> {
    open_ffmpeg(query)
}

fn open_ffmpeg(query: &str) -> Result<Mic> {
    let spec = format!(":{query}");
    eprintln!("[mic] device: {spec} (via ffmpeg)");
    let mut child = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "avfoundation",
            "-i",
            &spec,
            "-ac",
            "2",
            "-ar",
            "48000",
            "-f",
            "s16le",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .with_context(|| format!("spawn ffmpeg for mic {spec}"))?;
    let mut stdout = child.stdout.take().context("no ffmpeg stdout")?;
    let (tx, rx) = mpsc::channel::<Vec<i16>>(8);
    std::thread::spawn(move || {
        let mut buf = [0u8; FRAME_BYTES];
        loop {
            if stdout.read_exact(&mut buf).is_err() {
                break;
            }
            let frame: Vec<i16> = buf
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]))
                .collect();
            if tx.blocking_send(frame).is_err() {
                break;
            }
        }
    });
    Ok(Mic { _child: child, rx })
}
