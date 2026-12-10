# Computer Control & Desktop Automation Architecture

> **Wikilinks**: [[INDEX]] | [[action_macros_and_hud]] | [[scheduled_automations]] | [[architecture_and_runtime]]  
> **Tags**: `#automation/computer` `#automation/desktop` `#mcp` `#pyautogui` `#permissions`

## 1. Overview & Purpose
**Computer Control** empowers AI Agents to interact with the host operating system like a human user via tools for mouse movements, clicking, typing, taking screenshots, and performing Screen OCR (Optical Character Recognition).

The system is implemented as a standalone **Computer MCP Server** (`scripts/computer-mcp/`), running on top of a Python `PyAutoGUI` daemon, connected to Electron Main via a loopback HTTP bridge at port `3231` (or dynamic port).

---

## 2. Architecture & Control Flow

```mermaid
flowchart TD
    subgraph AgentInvocation["Agent Tool Invocation"]
        LLMTurn["LLM Agent (Claude, Codex, Antigravity...)"] -->|Call Tool: ComputerMouseClick| MCPBridge["lib/computer-control.ts"]
    end

    subgraph LoopbackLayer["IPC & Loopback Layer"]
        MCPBridge -->|HTTP REST 127.0.0.1:3231| ComputerMain["electron/computer-control-main.js"]
    end

    subgraph PythonExecution["Native Python Execution"]
        ComputerMain -->|Stdio JSON-RPC| PyAutoGUIDaemon["scripts/computer-mcp/pyautogui_daemon.py"]
        PyAutoGUIDaemon -->|Native OS Input API| OSInput["macOS Accessibility / Windows Input Event"]
    end
```

---

## 3. OS Platform Permissions & Safety Policy

### A. macOS Accessibility & Screen Recording Permissions
- On macOS, the application requires 2 critical system permissions:
  1. **Accessibility**: To simulate mouse and keyboard input events.
  2. **Screen Recording**: To capture screen images for Agent vision analysis.
- If permissions are missing, `electron/computer-control-main.js` returns a structured `PERMISSION_DENIED` code and displays a prompt directing users to `System Settings > Privacy & Security`.

### B. Safety Guard Boundaries
- **Emergency Stop Hotkey**: Users can move the mouse rapidly to any of the 4 screen corners (PyAutoGUI Fail-Safe Feature) to immediately abort Agent mouse control.
- **Opt-in per Session**: Computer Control is never enabled globally by default. Users must explicitly toggle **Computer Tools** on per session.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Computer Control Facade | [`lib/computer-control.ts`](file://<repo-root>/lib/computer-control.ts) | `getComputerControl()`, facade for Next.js routes. |
| Actions Definition | [`lib/computer-control-actions.ts`](file://<repo-root>/lib/computer-control-actions.ts) | `COMPUTER_ACTIONS`, defines action inventory (mouse_move, click, type, screenshot). |
| Computer Main Process | [`electron/computer-control-main.js`](file://<repo-root>/electron/computer-control-main.js) | `startComputerControlServer()`, manages service desktop control & IPC. |
| Computer MCP Server | [`scripts/computer-mcp/server.mjs`](file://<repo-root>/scripts/computer-mcp/server.mjs) | Entry point for Computer Control MCP server. |
| PyAutoGUI Daemon | [`scripts/computer-mcp/pyautogui_daemon.py`](file://<repo-root>/scripts/computer-mcp/pyautogui_daemon.py) | Python daemon executing native input commands. |
| Platform Adapter | [`scripts/computer-mcp/platform.mjs`](file://<repo-root>/scripts/computer-mcp/platform.mjs) | Handles platform differences between macOS and Windows. |

---

## 5. Tool Schemas & Action Protocol

- `computer_mouse_move(x, y)`: Moves mouse cursor to coordinates `(x, y)`.
- `computer_click(button, clicks)`: Clicks left/right/middle button `1` or `2` times.
- `computer_type(text, delay)`: Types string with custom inter-key delay.
- `computer_key_combination(keys)`: Presses key combination (e.g. `["command", "c"]`).
- `computer_take_screenshot()`: Captures screen and returns Base64 PNG image.

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Run Computer MCP Server self-test
node scripts/computer-mcp/selftest.mjs

# 3. Syntax check for Computer Main Process
node --check electron/computer-control-main.js
```
