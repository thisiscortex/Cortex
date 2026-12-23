//! Port of skydive_handle.py: executes model computer.* commands on macOS.
//! Native input via enigo (no cliclick subprocess), same command coverage:
//! move/click/drag, hold/release, press, hotkey (incl. spotlight), text
//! (clipboard fallback for non-ASCII), wait/sleep, inspect + drawing
//! no-ops, stop/hangup. Unknown kinds fail closed. Scroll uses the real
//! wheel: model dy > 0 (page-down direction) maps to a negative wheel
//! delta; VERIFY live, flip the sign if it scrolls the wrong way.

use std::collections::HashSet;
use std::io::Write;
use std::process::{Command, Stdio};
use std::time::Instant;

use anyhow::Result;
use enigo::{Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use serde_json::Value;

pub const STREAM_W: f64 = 1056.0;
pub const STREAM_H: f64 = 532.0;

fn num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Object(m) => m.get("absolute")?.as_f64(),
        _ => None,
    }
}

fn mod_key(name: &str) -> Option<Key> {
    match name {
        "cmd" | "command" | "meta" => Some(Key::Meta),
        "ctrl" | "control" => Some(Key::Control),
        "shift" => Some(Key::Shift),
        "option" | "alt" => Some(Key::Alt),
        _ => None,
    }
}

/// Named non-modifier keys, subset of freefall backend/keys.rs enigo_key
/// relevant on macOS.
fn named_key(name: &str) -> Option<Key> {
    Some(match name.to_ascii_lowercase().as_str() {
        "escape" | "esc" => Key::Escape,
        "backspace" => Key::Backspace,
        "delete" => Key::Delete,
        "tab" => Key::Tab,
        "enter" | "return" => Key::Return,
        "space" => Key::Space,
        "home" => Key::Home,
        "end" => Key::End,
        "pageup" => Key::PageUp,
        "pagedown" => Key::PageDown,
        "up" => Key::UpArrow,
        "down" => Key::DownArrow,
        "left" => Key::LeftArrow,
        "right" => Key::RightArrow,
        "f1" => Key::F1,
        "f2" => Key::F2,
        "f3" => Key::F3,
        "f4" => Key::F4,
        "f5" => Key::F5,
        "f6" => Key::F6,
        "f7" => Key::F7,
        "f8" => Key::F8,
        "f9" => Key::F9,
        "f10" => Key::F10,
        "f11" => Key::F11,
        "f12" => Key::F12,
        _ => return None,
    })
}

/// Outcome of one command: executed ok/failed, a local sleep, or session stop.
enum Outcome {
    Done(bool),
    SleepMs(u64),
    Stop,
}

/// Main-screen backing scale (device pixels per point). Mouse events take
/// Cocoa points, but screenshots are device pixels, so model pixels must
/// be divided by this after the pixel mapping. Read live from NSScreen;
/// falls back to 2.0 (Apple Silicon Retina) when unavailable.
fn backing_scale() -> f64 {
    use objc2::class;
    use objc2::msg_send;
    use objc2_app_kit::NSScreen;
    unsafe {
        let screen: *mut NSScreen = msg_send![class!(NSScreen), mainScreen];
        if screen.is_null() {
            return 2.0;
        }
        let scale: f64 = msg_send![screen, backingScaleFactor];
        if scale > 0.0 {
            scale
        } else {
            2.0
        }
    }
}

pub struct ComputerHandler {
    t0: Instant,
    seen: HashSet<String>,
    held: Vec<String>,
    src: Option<(u32, u32)>,
    /// Cached backing scale for model-pixel -> point mapping.
    factor: Option<f64>,
    /// Our own cursor tracking in points. enigo's location() mixes NSEvent
    /// points with a pixel-based flip on Retina, so it cannot be trusted;
    /// every move we make updates this instead.
    cursor: Option<(i32, i32)>,
    enigo: Enigo,
    pub stopped: bool,
    /// A bare `computer.drag` (no destination) starts a press-and-hold that
    /// later moves and a bare release finish, per the official client.
    dragging: bool,
    /// Where the button is currently held (press point, then each drag
    /// step). A bare release drops it here.
    drag_start: Option<(i32, i32)>,
}

impl ComputerHandler {
    pub fn new() -> Result<Self> {
        Ok(Self {
            t0: Instant::now(),
            seen: HashSet::new(),
            held: Vec::new(),
            src: None,
            factor: None,
            cursor: None,
            enigo: Enigo::new(&Settings::default())?,
            stopped: false,
            dragging: false,
            drag_start: None,
        })
    }

    /// Release everything held: mouse drag plus all modifier keys.
    /// Mirrors the official "bare release releases all held inputs".
    fn release_all(&mut self) -> bool {
        let mut ok = true;
        if self.dragging {
            let at = self.drag_start.unwrap_or_else(|| self.cur_pos());
            if crate::mouse::release_at(at.0, at.1).is_err() {
                ok = false;
            }
            self.dragging = false;
            self.drag_start = None;
        }
        for m in self.held.clone().into_iter().rev() {
            if let Some(k) = mod_key(&m) {
                if self.enigo.key(k, Direction::Release).is_err() {
                    ok = false;
                }
            }
        }
        self.held.clear();
        ok
    }

    pub fn held_modifiers(&self) -> Vec<String> {
        self.held.clone()
    }

    pub fn micros(&self) -> u64 {
        self.t0.elapsed().as_micros() as u64
    }

    fn detect_src(&mut self) -> Result<(u32, u32)> {
        if let Some(s) = self.src {
            return Ok(s);
        }
        let s = crate::video::native_size();
        self.src = Some(s);
        Ok(s)
    }

    fn ui_factor(&mut self) -> f64 {
        if let Some(f) = self.factor {
            return f;
        }
        let f = backing_scale();
        self.factor = Some(f);
        f
    }

    /// Model pixels -> screenshot pixels -> Cocoa points (what the event
    /// system consumes). Skipping the last step used to double every
    /// coordinate on Retina, so clicks and drags landed 2x off target.
    fn scale(&mut self, x: &Value, y: &Value) -> Option<(i32, i32)> {
        let (x, y) = (num(x)?, num(y)?);
        let (w, h) = self.detect_src().ok()?;
        let f = self.ui_factor();
        Some((
            (x * w as f64 / STREAM_W / f).round() as i32,
            (y * h as f64 / STREAM_H / f).round() as i32,
        ))
    }

    fn cur_pos(&mut self) -> (i32, i32) {
        // Prefer our own tracking: enigo's location() mixes NSEvent points
        // with a pixel-based vertical flip on Retina.
        if let Some(p) = self.cursor {
            return p;
        }
        self.enigo.location().unwrap_or((0, 0))
    }

    fn note_cursor(&mut self, p: (i32, i32)) {
        self.cursor = Some(p);
    }

    fn key_down_mods(&mut self) -> Result<()> {
        for m in self.held.clone() {
            if let Some(k) = mod_key(&m) {
                self.enigo.key(k, Direction::Press)?;
            }
        }
        Ok(())
    }

    fn key_up_mods(&mut self) -> Result<()> {
        for m in self.held.clone().into_iter().rev() {
            if let Some(k) = mod_key(&m) {
                self.enigo.key(k, Direction::Release)?;
            }
        }
        Ok(())
    }

    fn paste_text(&mut self, text: &str) -> Result<()> {
        let mut child = Command::new("pbcopy")
            .stdin(Stdio::piped())
            .spawn()?;
        child
            .stdin
            .take()
            .unwrap()
            .write_all(text.as_bytes())?;
        child.wait()?;
        self.enigo.key(Key::Meta, Direction::Press)?;
        self.enigo.key(Key::Unicode('v'), Direction::Click)?;
        self.enigo.key(Key::Meta, Direction::Release)?;
        Ok(())
    }

    fn type_text(&mut self, text: &str) -> Result<()> {
        if text.is_ascii() {
            self.enigo.text(text)?;
        } else {
            // enigo has no key codes for non-ASCII (e.g. Vietnamese):
            // clipboard + paste, same as the Python client.
            self.paste_text(text)?;
        }
        Ok(())
    }

    /// A character pressed with modifiers must be a real key event: `text()`
    /// only injects a unicode string, so cmd+n arrived as typing, not as the
    /// shortcut, and apps never opened a new document.
    fn shortcut_key(&mut self, name: &str) -> Result<()> {
        let c = name.chars().next().map(|c| c.to_ascii_lowercase());
        match c {
            Some(c) if c.is_ascii() => Ok(self.enigo.key(Key::Unicode(c), Direction::Click)?),
            _ => self.type_text(name),
        }
    }

    fn click_button(name: &str) -> Option<Button> {
        match name {
            "left" => Some(Button::Left),
            "right" => Some(Button::Right),
            "middle" => Some(Button::Middle),
            _ => None,
        }
    }

    fn run_command(&mut self, cmd: &Value) -> Outcome {
        let kind = cmd.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "computer.move" => {
                let (x, y) = match (cmd.get("x"), cmd.get("y")) {
                    (Some(x), Some(y)) => match self.scale(x, y) {
                        Some(p) => p,
                        None => return Outcome::Done(false),
                    },
                    _ => return Outcome::Done(false),
                };
                if self.dragging {
                    // Mid-gesture step: an explicit Dragged event, because
                    // the backend cannot see our synthetic button state.
                    let ok = crate::mouse::drag_to(x, y).is_ok();
                    if ok {
                        self.drag_start = Some((x, y));
                        self.note_cursor((x, y));
                    }
                    return Outcome::Done(ok);
                }
                let ok = self.enigo.move_mouse(x, y, Coordinate::Abs).is_ok();
                if ok {
                    self.note_cursor((x, y));
                }
                Outcome::Done(ok)
            }
            "computer.click" => {
                let button = cmd
                    .get("button")
                    .and_then(Value::as_str)
                    .unwrap_or("left")
                    .to_lowercase();
                let count: i64 = cmd
                    .get("count")
                    .or_else(|| cmd.get("clicks"))
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                if !(1..=3).contains(&count) {
                    return Outcome::Done(false);
                }
                let Some(btn) = Self::click_button(&button) else {
                    return Outcome::Done(false);
                };
                if btn != Button::Left && count != 1 {
                    return Outcome::Done(false);
                }
                if cmd.get("x").is_some() || cmd.get("y").is_some() {
                    let (x, y) = match (cmd.get("x"), cmd.get("y")) {
                        (Some(x), Some(y)) => match self.scale(x, y) {
                            Some(p) => p,
                            None => return Outcome::Done(false),
                        },
                        _ => return Outcome::Done(false),
                    };
                    if self.enigo.move_mouse(x, y, Coordinate::Abs).is_err() {
                        return Outcome::Done(false);
                    }
                    self.note_cursor((x, y));
                }
                // Click exactly where we are, never re-read the cursor:
                // the backend's location() is unreliable on Retina.
                let (cx, cy) = self.cur_pos();
                let cg = match btn {
                    Button::Left => core_graphics::event::CGMouseButton::Left,
                    Button::Right => core_graphics::event::CGMouseButton::Right,
                    Button::Middle => core_graphics::event::CGMouseButton::Center,
                    _ => return Outcome::Done(false),
                };
                for _ in 0..count {
                    if crate::mouse::click_at(cx, cy, cg).is_err() {
                        return Outcome::Done(false);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
                Outcome::Done(true)
            }
            "computer.drag" => {
                let button = cmd
                    .get("button")
                    .and_then(Value::as_str)
                    .unwrap_or("left")
                    .to_lowercase();
                if button != "left" {
                    return Outcome::Done(false);
                }
                let start = match cmd.get("from") {
                    Some(f)
                        if f.get("x").is_some() || f.get("y").is_some() =>
                    {
                        match self.scale(&f["x"], &f["y"]) {
                            Some(p) => p,
                            None => return Outcome::Done(false),
                        }
                    }
                    _ => self.cur_pos(),
                };
                let end_src = cmd.get("to").unwrap_or(cmd);
                let (ex, ey) = match (end_src.get("x"), end_src.get("y")) {
                    (Some(x), Some(y)) => (x.clone(), y.clone()),
                    _ => (Value::Null, Value::Null),
                };
                let end = match self.scale(&ex, &ey) {
                    Some(p) => Some(p),
                    // Bare drag: no destination yet. Press and hold the
                    // button at the start point; later moves drag, and a
                    // bare release drops it. Failing here orphans the
                    // whole gesture (the model keeps moving a cursor that
                    // was never pressed).
                    None => None,
                };
                let Some(end) = end else {
                    // Bare drag: hold the button at the start point now;
                    // later moves carry it as Dragged events and a bare
                    // release drops it.
                    if self.enigo.move_mouse(start.0, start.1, Coordinate::Abs).is_err() {
                        return Outcome::Done(false);
                    }
                    if crate::mouse::press_at(start.0, start.1).is_err() {
                        return Outcome::Done(false);
                    }
                    self.drag_start = Some(start);
                    self.note_cursor(start);
                    self.dragging = true;
                    return Outcome::Done(true);
                };
                match crate::mouse::drag_path(start, end) {
                    Ok(()) => {
                        self.dragging = false;
                        self.drag_start = None;
                        self.note_cursor(end);
                        Outcome::Done(true)
                    }
                    Err(_) => {
                        self.dragging = false;
                        Outcome::Done(false)
                    }
                }
            }
            "computer.scroll" => {
                let fnum = |v: Option<&Value>| -> f64 {
                    v.and_then(num).unwrap_or(0.0)
                };
                let dx = fnum(cmd.get("dx").or_else(|| cmd.get("delta_x")));
                let mut dy = fnum(cmd.get("dy").or_else(|| cmd.get("delta_y")));
                if dy == 0.0 {
                    dy = fnum(cmd.get("y"));
                }
                if dx == 0.0 && dy == 0.0 {
                    return Outcome::Done(true);
                }
                let mag = dy.abs();
                let steps = (if mag > 0.0 { (mag / 120.0) as i32 } else { 1 })
                    .clamp(1, 5);
                // Model dy > 0 scrolled down (page-down direction in Python):
                // wheel delta is negative for scrolling down.
                let len = if dy > 0.0 { -steps } else { steps };
                Outcome::Done(
                    self.enigo
                        .scroll(len, enigo::Axis::Vertical)
                        .is_ok(),
                )
            }
            "computer.hold" | "computer.release" => {
                let down = kind == "computer.hold";
                let dir = if down {
                    Direction::Press
                } else {
                    Direction::Release
                };
                let button = cmd
                    .get("button")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_lowercase();
                if !button.is_empty() {
                    if button != "left" {
                        return Outcome::Done(false);
                    }
                    let (x, y) = self.cur_pos();
                    let _ = self.enigo.move_mouse(x, y, Coordinate::Abs);
                    let ok = if down {
                        crate::mouse::press_at(x, y).is_ok()
                    } else {
                        crate::mouse::release_at(x, y).is_ok()
                    };
                    if ok {
                        self.dragging = down;
                        self.drag_start = if down { Some((x, y)) } else { None };
                    }
                    return Outcome::Done(ok);
                }
                let key = cmd
                    .get("key")
                    .or_else(|| cmd.get("character"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_lowercase();
                if key.is_empty() {
                    // Bare release (no key, no button) releases everything
                    // held: an in-progress drag plus all modifiers. A bare
                    // hold with nothing to hold is a no-op.
                    if !down {
                        return Outcome::Done(self.release_all());
                    }
                    return Outcome::Done(true);
                }
                match mod_key(&key) {
                    Some(k) => {
                        if down && !self.held.contains(&key) {
                            self.held.push(key.clone());
                        }
                        if !down {
                            self.held.retain(|m| m != &key);
                        }
                        Outcome::Done(self.enigo.key(k, dir).is_ok())
                    }
                    None => Outcome::Done(false),
                }
            }
            "computer.press" => {
                let name = cmd
                    .get("character")
                    .or_else(|| cmd.get("key"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if name.is_empty() {
                    return Outcome::Done(false);
                }
                // Modifiers must come up even when the keystroke itself
                // fails: a stuck cmd turns every later click into
                // cmd+click and every key into a hotkey (looks like the
                // driver went crazy). So release unconditionally.
                let res = if name.chars().count() == 1 {
                    let down = self.key_down_mods();
                    let typed = match down {
                        Ok(()) if self.held.is_empty() => self.type_text(name),
                        Ok(()) => self.shortcut_key(name),
                        Err(e) => Err(e),
                    };
                    let up = self.key_up_mods();
                    typed.and(up).map(|_| ())
                } else if let Some(k) = named_key(name) {
                    let down = self.key_down_mods();
                    let clicked = match down {
                        Ok(()) => self
                            .enigo
                            .key(k, Direction::Click)
                            .map_err(anyhow::Error::from),
                        Err(e) => Err(e),
                    };
                    let up = self.key_up_mods();
                    clicked.and(up).map(|_| ())
                } else {
                    return Outcome::Done(false);
                };
                Outcome::Done(res.is_ok())
            }
            "computer.hotkey" => {
                let name = cmd
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_lowercase();
                if name == "spotlight" {
                    let res = self
                        .enigo
                        .key(Key::Meta, Direction::Press)
                        .and_then(|_| self.enigo.key(Key::Space, Direction::Click))
                        .and_then(|_| self.enigo.key(Key::Meta, Direction::Release));
                    return Outcome::Done(res.is_ok());
                }
                let keys: Vec<String> = cmd
                    .get("keys")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
                if keys.is_empty() {
                    return Outcome::Done(false);
                }
                let (mods, last) = keys.split_at(keys.len() - 1);
                let last = &last[0];
                for m in mods {
                    match mod_key(&m.to_lowercase()) {
                        Some(k) => {
                            if self.enigo.key(k, Direction::Press).is_err() {
                                return Outcome::Done(false);
                            }
                        }
                        None => return Outcome::Done(false),
                    }
                }
                let res = if last.chars().count() == 1 {
                    if mods.is_empty() { self.type_text(last) } else { self.shortcut_key(last) }
                } else if let Some(k) = named_key(last) {
                    self.enigo.key(k, Direction::Click).map_err(anyhow::Error::from)
                } else {
                    Err(anyhow::anyhow!("unsupported key"))
                };
                for m in mods.iter().rev() {
                    if let Some(k) = mod_key(&m.to_lowercase()) {
                        let _ = self.enigo.key(k, Direction::Release);
                    }
                }
                Outcome::Done(res.is_ok())
            }
            "computer.text" => match cmd.get("text").and_then(Value::as_str) {
                Some(t) => Outcome::Done(self.type_text(t).is_ok()),
                None => Outcome::Done(false),
            },
            "computer.wait" | "computer.sleep" => {
                let ms = cmd
                    .get("duration")
                    .or_else(|| cmd.get("seconds"))
                    .and_then(num)
                    .map(|s| (s * 1000.0) as u64)
                    .or_else(|| {
                        cmd.get("ms")
                            .and_then(num)
                            .map(|ms| ms as u64)
                    })
                    .unwrap_or(if kind == "computer.sleep" { 100 } else { 250 });
                Outcome::SleepMs(ms.clamp(0, 2000))
            }
            "computer.inspect" => Outcome::Done(true),
            "computer.ink" | "computer.label" | "computer.box" | "computer.clear"
            | "computer.fill" | "computer.line" | "computer.rect" => {
                // Overlay-only: no local canvas, log outside.
                Outcome::Done(true)
            }
            "computer.stop" | "computer.hangup" => Outcome::Stop,
            _ => Outcome::Done(false),
        }
    }

    /// Runs ready updates, deduped by command_id for the whole session.
    /// Mirrors ComputerHandler.handle_updates().
    pub async fn handle_updates(&mut self, updates: &[Value]) -> Vec<Value> {
        let mut results = Vec::new();
        for u in updates {
            if u.get("op").and_then(Value::as_str) != Some("ready") {
                continue;
            }
            let Some(cid) = u.get("command_id").and_then(Value::as_str) else {
                continue;
            };
            if !self.seen.insert(cid.to_owned()) {
                continue;
            }
            let cmd = u.get("command").cloned().unwrap_or(Value::Null);
            let kind = cmd.get("type").and_then(Value::as_str).unwrap_or("");
            let ok = match self.run_command(&cmd) {
                Outcome::Done(ok) => ok,
                Outcome::SleepMs(ms) => {
                    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                    true
                }
                Outcome::Stop => {
                    self.stopped = true;
                    true
                }
            };
            if kind == "computer.stop" || kind == "computer.hangup" {
                self.stopped = true;
            }
            results.push(crate::protocol::command_result(
                cid,
                self.micros(),
                ok,
            ));
        }
        results
    }
}
