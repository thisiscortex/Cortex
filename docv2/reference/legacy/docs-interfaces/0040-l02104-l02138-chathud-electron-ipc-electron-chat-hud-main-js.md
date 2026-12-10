### `chatHud` Electron IPC (`electron/chat-hud-main.js`)

Main-window preload (`electron/preload.js`, `window.claudeSessions.chatHud`):

| Method | Purpose |
|---|---|
| `status()` | `{available, open, target}` |
| `open(identity)` | Opens/focuses/retargets the singleton HUD window. Accepts a durable session identity or a provider-only draft identity. Main-window sender only. |
| `close()` | Closes the HUD and restores the main window if the HUD hid it. |
| `onChanged(cb)` | Fires on open/close/retarget. |

HUD-window preload (`electron/chat-hud-preload.js`, `window.chatHud`), usable
only from the HUD's own top frame:

| Method | Purpose |
|---|---|
| `ready(identity)` | Reports the durable-session or provider-only draft bootstrap identity; shows the window and cancels the ready-timeout failsafe. |
| `setIgnoreMouse(ignore)` | Click-through toggle (`setIgnoreMouseEvents(ignore, {forward:true})`). |
| `moveBy(delta)` | Bounded drag delta. |
| `close()` | Same as the main bridge's `close()`. |
| `retarget(identity)` | HUD-sender-only switch to another validated local session; also adopts the durable identity returned by a draft's first turn. Same-provider targets use `onGoto`, cross-provider targets reload the validated HUD URL. |
| `onGoto(cb)` | Same-provider retarget without a reload. |
| `onCursor(cb)` | Linux-only converted cursor feed (`electron/chat-hud-cursor.js`), since Electron has no ignore-mouse-but-forward-move primitive on that platform. |

Identity is either `{provider, slug, sessionId}` for an existing session or
`{provider, draft: true}` for a new unsaved session, using one of the seven
canonical `EngineKind` values. The draft's first POST goes to
`/api/session/new`; its terminal `done` event supplies the durable identity and
the HUD retargets itself in place. `electron/chat-hud-url.js` is the single
source of truth for encoding/validating the identity into the HUD's
`?cortexWindow=chat-hud&…` URL. No
cwd, prompt, approval body, browser context, or token ever enters that URL,
the geometry file (`userData/chat-hud-state.json`, `{x,y,width,height}` only),
or Electron logs.

