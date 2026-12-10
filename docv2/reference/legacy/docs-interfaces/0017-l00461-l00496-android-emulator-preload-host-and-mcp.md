### Android Emulator preload, host and MCP

`window.claudeSessions.androidEmulator` is present on macOS and Windows. Its
main-window-bound methods are `status`, `list`, `attach`, `activate`,
`deactivate`, `suspend`, `detach`, `release`, `adopt`, `shutdown`, `tap`, `swipe`, `type`
plus fixed `key` and `button`; events are bounded `frame` PNG, `changed`, redacted `error`,
`agent-activity` and verified `launched`. Device DTOs contain only AVD display
name, state and `emulator-<port>` serial—never SDK/AVD data paths or adb output.
Each frame has an owner, Cortex sequence, optional emulator source sequence,
`encoding: "png"`, MIME type and bounded bytes. Renderer
`framePresented(owner, sequence)` is a sender-bound one-way acknowledgement;
Electron sends one frame at a time and replaces, rather than queues, older
pending frames. Attachment status reports `frameTransport` (`grpc` or `adb`)
and whether exact Unicode clipboard input is available, never the gRPC port or
token.

`deactivate` (including pane unmount), `suspend` (backend handoff), and `detach`
all stop frame delivery and schedule one ten-minute idle release for a
Cortex-launched AVD. `activate` and same-owner reattach cancel that timer and
reuse the process. The timer never claims or stops an externally started AVD.
Graceful Electron quit awaits bounded TERM-then-KILL proof for every
Cortex-owned process; an unproved exit rejects cleanup and retains its receipt.
After a hard exit, startup uses that receipt only when the live command line
still proves the exact marker, AVD, serial/port, and headless launch identity.

The separate Android loopback host uses `ELECTRON_ANDROID_EMULATOR_URL/TOKEN`
and the same exact capability/revoke/action protocol as iOS. Session routes add
`androidEmulator` authority only when that durable owner has an attachment. The
Cortex MCP conditionally exposes status, PNG screenshot, privacy-normalized UI,
tap, swipe, stdin-only type and fixed Home/Back/Recent/Power. A non-Plan
workspace additionally exposes `android_emulator_build_and_run` and
`android_emulator_build_status`; loopback-only
`POST /api/android-emulator/build-approval` converts the live turn decision into
one 60-second token/turn/workspace grant consumed by `build_start`. No tool may
create, wipe, delete or retarget an AVD or run arbitrary adb shell commands.

