## Desktop pet Electron bridge

The desktop pet is Electron-only and always available in desktop builds. The
main-window preload exposes `window.claudeSessions.pet`:

| Method | Purpose |
|---|---|
| `status()` | Returns `{available, open, settings:{enabled,size,followPointer}}`. |
| `updateSettings(patch)` | Accepts only `enabled`, `size` (`small`, `medium`, `large`), and `followPointer`; creates/destroys/resizes the singleton window and returns status. |
| `resetPosition()` | Drops saved display geometry and moves the live window to the lower-right safe area of the display nearest the pointer. |
| `setActivity({activity, contextId?, outcome?})` | Sets `idle`, `running`, `review`, `waiting`, `success`, or `failed`. `contextId` is used only in process memory to distinguish a completion from a conversation switch; `outcome:'stopped'` suppresses the completion wave. |
| `onChanged(cb)` | Fires when settings or native window availability changes. |

Only the current main workspace top frame may invoke those methods. The pet's
own restricted preload exposes `window.cortexPet.ready()`,
`setIgnoreMouse(ignore)`, `beginDrag()`, `endDrag()`, `openMainWindow()`,
`onState(cb)`, and `onCursor(cb)`. The three press methods accept no caller
coordinates or workspace target: main validates the pet top-frame sender, reads
the global cursor itself, moves only the pet, and classifies a short press versus
a drag. `openMainWindow()` closes an open Chat HUD through its restore sequence,
then restores/focuses a hidden or minimized workspace or serially creates one
when it is absent. Main also refuses to disable click-through unless its
independently polled global cursor is currently inside the pet bounds. State events contain only
`{activity,followPointer,size,runningTasks,spriteVersionNumber:2,spritesheetUrl}`;
each running item is the bounded display shape
`{id,provider,label,state,startedAt}`. The ID is an ephemeral display-only UUID,
the label is a sanitized workspace basename or `Realtime voice`, and `state` is
`starting`, `running`, `steering`, or `stopping`. Cursor events contain
window-local `{x,y,inside}`. Neither preload offers arbitrary IPC.

Right-click/Control-click uses Electron's native `webContents` context-menu
event, owned by `electron/pet-context-menu.js`; it adds no preload method or
IPC channel. **Close Pet** invokes the controller's existing
`updateSettings({enabled:false})`, persists the disabled state, destroys only
the pet, and notifies workspace Settings and the View menu. The native menu
closes when the pet hides, moves, or closes. Capture and coordinate-action
hooks also dismiss it explicitly before proceeding, since a native menu may
extend outside the pet bounds and native hide events alone are insufficient.

`GET /api/session/running` is the read-only process-memory boundary between the
Next turn owner and the Electron overlay. It returns
`{running: RunningTurnDisplayItem[]}` in start order with `Cache-Control:
no-store`. The route and Electron sanitizer omit raw turn/control ids, session
ids, prompts, transcripts, absolute cwd values, approval payloads, and
credentials. Electron polls it only while the pet window is ready, renders at
most four rows plus an overflow count, and retains the last valid snapshot
during a brief Next reload.
The keep-awake controller is a second, independent poller (see “Keep awake
Electron bridge”).

`computer-control-main.js` retains the reserved
`chat_hud_prepare_capture`/`chat_hud_restore_capture` action names for wire
compatibility, but `electron/desktop-overlay-arbitration.js` now applies each
bracket and absolute-coordinate action to both the Chat HUD and desktop pet.

