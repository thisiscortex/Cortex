#!/usr/bin/env python3
"""
PyAutoGUI backend for the computer-control MCP server.

Long-lived helper: importing pyautogui on macOS is slow (it pulls in Quartz),
so the Node server starts this once and reuses it instead of spawning Python per
call. Protocol is newline-delimited JSON over stdin/stdout — one request object
per line in, one response object per line out:

  in : {"id": 1, "action": "click", "button": "left", "x": 10, "y": 20}
  out: {"id": 1, "ok": true, "result": {...}}
  out: {"id": 1, "ok": false, "error": "message"}

Coordinate / scroll / key semantics are kept identical to the nut.js backend so
the two are interchangeable from the agent's point of view.
"""
import base64
import atexit
import io
import json
import sys
import time

import pyautogui

# The agent drives the mouse to screen edges on purpose (corners, menu bar), so
# the fail-safe that aborts on a top-left corner would cause spurious failures.
pyautogui.FAILSAFE = False
# Keep input snappy; the server already paces itself.
pyautogui.PAUSE = 0.0

BUTTONS = {"left": "left", "right": "right", "middle": "middle"}
HELD_BUTTONS = set()
HELD_KEYS = set()

# Map the server's key tokens onto pyautogui's names where they differ.
KEY_ALIASES = {
    "control": "ctrl", "option": "alt",
    "return": "enter", "escape": "esc", "pageup": "pageup", "pagedown": "pagedown",
}
if sys.platform == "darwin":
    KEY_ALIASES.update({
        "cmd": "command", "command": "command", "meta": "command",
        "win": "command", "windows": "command", "super": "command",
    })
else:
    KEY_ALIASES.update({
        "cmd": "win", "command": "win", "meta": "win",
        "win": "win", "windows": "win", "super": "win",
    })


def norm_key(token):
    t = str(token).strip().lower()
    return KEY_ALIASES.get(t, t)


def release_all():
    for button in list(HELD_BUTTONS):
        try:
            pyautogui.mouseUp(button=button)
        except Exception:
            pass
        HELD_BUTTONS.discard(button)
    for key in list(HELD_KEYS):
        try:
            pyautogui.keyUp(key)
        except Exception:
            pass
        HELD_KEYS.discard(key)


atexit.register(release_all)


def handle(req):
    action = req.get("action")

    if action == "get_screen_size":
        w, h = pyautogui.size()
        return {"width": int(w), "height": int(h)}

    if action == "get_cursor_position":
        x, y = pyautogui.position()
        return {"x": int(x), "y": int(y)}

    if action == "screenshot":
        region = req.get("region")
        kwargs = {}
        if isinstance(region, dict):
            kwargs["region"] = (
                int(region["x"]),
                int(region["y"]),
                int(region["width"]),
                int(region["height"]),
            )
        img = pyautogui.screenshot(**kwargs)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return {"data": base64.b64encode(buf.getvalue()).decode("ascii")}

    if action == "move_mouse":
        pyautogui.moveTo(req["x"], req["y"])
        return {}

    if action == "click":
        kwargs = {"button": BUTTONS.get(req.get("button", "left"), "left")}
        if isinstance(req.get("x"), (int, float)) and isinstance(req.get("y"), (int, float)):
            kwargs["x"], kwargs["y"] = req["x"], req["y"]
        kwargs["clicks"] = max(1, min(5, int(req.get("count") or 1)))
        kwargs["interval"] = 0.07
        pyautogui.click(**kwargs)
        return {}

    if action == "double_click":
        kwargs = {}
        if isinstance(req.get("x"), (int, float)) and isinstance(req.get("y"), (int, float)):
            kwargs["x"], kwargs["y"] = req["x"], req["y"]
        pyautogui.doubleClick(**kwargs)
        return {}

    if action == "drag":
        if isinstance(req.get("fromX"), (int, float)) and isinstance(req.get("fromY"), (int, float)):
            pyautogui.moveTo(req["fromX"], req["fromY"])
        pyautogui.mouseDown(button="left")
        try:
            time.sleep(0.12)
            pyautogui.moveTo(req["x"], req["y"], duration=max(0, float(req.get("durationMs") or 500) / 1000.0))
            time.sleep(0.15)
        finally:
            pyautogui.mouseUp(button="left")
        return {}

    if action == "scroll":
        if isinstance(req.get("x"), (int, float)) and isinstance(req.get("y"), (int, float)):
            pyautogui.moveTo(req["x"], req["y"])
        amount = int(req["amount"])
        if req.get("axis") == "horizontal":
            pyautogui.hscroll(amount)
        else:
            # Server semantics: positive = down. pyautogui: positive = up.
            pyautogui.scroll(-amount)
        return {}

    if action == "type_text":
        interval = max(0, float(req.get("perCharDelayMs") or 0) / 1000.0)
        pyautogui.write(req["text"], interval=interval)
        return {}

    if action == "press_key":
        tokens = [norm_key(t) for t in str(req["key"]).split("+") if t.strip()]
        if not tokens:
            raise ValueError("Empty key spec")
        if len(tokens) == 1:
            key = tokens[0]
            if key in {"win", "command", "ctrl", "alt", "shift", "super"}:
                pyautogui.keyDown(key)
                time.sleep(0.09)
                pyautogui.keyUp(key)
            else:
                pyautogui.press(key)
        else:
            pyautogui.hotkey(*tokens)
        return {}

    if action == "mouse_down":
        kwargs = {"button": BUTTONS.get(req.get("button", "left"), "left")}
        if isinstance(req.get("x"), (int, float)) and isinstance(req.get("y"), (int, float)):
            kwargs["x"], kwargs["y"] = req["x"], req["y"]
        pyautogui.mouseDown(**kwargs)
        HELD_BUTTONS.add(kwargs["button"])
        return {}

    if action == "mouse_up":
        kwargs = {"button": BUTTONS.get(req.get("button", "left"), "left")}
        if isinstance(req.get("x"), (int, float)) and isinstance(req.get("y"), (int, float)):
            kwargs["x"], kwargs["y"] = req["x"], req["y"]
        pyautogui.mouseUp(**kwargs)
        HELD_BUTTONS.discard(kwargs["button"])
        return {}

    if action == "hold_key":
        key = norm_key(req["key"])
        if req.get("action") == "down":
            pyautogui.keyDown(key)
            HELD_KEYS.add(key)
        elif req.get("action") == "up":
            pyautogui.keyUp(key)
            HELD_KEYS.discard(key)
        else:
            raise ValueError("hold_key action must be 'down' or 'up'")
        return {}

    if action == "release_all":
        release_all()
        return {}

    raise ValueError(f"Unknown action: {action}")


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as e:
            sys.stdout.write(json.dumps({"id": None, "ok": False, "error": f"bad json: {e}"}) + "\n")
            sys.stdout.flush()
            continue
        rid = req.get("id")
        try:
            result = handle(req)
            sys.stdout.write(json.dumps({"id": rid, "ok": True, "result": result}) + "\n")
        except Exception as e:  # noqa: BLE001 — report every failure back to the caller
            sys.stdout.write(json.dumps({"id": rid, "ok": False, "error": str(e)}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
