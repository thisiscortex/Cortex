# Action Macros & Replay HUD Overlay Architecture

> **Wikilinks**: [[INDEX]] | [[computer_control]] | [[scheduled_automations]]  
> **Tags**: `#automation/macro` `#automation/hud` `#electron/overlay` `#recorder`

## 1. Overview & Purpose
**Action Macros & Replay HUD** allows users or AI Agents to record desktop interactions (mouse moves, clicks, keystrokes), save them into macro automation scripts, and replay them with high precision.

During recording or replay execution, an **Always-on-Top Translucent HUD Overlay Window** mounts in the screen corner, allowing users to track progress, inspect step counts, and pause or emergency-stop macro execution at any time.

---

## 2. Action Recording & HUD Architecture

```mermaid
flowchart TD
    subgraph UserActions["User Desktop Actions"]
        UserInput["Mouse Clicks & Keyboard Keypresses"] --> EventHooks["Electron Preload Native Hooks"]
    end

    subgraph Processing["Macro Processing"]
        EventHooks --> MacroFacade["lib/action-macro.ts"]
        MacroFacade --> ActionStore["internal-browser-action-recordings.json"]
    end

    subgraph HUDOverlay["Always-On-Top HUD Overlay"]
        HUDMain["electron/macro-hud.html"]
        HUDPreload["electron/macro-hud-preload.js"]
        HUDMain -->|Render Counter & Status| HUDDisplay["Floating Translucent HUD Window"]
    end

    MacroFacade -->|IPC Update Progress| HUDPreload
```

---

## 3. Key Technical Details

1. **Macro Data Structure**:
   - Each recording file contains structured action steps:
     ```json
     {
       "id": "rec_987",
       "name": "Auto Login Dashboard",
       "created_at": "2026-08-04T10:00:00Z",
       "actions": [
         {"type": "click", "x": 450, "y": 200, "delay_ms": 120},
         {"type": "type", "text": "user@example.com", "delay_ms": 300},
         {"type": "key", "key": "Enter", "delay_ms": 50}
       ]
     }
     ```
   - Bounded to 80 recordings, each containing at most 200 actions to prevent memory bloat.

2. **HUD Overlay Window**:
   - The HUD window ([`electron/macro-hud.html`](file://<repo-root>/electron/macro-hud.html)) features a translucent glassmorphism design, staying floating above other desktop windows (`alwaysOnTop: true`, `frameless: true`).
   - Provides 2 interactive controls: **Pause Replay** and **Stop Macro**.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Action Macro Facade | [`lib/action-macro.ts`](file://<repo-root>/lib/action-macro.ts) | `recordAction()`, `replayMacro()`, manages recording persistence. |
| Macro Recorder | [`scripts/computer-mcp/recorder.mjs`](file://<repo-root>/scripts/computer-mcp/recorder.mjs) | Script recording native mouse/keyboard events. |
| HUD HTML Window | [`electron/macro-hud.html`](file://<repo-root>/electron/macro-hud.html) | HTML/CSS UI for the HUD overlay. |
| HUD Preload IPC | [`electron/macro-hud-preload.js`](file://<repo-root>/electron/macro-hud-preload.js) | Context isolation bridge for HUD window. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Test Macro Recorder script
node scripts/computer-mcp/selftest.mjs

# 3. Test HUD window rendering in Electron Dev
bun run electron:dev
```
