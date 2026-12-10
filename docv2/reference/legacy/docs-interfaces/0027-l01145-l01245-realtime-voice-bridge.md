## Realtime voice bridge

`window.claudeSessions.voice.getConnection()` is an Electron-only preload call
that returns a per-launch loopback WebSocket URL/token and the current local STT
status. Status includes `state`, selected `engine` (`mlx` or `whisper`),
`model`, and `warm`; a non-ready status may also contain `error`, stable `code`,
and an automatic **Install speech model** action for the recognized
`mlx_not_installed`, `whisper_not_installed`, `model_missing`, or
`install_failed` setup states. A safe `installCommand` is optional: package
setup deliberately omits one until the managed environment exists, while
`model_missing` may provide a copyable model-download command.
`mlx_unsupported` is diagnostic-only.
`python_missing` carries only a copyable Python setup link: it is deliberately
not passed to the speech-model installer. The renderer may display/copy a recovery
value but must not run it; `launch_failed`, `daemon_exited`, and unknown startup
failures remain diagnostic-only. A `startup_error` sent over the daemon's
private NDJSON stdio is authoritative and must survive the child process's
following nonzero exit.

`window.claudeSessions.voice.install()` has no arguments and is accepted only
from the trusted Cortex renderer. It is invoked solely by the user's **Install
speech model** click. Electron runs the bundled `stt_daemon.py --install`
helper from a Cortex-managed virtual environment under Electron `userData`,
which can install the selected missing Python package and download its fixed
supported model without changing the base Homebrew/system interpreter; it
never interprets the renderer's displayed `installCommand`. The renderer cannot
pass an engine or model. Without an explicit `CORTEX_STT_ENGINE` override,
an MLX install failure triggers a fixed OpenAI Whisper `small` attempt. Electron
launches the installed backend cache-only and writes the owner-only
`release-provisioned` profile only after `ready`. The IPC result is the
refreshed status (`ready` on success, otherwise a recoverable `install_failed`
status retaining the safe manual command).

While that explicit install is running, the trusted renderer can subscribe with
`window.claudeSessions.voice.onInstallProgress(callback)`. Electron forwards
only allowlisted milestones — managed-runtime preparation, package setup or
repair, model download, fallback, verification, and completion — never pip
output, model URLs, or arbitrary helper stderr. The composer uses those stages
for its accessible local speech-model progress bar.

The macOS release/update interface has a separate trusted path:
`install.sh` -> packaged `scripts/provision-realtime-stt.sh` -> packaged
`stt_daemon.py --install`. Apple Silicon on macOS 13.5 or newer first uses
fixed `engine=mlx` with `mlx-community/whisper-small-mlx`; there is no alternate
MLX model/profile input. Intel and older macOS
use fixed `engine=whisper`/`small`. The helper retries installation up to three
times, changes from MLX to Whisper when MLX setup fails, then invokes normal
daemon startup with stdin closed and requires a matching structured `ready`
event before persisting the profile. Both-backend failure is a non-fatal
installer warning because text operation does not depend on STT. This path has
no renderer input.

`POST /api/update` accepts its historical empty body for a normal self-update
or the single object `{ "action": "repair-local-voice" }` after an explicit
Live voice recovery click. Both paths invoke the same fixed installer attached
to the public distribution repository's latest compatible release. Windows
selects a stable release with its complete archive/support/installer asset
set and pins the installer and artifact tag. Failure to resolve that set makes
POST return 500 before launching an installer. Normal update sets
`CORTEX_INSTALL_LOCAL_VOICE=0`, so it does not provision a speech model, Pocket,
or FFmpeg. The explicit repair sets the flag to `1` and retains the verified
legacy setup on platforms without a prebuilt voice runtime; the renderer cannot
provide a release URL, shell command, package, or model.

The route waits for the launcher to spawn before acknowledging start. An OS
spawn failure returns `500` and persists a safe failure code. A launcher exit
without the installer's completion marker immediately changes the polled status
to `error`, including an otherwise successful exit code of zero. Failure writes
are scoped to that attempt's unique marker and cannot replace a newer retry.
The Windows worker is created by hidden `Start-Process` and survives app exit;
its bootstrap does not use Node's Windows detached-process flag.

On Windows, GET status reconciles an older failed/stale in-app attempt with a
later standalone completion record matching the bundled installed version and
returns `success`. For legacy installers without a record, an error log older
than the bundled build timestamp returns `idle`; no operation success is
invented. The log is retained. Active/newer attempts and voice-repair failures
remain actionable. The same rules apply to the status used before POST starts
an operation. No latest-release lookup alone can erase an installation error.

The automatic checker defaults on for missing settings and preserves a saved
`autoUpdateEnabled: false`. A successful About preference PATCH emits a
same-origin `cortex-auto-update-preference-changed` event/BroadcastChannel
notification. The workspace rereads `GET /api/settings` and starts/stops its
one-minute checks and offer banner immediately; focus/visibility also reconcile
the preference. Turning checks off makes no further release lookup; turning
them on checks at once. No notification or automatic check starts an installer.

For the local-voice action the renderer immediately polls the existing `GET
/api/update` status and renders its persisted phases as an inline Live voice
progress bar until Cortex restarts; it does not show a confirmation dialog.
When the first Live voice preflight finds unavailable STT, the renderer probes
the Pocket capability in parallel and retains that result. If Pocket is also
unavailable, the one recovery status exposes both the no-argument Electron
**Install speech model** action and the fixed-installer **Install local Jarvis
voice** action; a successful STT install does not hide the latter.
The installer verifies/installs the managed Pocket Python runtime when it is
missing, downloads and checksum-verifies the Pocket model asset from its fixed
dedicated GitHub Release, then replaces/relaunches Cortex. Invalid bodies and actions
return `400`.

