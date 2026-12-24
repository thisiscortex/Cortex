//! Platform-native pointer gestures.
//!
//! macOS needs explicit CoreGraphics dragged events because synthetic button
//! state is not reflected through NSEvent. Windows uses SendInput directly so
//! coordinates remain physical pixels after per-monitor DPI awareness is on.

use anyhow::Result;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NativeMouseButton {
    Left,
    Right,
    Middle,
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{NativeMouseButton, Result};
    use core_graphics::event::{CGEvent, CGEventTapLocation, CGEventType, CGMouseButton};
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
    use core_graphics::geometry::CGPoint;

    fn source() -> Result<CGEventSource> {
        CGEventSource::new(CGEventSourceStateID::CombinedSessionState)
            .map_err(|_| anyhow::anyhow!("no event source"))
    }

    fn button(button: NativeMouseButton) -> CGMouseButton {
        match button {
            NativeMouseButton::Left => CGMouseButton::Left,
            NativeMouseButton::Right => CGMouseButton::Right,
            NativeMouseButton::Middle => CGMouseButton::Center,
        }
    }

    fn post(kind: CGEventType, x: i32, y: i32) -> Result<()> {
        let src = source()?;
        let ev = CGEvent::new_mouse_event(
            src,
            kind,
            CGPoint::new(x as f64, y as f64),
            CGMouseButton::Left,
        )
        .map_err(|_| anyhow::anyhow!("mouse event failed"))?;
        ev.post(CGEventTapLocation::HID);
        Ok(())
    }

    pub fn click_at(x: i32, y: i32, native: NativeMouseButton) -> Result<()> {
        let button = button(native);
        let (down_kind, up_kind) = match native {
            NativeMouseButton::Right => (CGEventType::RightMouseDown, CGEventType::RightMouseUp),
            NativeMouseButton::Middle => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp),
            NativeMouseButton::Left => (CGEventType::LeftMouseDown, CGEventType::LeftMouseUp),
        };
        let src = source()?;
        let down = CGEvent::new_mouse_event(
            src.clone(),
            down_kind,
            CGPoint::new(x as f64, y as f64),
            button,
        )
        .map_err(|_| anyhow::anyhow!("mouse down failed"))?;
        let up = CGEvent::new_mouse_event(src, up_kind, CGPoint::new(x as f64, y as f64), button)
            .map_err(|_| anyhow::anyhow!("mouse up failed"))?;
        down.post(CGEventTapLocation::HID);
        std::thread::sleep(std::time::Duration::from_millis(30));
        up.post(CGEventTapLocation::HID);
        Ok(())
    }

    pub fn press_at(x: i32, y: i32) -> Result<()> {
        post(CGEventType::LeftMouseDown, x, y)?;
        std::thread::sleep(std::time::Duration::from_millis(120));
        Ok(())
    }

    pub fn drag_path(start: (i32, i32), end: (i32, i32)) -> Result<()> {
        press_at(start.0, start.1)?;
        for i in 1..=8 {
            let x = (start.0 * (8 - i) + end.0 * i + 4) / 8;
            let y = (start.1 * (8 - i) + end.1 * i + 4) / 8;
            post(CGEventType::LeftMouseDragged, x, y)?;
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
        post(CGEventType::LeftMouseUp, end.0, end.1)
    }

    pub fn release_at(x: i32, y: i32) -> Result<()> {
        post(CGEventType::LeftMouseUp, x, y)
    }

    pub fn drag_to(x: i32, y: i32) -> Result<()> {
        post(CGEventType::LeftMouseDragged, x, y)?;
        std::thread::sleep(std::time::Duration::from_millis(25));
        Ok(())
    }
}

#[cfg(windows)]
mod platform {
    use super::{NativeMouseButton, Result};
    use std::mem::size_of;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
        MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;

    fn send(flags: u32) -> Result<()> {
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let sent = unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
        anyhow::ensure!(
            sent == 1,
            "SendInput failed: {}",
            std::io::Error::last_os_error()
        );
        Ok(())
    }

    fn move_to(x: i32, y: i32) -> Result<()> {
        anyhow::ensure!(
            unsafe { SetCursorPos(x, y) } != 0,
            "SetCursorPos failed: {}",
            std::io::Error::last_os_error()
        );
        Ok(())
    }

    fn flags(button: NativeMouseButton) -> (u32, u32) {
        match button {
            NativeMouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            NativeMouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            NativeMouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        }
    }

    pub fn click_at(x: i32, y: i32, button: NativeMouseButton) -> Result<()> {
        move_to(x, y)?;
        let (down, up) = flags(button);
        send(down)?;
        std::thread::sleep(std::time::Duration::from_millis(30));
        send(up)
    }

    pub fn press_at(x: i32, y: i32) -> Result<()> {
        move_to(x, y)?;
        send(MOUSEEVENTF_LEFTDOWN)?;
        std::thread::sleep(std::time::Duration::from_millis(120));
        Ok(())
    }

    pub fn drag_path(start: (i32, i32), end: (i32, i32)) -> Result<()> {
        press_at(start.0, start.1)?;
        let moved = (|| {
            for i in 1..=8 {
                let x = (start.0 * (8 - i) + end.0 * i + 4) / 8;
                let y = (start.1 * (8 - i) + end.1 * i + 4) / 8;
                move_to(x, y)?;
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Ok(())
        })();
        std::thread::sleep(std::time::Duration::from_millis(60));
        let released = send(MOUSEEVENTF_LEFTUP);
        moved.and(released)
    }

    pub fn release_at(x: i32, y: i32) -> Result<()> {
        let moved = move_to(x, y);
        let released = send(MOUSEEVENTF_LEFTUP);
        moved.and(released)
    }

    pub fn drag_to(x: i32, y: i32) -> Result<()> {
        move_to(x, y)?;
        std::thread::sleep(std::time::Duration::from_millis(25));
        Ok(())
    }
}

pub use platform::{click_at, drag_path, drag_to, press_at, release_at};
