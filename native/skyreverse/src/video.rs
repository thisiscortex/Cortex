//! Screen capture (macOS screencapture, like the Python client) scaled to
//! the 1056x532 model pixels, then H.264 encoded with OpenH264.
//! Encoder settings mirror freefall-ref's FrameEncoder.

use anyhow::{Context, Result};
use image::imageops::FilterType;
use openh264::OpenH264API;
use openh264::encoder::{BitRate, Encoder, EncoderConfig, FrameRate, IntraFramePeriod, Profile};
use openh264::formats::{RgbSliceU8, YUVBuffer, YUVSource};

pub const STREAM_W: u32 = 1056;
pub const STREAM_H: u32 = 532;

pub struct FrameEncoder {
    encoder: Encoder,
    yuv: Option<YUVBuffer>,
}

impl FrameEncoder {
    pub fn new() -> Result<Self> {
        let config = EncoderConfig::new()
            .bitrate(BitRate::from_bps(3_000_000))
            .max_frame_rate(FrameRate::from_hz(15.0))
            .profile(Profile::Baseline)
            .intra_frame_period(IntraFramePeriod::from_num_frames(20))
            .skip_frames(true);
        Ok(Self {
            encoder: Encoder::with_api_config(OpenH264API::from_source(), config)?,
            yuv: None,
        })
    }

    /// Decode a screenshot (PNG or JPEG), scale to model pixels, encode one access unit.
    pub fn encode_png(&mut self, png: &[u8]) -> Result<Vec<u8>> {
        let img = image::load_from_memory(png).context("decode screenshot")?;
        self.encode_image(&img)
    }

    /// Encode raw RGB8 bytes (w*h*3) from the native capture path.
    pub fn encode_rgb(&mut self, rgb: &[u8], w: u32, h: u32) -> Result<Vec<u8>> {
        let img = image::RgbImage::from_raw(w, h, rgb.to_vec()).context("bad rgb buffer")?;
        self.encode_image(&image::DynamicImage::ImageRgb8(img))
    }

    fn encode_image(&mut self, img: &image::DynamicImage) -> Result<Vec<u8>> {
        let rgb = img
            .resize_exact(STREAM_W, STREAM_H, FilterType::Triangle)
            .to_rgb8();
        let (w, h) = (rgb.width() as usize, rgb.height() as usize);
        let src = RgbSliceU8::new(rgb.as_raw(), (w, h));
        match self.yuv.as_mut() {
            Some(yuv) if yuv.dimensions() == (w, h) => yuv.read_rgb8(src),
            _ => self.yuv = Some(YUVBuffer::from_rgb8_source(src)),
        }
        let yuv = self.yuv.as_ref().context("missing yuv buffer")?;
        Ok(self.encoder.encode(yuv)?.to_vec())
    }
}

/// Monotonic counter: every capture gets its own temp file, so concurrent
/// sessions inside one daemon process (plus a stale zombie, if any) never
/// step on each other's screenshots.
static CAP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// In-process fullscreen capture via CGDisplay, no fork, no temp file.
/// Under a loaded WindowServer this is several times faster than spawning
/// `screencapture` (~50-200ms vs ~1s). Returns raw RGB bytes at native size.
pub fn capture_native() -> Result<(Vec<u8>, u32, u32)> {
    use core_foundation::data::CFData;
    let display = core_graphics::display::CGDisplay::main();
    let img = display.image().context("CGDisplay image failed")?;
    let (w, h) = (img.width() as u32, img.height() as u32);
    anyhow::ensure!(img.bits_per_pixel() == 32, "unexpected pixel depth {}", img.bits_per_pixel());
    let row = img.bytes_per_row();
    let data: CFData = img.data();
    let src = data.bytes().to_vec();
    anyhow::ensure!(src.len() >= row * h as usize, "short pixel buffer");
    // Display images come back BGRA (premultiplied-first, little-endian):
    // strip row padding and swap to RGB. Alpha is ignored downstream.
    let mut rgb = Vec::with_capacity((w * h * 3) as usize);
    for y in 0..h as usize {
        let off = y * row;
        let line = &src[off..off + (w as usize * 4)];
        for px in line.chunks_exact(4) {
            rgb.push(px[2]);
            rgb.push(px[1]);
            rgb.push(px[0]);
        }
    }
    Ok((rgb, w, h))
}

/// One fullscreen capture, with a hard timeout. A hung screencapture used
/// to wedge the video loop forever: the task would never notice pc.close()
/// and would pile up as a zombie, slowing every later capture. Now a stuck
/// capture is killed after 10s and the loop moves on (or exits on close).
pub async fn capture_shot() -> Result<Vec<u8>> {
    let n = CAP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = format!("/tmp/skyreverse_{}_{n}.jpg", std::process::id());
    let mut child = tokio::process::Command::new("screencapture")
        .args(["-x", "-t", "jpg", "-m", &path])
        .kill_on_drop(true)
        .spawn()
        .context("spawn screencapture")?;
    let status = tokio::time::timeout(std::time::Duration::from_secs(10), child.wait())
        .await
        .context("screencapture timed out (killed)")??;
    anyhow::ensure!(status.success(), "screencapture failed");
    let bytes = tokio::fs::read(&path).await.context("read capture jpg")?;
    let _ = tokio::fs::remove_file(&path).await;
    Ok(bytes)
}

/// Native screen size in pixels, for model-pixel -> display-pixel scaling.
/// Synchronous CoreGraphics query: no subprocess, so the coordinate probe
/// can stay sync and can never wedge like a hung screencapture did.
pub fn native_size() -> (u32, u32) {
    let main = core_graphics::display::CGDisplay::main();
    let (w, h) = (main.pixels_wide() as u32, main.pixels_high() as u32);
    if w > 0 && h > 0 {
        (w, h)
    } else {
        (3024, 1964)
    }
}
