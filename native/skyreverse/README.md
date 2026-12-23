# skyreverse (Rust)

Skydive realtime computer-use client, always-execute.
Rust port of `skydive_client.py` (execute-only) + `skydive_handle.py`.

## DANGER — same warnings as the Python version

- This calls OpenAI's **internal** `/realtime/sd` API with your ChatGPT
  account. Use a spare account that has Skydive access; the main
  account can be banned with chat, Codex and billing history.
- When the `--i-accept-risk` gate passes, the model drives **your real
  mouse and keyboard** through enigo. Close sensitive windows first.
- macOS needs Accessibility + Screen Recording + Microphone permission
  for the terminal running this binary.

## Build (anh tự build)

```sh
cd skyreverse
cargo build --release
```

Needs a recent stable Rust (edition 2021). First build downloads
crates: webrtc 0.21.4 + rtc 0.21.4, openh264, opus, cpal, enigo,
reqwest (rustls), clap, image, uuid, tokio.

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

- Input goes through enigo directly (no `cliclick` binary needed).
- Scroll uses the real wheel: model `dy > 0` = scroll down = negative
  wheel delta. **Verify live; flip the sign if reversed.**
- Opus audio is mono 48 kHz (legal on the stereo-signaled stream).
- Token stays in RAM only, dropped right after reservation.

## In Cortex

Build with `tools/build-release.sh`, then `bun run prepare:skyreverse` stages the signed binary for
packaging. This talks to an unofficial ChatGPT endpoint with the local Codex login; the service can
change or refuse it at any time, and using it may put the account at risk.
