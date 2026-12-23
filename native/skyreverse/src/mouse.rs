//! Explicit-coordinate mouse gestures via CoreGraphics.
//!
//! enigo's macOS move sniffs the held-button state through NSEvent, which
//! does not reflect our own synthetic press, so moves during a drag go out
//! as plain MouseMoved and nothing drags (clicks still work because down
//! and up land on the same spot). These helpers post the exact event types
//! at exact coordinates instead, in device pixels like the rest of the
//! handler's scaling.

use anyhow::Result;
use core_graphics::event::{CGEvent, CGEventTapLocation, CGEventType, CGMouseButton};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::CGPoint;

fn source() -> Result<CGEventSource> {
    // CombinedSessionState like enigo: HIDSystemState posts move, but the
    // window server only starts a drag from a session-state press.
    CGEventSource::new(CGEventSourceStateID::CombinedSessionState)
        .map_err(|_| anyhow::anyhow!("no event source"))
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

/// Click (down+up) at an exact point. Never reads the cursor back: the
/// backend's own location mixes NSEvent points with a pixel-based flip on
/// Retina, so a click built on it lands far from where we just moved.
pub fn click_at(x: i32, y: i32, button: CGMouseButton) -> Result<()> {
    let (down_kind, up_kind) = match button {
        CGMouseButton::Right => (CGEventType::RightMouseDown, CGEventType::RightMouseUp),
        CGMouseButton::Center => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp),
        _ => (CGEventType::LeftMouseDown, CGEventType::LeftMouseUp),
    };
    let src = source()?;
    let down = CGEvent::new_mouse_event(
        src.clone(),
        down_kind,
        CGPoint::new(x as f64, y as f64),
        button,
    )
    .map_err(|_| anyhow::anyhow!("mouse down failed"))?;
    let up = CGEvent::new_mouse_event(
        src,
        up_kind,
        CGPoint::new(x as f64, y as f64),
        button,
    )
    .map_err(|_| anyhow::anyhow!("mouse up failed"))?;
    down.post(CGEventTapLocation::HID);
    std::thread::sleep(std::time::Duration::from_millis(30));
    up.post(CGEventTapLocation::HID);
    Ok(())
}

pub fn press_at(x: i32, y: i32) -> Result<()> {
    post(CGEventType::LeftMouseDown, x, y)?;
    // Let the window server register the grab before any Dragged event;
    // back-to-back posts get coalesced and the drag never starts.
    std::thread::sleep(std::time::Duration::from_millis(120));
    Ok(())
}

/// Drag from start through points with explicit Dragged events.
pub fn drag_path(start: (i32, i32), end: (i32, i32)) -> Result<()> {
    press_at(start.0, start.1)?;
    for i in 1..=8 {
        let mx = (start.0 * (8 - i) + end.0 * i + 4) / 8;
        let my = (start.1 * (8 - i) + end.1 * i + 4) / 8;
        post(CGEventType::LeftMouseDragged, mx, my)?;
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    std::thread::sleep(std::time::Duration::from_millis(60));
    post(CGEventType::LeftMouseUp, end.0, end.1)
}

pub fn release_at(x: i32, y: i32) -> Result<()> {
    post(CGEventType::LeftMouseUp, x, y)
}

/// One step of an in-progress bare drag: an explicit Dragged event, since
/// the backend cannot see our synthetic button state.
pub fn drag_to(x: i32, y: i32) -> Result<()> {
    post(CGEventType::LeftMouseDragged, x, y)?;
    std::thread::sleep(std::time::Duration::from_millis(25));
    Ok(())
}
