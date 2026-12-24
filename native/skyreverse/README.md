# skyreverse (Rust)

Skydive realtime computer-use client, always-execute.
Rust port of `skydive_client.py` (execute-only) + `skydive_handle.py`.

## DANGER — same warnings as the Python version

- This calls OpenAI's **internal** `/realtime/sd` API with your ChatGPT
  account. Use a spare account that has Skydive access; the main
  account can be banned with chat, Codex and billing history.
- When the `--i-accept-risk` gate passes, the model drives **your real
  mouse and keyboard** through native input APIs. Close sensitive windows first.
- macOS needs Accessibility + Screen Recording + Microphone permission
  for the terminal running this binary.

## Build on macOS

```sh
cd native/skyreverse
cargo build --release
```

Needs a recent stable Rust (edition 2021). First build downloads
crates: webrtc 0.21.4 + rtc 0.21.4, openh264, opus, cpal, enigo,
reqwest (rustls), clap, image, uuid, tokio.

## Build on Windows x64

Use Rust stable with the x64 MSVC toolchain, Visual Studio C++ Build Tools,
the Windows SDK and CMake. From the Cortex root, in PowerShell run

```powershell
Set-Location native/skyreverse
$env:CMAKE_POLICY_VERSION_MINIMUM = '3.5' # bundled Opus with CMake 4
cargo build --release --locked --bin skyreverse
.\target\release\skyreverse.exe --help
cargo test --locked
```

Cortex packages the release executable under `resources/skyreverse` during
Windows x64 afterPack. Select Skyreverse explicitly for a saved Codex chat.
The voice relay passes text tasks over a private local named pipe. The native
client looks for `auth.json` under `CODEX_HOME`, then uses the default
`%USERPROFILE%\.codex` when that variable is unset.

GDI captures the primary display only. Keep the target window there and use
a normal interactive desktop. Windows can block input into elevated windows.
Printable text uses synchronous WM_CHAR messages for the focused Unicode
Edit/RichEdit control, checking focus before each UTF-16 unit. Other controls
use keyboard events. Neither path replaces the clipboard. See the
[physical test steps](../../docv2/verification/skyreverse-windows.md).

## Run

```sh
./target/release/skyreverse --screen --prompt "..." --wait 60 --i-accept-risk
./target/release/skyreverse --screen --mic --wait 0 --i-accept-risk
```

- `--screen`: send real screen video (model stays silent without it).
- `--mic` / `--mic NAME`: send microphone audio; failure = silence.
- `--wait N`: hold N seconds; `0` = until server close, stop/hangup, Ctrl+C.
- No read-only mode: every `op=="ready"` command executes immediately
  and reports `computer.command.results`.

## Notes vs the Python client

- Keyboard input uses enigo and platform-specific text handling.
- Scroll uses the real wheel: model `dy > 0` = scroll down = negative
  wheel delta. **Verify live; flip the sign if reversed.**
- Opus audio is mono 48 kHz (legal on the stereo-signaled stream).
- Token stays in RAM only, dropped right after reservation.

## In Cortex

On macOS build with `tools/build-release.sh`, then `bun run prepare:skyreverse` stages the signed binary for
packaging. This talks to an unofficial ChatGPT endpoint with the local Codex login; the service can
change or refuse it at any time, and using it may put the account at risk.
