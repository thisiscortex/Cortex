### iOS Simulator preload IPC

`window.claudeSessions.iosSimulator` is present only in Electron. Every method
is accepted only from the current main-window `webContents`. `status(owner)`,
`list()`, `attach(owner, udid)`, `activate(owner)`, `deactivate(owner)`,
`suspend(owner)`, `detach(owner)`, `release(owner)`, `adopt(from,to)` and `shutdown(owner)` expose bounded device display facts and
session ownership; they never return CoreSimulator data/log paths or helper
paths. `tap`, `swipe`, `type`, fixed `key` and `button` require an attached device and the
optional AXe helper. Coordinates are finite and inside AXe's reported point
frame, buttons use a fixed allowlist, and text is ASCII-only, capped at 4,000
characters and sent to AXe through stdin.

`suspend` is the backend-tab handoff: it preserves the attachment/device while
stopping frame/build work, rotating generation and revoking agent authority.
`list()` never throws on a failed `simctl` inventory: it returns
`setup: {state, detail}` where `state` is `no-xcode`, `select-xcode`, `license`,
`first-launch`, `no-runtime` or `error` (derived from `xcode-select -p`, an
Xcode.app lookup and `simctl` stderr), and `detail` is a home-redacted string of
at most 300 characters. The pane turns it into a setup checklist; `openXcode()`
opens only the fixed Xcode App Store URL. Cortex never runs the `sudo` steps. The
pane re-runs `list()` when the window regains focus while the guide is shown, so a
finished step clears it; a successful list removes the guide and the error. A
failed `attach` boot throws `Could not start this simulator: <redacted reason>`.
`activate` resumes a suspended attachment. `release` is the
session/project-deletion cleanup: it frees the attachment and
shuts down only a Cortex-booted device. Main emits `ios-simulator:frame` as
`{owner, sequence, mimeType:"image/jpeg", bytes}` with an 8 MiB ceiling, plus
owner-bound `changed`, `agent-activity`, verified `launched` and redacted `error`
events. Status may include one bounded in-memory build job. The preload converts frame bytes to `Uint8Array` before they cross the
context-isolated bridge. No raw process output, accessibility tree or device
filesystem path crosses into the renderer.

