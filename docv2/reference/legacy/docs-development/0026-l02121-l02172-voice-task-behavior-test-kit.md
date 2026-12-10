### Voice task behavior test kit

The local fixture is `scripts/voice-tests/manual.html`. Serve it with Node:

```bash
node scripts/voice-tests/serve.mjs --port 43117
```

Open `http://127.0.0.1:43117/` in Cortex's internal browser. If preparing it
through the browser API, create a separate `new-page` first, then navigate that
active fixture page to the same URL: navigation emits the native dock-reveal
event; creating/focusing a hidden tab alone does not reveal its renderer.
End any existing voice call and start a fresh one. The page contains the exact
prompts, expected title, reveal/counter controls, a real 20-second delayed fetch,
and an exportable checklist. The sample-file check requires a chat whose working
directory is the Cortex repository. Browser waits are capped at ten seconds;
repeat a wait whose `matched` is false until the delayed element is actually
visible. The fixture never changes a real account or writes to the repository.
Run Cortex and Jarvis separately, resetting the page between them; test both
headphones and speakers on Windows and macOS. Include the user's normal spoken
language, a task interruption, missing-file result, Deaf, explicit repetition,
small talk and a Jarvis filter toggle. Silence without new activity is correct.
Export the checklist before closing the page; it stays in renderer memory until
export and has no persistence or account integration.

The automated synthetic spoken test needs Node 22.12+ LTS, Bun, Chrome/Chromium
and an authenticated Codex account:

```bash
node scripts/voice-tests/run.mjs
```

Use an explicit Node 22 path on workstations whose default Node is newer.
`--bun` and `--browser` accept explicit executable paths. On Windows the runner
generates the fixed spoken request into a WAV with SAPI; elsewhere pass
`--wav /absolute/request.wav` containing “Please find the browser tool and read
the title of the test page.” `--output` selects an evidence directory; the
default is a new OS temporary directory. Source hashes, status and scope go to
`report.json`, with Cortex/Jarvis event and playback measurements alongside it.
Generated audio, bundles and reports must remain outside tracked source.

This test uses real WebRTC and speech generation through an isolated read-only
app-server and the production playback client. It forces a negative preamble,
holds the fixture result, provides one observed-host status, verifies preamble
mute, status/result delivery, result dedupe and Deaf, and measures silence after
the Jarvis master gain. Host cues and the provider result are fixtures; passing
does not prove durable provider execution or physical microphone/speaker audio.
It closes only its own browser/app-server; the manually served fixture and the
running Cortex app remain open. A physical checklist marked Untested is not a
pass. Stop the manual server with Ctrl+C (or its own recorded PID when launched
in the background).

