//! Port of skydive_handle.py: executes model computer.* commands on macOS.
//! Native input via enigo (no cliclick subprocess), same command coverage:
//! move/click/drag, hold/release, press, hotkey (incl. spotlight), text
//! (clipboard fallback for non-ASCII), wait/sleep, inspect + drawing
//! no-ops, stop/hangup. Unknown kinds fail closed. Scroll uses the real
//! wheel: model dy > 0 (page-down direction) maps to a negative wheel
//! delta; VERIFY live, flip the sign if it scrolls the wrong way.

use std::collections::HashSet;
#[cfg(target_os = "macos")]
use std::io::Write;
#[cfg(target_os = "macos")]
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
        #[cfg(target_os = "macos")]
        "cmd" | "command" | "meta" => Some(Key::Meta),
        #[cfg(windows)]
        "cmd" | "command" | "meta" => Some(Key::Control),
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

#[cfg(windows)]
fn windows_focus() -> Option<(usize, usize)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetForegroundWindow, GetGUIThreadInfo, GA_ROOT, GUITHREADINFO,
    };
    let mut gui = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    // A zero thread ID queries the foreground thread's input state.
    if unsafe { GetGUIThreadInfo(0, &mut gui) } == 0 || gui.hwndFocus.is_null() {
        return None;
    }
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_null() || unsafe { GetAncestor(gui.hwndFocus, GA_ROOT) } != foreground {
        return None;
    }
    Some((foreground as usize, gui.hwndFocus as usize))
}

#[cfg(windows)]
fn windows_unicode_edit() -> Option<(usize, usize)> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongPtrW, IsWindowUnicode, ES_PASSWORD, GWL_STYLE,
    };
    let target = windows_focus()?;
    let focus = target.1 as HWND;
    let mut class = [0u16; 64];
    let len = unsafe { GetClassNameW(focus, class.as_mut_ptr(), class.len() as i32) };
    if len <= 0 || unsafe { IsWindowUnicode(focus) } == 0 {
        return None;
    }
    let class = String::from_utf16_lossy(&class[..len as usize]).to_ascii_lowercase();
    if (class != "edit" && !class.starts_with("richedit"))
        || (unsafe { GetWindowLongPtrW(focus, GWL_STYLE) } & ES_PASSWORD as isize) != 0
    {
        return None;
    }
    Some(target)
}

#[cfg(windows)]
fn windows_send_edit_char(target: (usize, usize), ch: char) -> Result<()> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, SMTO_ABORTIFHUNG, SMTO_ERRORONEXIT, WM_CHAR,
    };
    for unit in ch.encode_utf16(&mut [0; 2]) {
        anyhow::ensure!(windows_focus() == Some(target), "focus changed while typing text");
        let sent = unsafe {
            SendMessageTimeoutW(
                target.1 as HWND,
                WM_CHAR,
                usize::from(*unit),
                1,
                SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT,
                200,
                std::ptr::null_mut(),
            )
        };
        anyhow::ensure!(sent != 0, "Windows edit control did not accept text");
    }
    Ok(())
}

#[cfg(windows)]
fn windows_hotkey(keys: &[String]) -> Result<()> {
    use std::mem::size_of;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1, VK_F10, VK_F11,
        VK_F12, VK_F2, VK_F3, VK_F4, VK_F5, VK_F6, VK_F7, VK_F8, VK_F9, VK_HOME, VK_LEFT,
        VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
    };
    anyhow::ensure!(!keys.is_empty(), "hotkey needs at least one key");
    let modifier = |name: &str| -> Option<u16> {
        match name {
            "cmd" | "command" | "meta" | "ctrl" | "control" => Some(VK_CONTROL),
            "shift" => Some(VK_SHIFT),
            "option" | "alt" => Some(VK_MENU),
            _ => None,
        }
    };
    let key = |name: &str| -> Option<u16> {
        let lower = name.to_ascii_lowercase();
        if lower.len() == 1 {
            let c = lower.as_bytes()[0];
            if c.is_ascii_alphanumeric() {
                return Some(c.to_ascii_uppercase() as u16);
            }
        }
        Some(match lower.as_str() {
            "escape" | "esc" => VK_ESCAPE,
            "backspace" => VK_BACK,
            "delete" => VK_DELETE,
            "tab" => VK_TAB,
            "enter" | "return" => VK_RETURN,
            "space" => VK_SPACE,
            "home" => VK_HOME,
            "end" => VK_END,
            "pageup" => VK_PRIOR,
            "pagedown" => VK_NEXT,
            "up" => VK_UP,
            "down" => VK_DOWN,
            "left" => VK_LEFT,
            "right" => VK_RIGHT,
            "f1" => VK_F1,
            "f2" => VK_F2,
            "f3" => VK_F3,
            "f4" => VK_F4,
            "f5" => VK_F5,
            "f6" => VK_F6,
            "f7" => VK_F7,
            "f8" => VK_F8,
            "f9" => VK_F9,
            "f10" => VK_F10,
            "f11" => VK_F11,
            "f12" => VK_F12,
            _ => return None,
        })
    };
    let event = |vk: u16, flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let (mods, last) = keys.split_at(keys.len() - 1);
    let mut modifiers = Vec::with_capacity(mods.len());
    let mut input = Vec::with_capacity(mods.len() * 2 + 2);
    for name in mods {
        let vk = modifier(&name.to_ascii_lowercase())
            .ok_or_else(|| anyhow::anyhow!("unsupported hotkey modifier"))?;
        modifiers.push(vk);
        input.push(event(vk, 0));
    }
    let last = key(&last[0]).ok_or_else(|| anyhow::anyhow!("unsupported hotkey key"))?;
    input.push(event(last, 0));
    input.push(event(last, KEYEVENTF_KEYUP));
    for &vk in modifiers.iter().rev() {
        input.push(event(vk, KEYEVENTF_KEYUP));
    }
    let sent = unsafe { SendInput(input.len() as u32, input.as_ptr(), size_of::<INPUT>() as i32) };
    anyhow::ensure!(sent as usize == input.len(), "SendInput hotkey sent {sent}/{} events", input.len());
    std::thread::sleep(std::time::Duration::from_millis(50));
    Ok(())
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
#[cfg(target_os = "macos")]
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

#[cfg(windows)]
fn backing_scale() -> f64 {
    // The process opts into per-monitor-v2 DPI awareness before this handler
    // is created. GDI capture and input coordinates are therefore both
    // physical pixels and no Retina-style point conversion is required.
    1.0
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
    pub(crate) fn release_all(&mut self) -> bool {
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

    #[cfg(target_os = "macos")]
    fn paste_text(&mut self, text: &str) -> Result<()> {
        let mut child = Command::new("pbcopy").stdin(Stdio::piped()).spawn()?;
        child.stdin.take().unwrap().write_all(text.as_bytes())?;
        child.wait()?;
        self.enigo.key(Key::Meta, Direction::Press)?;
        self.enigo.key(Key::Unicode('v'), Direction::Click)?;
        self.enigo.key(Key::Meta, Direction::Release)?;
        Ok(())
    }

    async fn type_text(&mut self, text: &str) -> Result<()> {
        #[cfg(windows)]
        {
            // Notepad may lose or duplicate a VK_PACKET character even when
            // SendInput succeeds. Deliver printable UTF-16 synchronously to
            // a focused Win32 Edit/RichEdit. Keep keyboard events for custom
            // editors and control characters. Never replay a partial edit.
            let edit = if text.chars().any(char::is_control) {
                None
            } else {
                windows_unicode_edit()
            };
            for ch in text.chars() {
                if let Some(target) = edit {
                    windows_send_edit_char(target, ch)?;
                } else {
                    self.enigo.text(&ch.to_string())?;
                }
                // Let the session cancel between characters of long text.
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        if text.is_ascii() {
            self.enigo.text(text)?;
        } else {
            // Preserve the existing macOS clipboard fallback.
            self.paste_text(text)?;
        }
        #[cfg(target_os = "macos")]
        Ok(())
    }

    /// A character pressed with modifiers must be a real key event: `text()`
    /// only injects a unicode string, so cmd+n arrived as typing, not as the
    /// shortcut, and apps never opened a new document.
    async fn shortcut_key(&mut self, name: &str) -> Result<()> {
        let c = name.chars().next().map(|c| c.to_ascii_lowercase());
        match c {
            Some(c) if c.is_ascii() => Ok(self.enigo.key(Key::Unicode(c), Direction::Click)?),
            _ => self.type_text(name).await,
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

    async fn run_command(&mut self, cmd: &Value) -> Outcome {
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
                let native = match btn {
                    Button::Left => crate::mouse::NativeMouseButton::Left,
                    Button::Right => crate::mouse::NativeMouseButton::Right,
                    Button::Middle => crate::mouse::NativeMouseButton::Middle,
                    _ => return Outcome::Done(false),
                };
                for _ in 0..count {
                    if crate::mouse::click_at(cx, cy, native).is_err() {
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
                    Some(f) if f.get("x").is_some() || f.get("y").is_some() => {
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
                    if self
                        .enigo
                        .move_mouse(start.0, start.1, Coordinate::Abs)
                        .is_err()
                    {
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
                let fnum = |v: Option<&Value>| -> f64 { v.and_then(num).unwrap_or(0.0) };
                let dx = fnum(cmd.get("dx").or_else(|| cmd.get("delta_x")));
                let mut dy = fnum(cmd.get("dy").or_else(|| cmd.get("delta_y")));
                if dy == 0.0 {
                    dy = fnum(cmd.get("y"));
                }
                if dx == 0.0 && dy == 0.0 {
                    return Outcome::Done(true);
                }
                let mag = dy.abs();
                let steps = (if mag > 0.0 { (mag / 120.0) as i32 } else { 1 }).clamp(1, 5);
                // Model dy > 0 scrolled down (page-down direction in Python):
                // wheel delta is negative for scrolling down.
                let len = if dy > 0.0 { -steps } else { steps };
                Outcome::Done(self.enigo.scroll(len, enigo::Axis::Vertical).is_ok())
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
                        Ok(()) if self.held.is_empty() => self.type_text(name).await,
                        Ok(()) => self.shortcut_key(name).await,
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
                    #[cfg(target_os = "macos")]
                    let res = self
                        .enigo
                        .key(Key::Meta, Direction::Press)
                        .and_then(|_| self.enigo.key(Key::Space, Direction::Click))
                        .and_then(|_| self.enigo.key(Key::Meta, Direction::Release));
                    #[cfg(windows)]
                    let res = windows_hotkey(&["ctrl".to_string(), "escape".to_string()]);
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
                #[cfg(windows)]
                return Outcome::Done(windows_hotkey(&keys).is_ok());
                #[cfg(target_os = "macos")]
                {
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
                    if mods.is_empty() {
                        self.type_text(last).await
                    } else {
                        self.shortcut_key(last).await
                    }
                } else if let Some(k) = named_key(last) {
                    self.enigo
                        .key(k, Direction::Click)
                        .map_err(anyhow::Error::from)
                } else {
                    Err(anyhow::anyhow!("unsupported key"))
                };
                for m in mods.iter().rev() {
                    if let Some(k) = mod_key(&m.to_lowercase()) {
                        let _ = self.enigo.key(k, Direction::Release);
                    }
                }
                // SendInput is asynchronous with respect to the target app's
                // message queue. Let modifier key-up settle before a following
                // command (often computer.text) is injected in the same batch.
                std::thread::sleep(std::time::Duration::from_millis(50));
                Outcome::Done(res.is_ok())
                }
            }
            "computer.text" => match cmd.get("text").and_then(Value::as_str) {
                Some(t) => Outcome::Done(self.type_text(t).await.is_ok()),
                None => Outcome::Done(false),
            },
            "computer.wait" | "computer.sleep" => {
                let ms = cmd
                    .get("duration")
                    .or_else(|| cmd.get("seconds"))
                    .and_then(num)
                    .map(|s| (s * 1000.0) as u64)
                    .or_else(|| cmd.get("ms").and_then(num).map(|ms| ms as u64))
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
            let ok = match self.run_command(&cmd).await {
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
            results.push(crate::protocol::command_result(cid, self.micros(), ok));
            if self.stopped {
                break;
            }
            // Give Stop priority before the next command in the same batch.
            tokio::task::yield_now().await;
        }
        results
    }
}

impl Drop for ComputerHandler {
    fn drop(&mut self) {
        if self.dragging || !self.held.is_empty() {
            let _ = self.release_all();
        }
    }
}

#[cfg(all(test, windows))]
mod windows_physical_tests {
    use super::ComputerHandler;
    use serde_json::json;

    fn disposable_notepad_title() -> String {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
        };

        let window = unsafe { GetForegroundWindow() };
        assert!(!window.is_null(), "no foreground window");
        let mut title = [0u16; 512];
        let title_len = unsafe { GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32) };
        let title = String::from_utf16_lossy(&title[..title_len.max(0) as usize]);
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(window, &mut pid); }
        assert_ne!(pid, 0, "foreground window has no process");
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        assert!(!process.is_null(), "cannot inspect foreground process");
        let mut image = [0u16; 1024];
        let mut image_len = image.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(process, 0, image.as_mut_ptr(), &mut image_len) };
        unsafe { CloseHandle(process); }
        assert_ne!(ok, 0, "cannot read foreground process image");
        let image = String::from_utf16_lossy(&image[..image_len as usize]).to_ascii_lowercase();
        assert!(image.ends_with("\\notepad.exe"),
            "refusing physical input: foreground process is {image:?}");
        title
    }

    /// Manual physical-platform gate. Focus a blank, disposable, maximized
    /// Notepad window before running this ignored test. It clicks the editor,
    /// exercises Ctrl+A, then types one Unicode marker without Enter or Save.
    #[tokio::test]
    #[ignore = "requires a focused disposable Notepad window"]
    async fn notepad_mouse_ctrl_and_unicode_text() {
        let title = disposable_notepad_title();
        assert!(title.starts_with("Untitled") && title.contains("Notepad"),
            "refusing input outside a blank Notepad");
        let mut handler = ComputerHandler::new().expect("initialize Windows input");
        let updates = vec![
            json!({"op":"ready","command_id":"click","command":{"type":"computer.click","x":528,"y":266,"button":"left"}}),
            json!({"op":"ready","command_id":"select","command":{"type":"computer.hotkey","keys":["ctrl","a"]}}),
            json!({"op":"ready","command_id":"text","command":{"type":"computer.text","text":"Cortex QA 731 – Xin chào"}}),
        ];
        let results = handler.handle_updates(&updates).await;
        assert_eq!(results.len(), updates.len());
        assert!(results.iter().all(|result| result["status"] == "succeeded"));
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};
        assert_eq!(unsafe { GetAsyncKeyState(VK_CONTROL as i32) } & i16::MIN, 0,
            "Ctrl remained physically held after the hotkey");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        loop {
            let title = disposable_notepad_title();
            if title.contains("Cortex QA 731 – Xin chào") {
                break;
            }
            assert!(std::time::Instant::now() < deadline,
                "Windows Unicode input did not reach Notepad exactly");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}
