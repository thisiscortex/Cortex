---
name: hud-live-voice-e2e
description: Drive a real end-to-end test of Chat HUD's live-voice (Jarvis / C.O.R.T.E.X) feature without a physical mic or a human speaking — either by launching an isolated Electron instance with Chromium's fake-audio-capture device, or by driving the real running desktop app via computer-use and feeding it synthetic audio acoustically. Use when asked to test, verify, or debug live voice / Jarvis / realtime voice in the Chat HUD.
---

# Chat HUD live-voice E2E without a human speaking

Two methods, pick based on what you're testing:

- **Method A — isolated Electron + Chromium fake-audio-capture device.**
  On paper this is the deterministic, no-acoustic-dependency, CI-friendly
  option. **In practice, confirmed broken on this repo's Electron/Chromium
  build (Electron v42.4.0 / Chromium v148):** `--use-file-for-fake-audio-capture`
  wires up correctly (verified in the `AudioService` utility process's own
  command line) and Chromium happily reports a `"Fake Default Audio Input"`
  device, but the resulting `MediaStreamTrack` carries pure silence — checked
  directly with a `Web Audio` `AnalyserNode`, amplitude `0` across 15 samples,
  reproduced on three separate fresh app instances (default sandbox,
  `--no-sandbox`, and after re-encoding the WAV with a standard 44/78-byte
  header instead of `afconvert`'s 4096-byte-padded one — none of it changed
  the result). Don't burn more time re-diagnosing this without a new lead;
  see "Known-broken" under Method A below before attempting it again.
- **Method B — drive the real running app via computer-use + play audio
  through the speakers.** No relaunch, uses the user's actual dev session and
  real hardware; validated live end-to-end **twice**, across two separate
  sessions (both correctly transcribed "What is two plus two" and completed
  the `armed → capturing → thinking/speaking → armed` cycle). This is the
  method to reach for by default.

Both exercise the same `liveVoiceState` state machine
(`lib/voice/types.ts:168`, type `VoiceConversationState`):

```
idle → arming → armed → capturing → finalizing → thinking → speaking → armed
```

## Voice backend is persona-dependent — do not assume OpenAI Realtime

The live-voice control's brand/persona is `liveVoiceBrand` in
`components/ChatView.tsx` (~line 4192). The **"C.O.R.T.E.X" / Jarvis**
persona routes through a **local** pipeline (local Whisper MLX STT, a
routed/local reply model, local TTS) — it does **not** need an
`OPENAI_API_KEY` at all. Its first-run prerequisite is a downloaded speech
model:

> Speech model 'mlx-community/whisper-small-mlx' is not installed for
> realtime voice
> `[Install speech model]` `[Copy command]`

This banner appears inline in the composer/HUD the first time you click live
voice. Click **Install speech model** and wait (a real download, small —
tens of seconds on a normal connection) before retrying; skipping this step
is the most common reason live voice appears to silently fail to arm.

Other personas may route through Codex Realtime Voice over WebRTC to OpenAI
(`docv2/features/chat/realtime-voice.md`) — that path
**does** need a live OpenAI credential and makes a real networked call.
Check which persona is active before assuming either backend.

## Identifying the live-voice control

It renders as an icon (a layered teal/green orb) plus, when there's room, the
persona label next to it (e.g. "C.O.R.T.E.X"). In the full composer
(`components/ChatView.tsx`) it sits between the plain dictation mic icon and
the "Full access" badge; in the compact Chat HUD it's the leftmost icon
inside the message box. Its tooltip reads "Open the {persona} live voice
view" and its `aria-label` is `Start {persona} continuous voice` when idle. A
click that instead opens a "Computer" browser-automation panel means you
missed and hit an adjacent control — re-zoom and re-identify by tooltip
before retrying rather than nudging coordinates blindly.

---

## Method A — isolated Electron + fake-audio-capture device

Cortex has a fake-microphone mechanism wired into Electron
(`electron/main.js:109-115`, `CORTEX_FAKE_MIC_WAV`).

### Known-broken: the fake device outputs silence in this build

Confirmed empirically, twice, in independent sessions: on this repo's
Electron v42.4.0 / Chromium v148, `--use-file-for-fake-audio-capture` never
actually plays the WAV back into the stream. `liveVoiceState` gets stuck at
`armed` forever — VAD never fires because there's genuinely no signal, not
because of a VAD threshold or timing issue.

How this was diagnosed (repeat this if you need to re-verify on a different
Electron/Chromium version before trusting Method A again):

```js
// In DevTools console, against the HUD or main window:
navigator.mediaDevices.getUserMedia({audio:true}).then(async s => {
  const ctx = new AudioContext(); await ctx.resume();
  const src = ctx.createMediaStreamSource(s);
  const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an);
  const buf = new Uint8Array(an.frequencyBinCount);
  let maxSeen = 0;
  for (let i = 0; i < 15; i++) {
    await new Promise(r => setTimeout(r, 300));
    an.getByteTimeDomainData(buf);
    maxSeen = Math.max(maxSeen, Math.max(...buf.map(v => Math.abs(v - 128))));
  }
  console.log('MAX AMPLITUDE:', maxSeen); // 0 = confirmed silent fake device
});
```

Ruled out as causes (none of these fixed it): mute state, `echoCancellation`/
`noiseSuppression`/`autoGainControl` processing (tested with all three forced
`false` via a `navigator.mediaDevices.getUserMedia` monkey-patch), the
`afconvert`-produced WAV's unusual 4096-byte data offset (re-encoded with
`ffmpeg -ar 16000 -ac 1 -c:a pcm_s16le` to a standard 78-byte offset — no
change), Electron's renderer sandbox blocking file reads in the `AudioService`
utility process (tested with `--no-sandbox` — no change), and stale
process/profile state (tested against multiple fully-fresh `electron .`
launches). The flag is present and correct on the `AudioService` process's
own command line every time — Chromium just isn't honoring it for this
build. Treat Method A as **not currently usable** until re-verified on a
different Electron/Chromium version; use Method B instead.

### Why this needs the real Electron app, not a browser tab

The live-voice button only renders when `liveVoiceSupported` is true, gated
on `window.claudeSessions?.voice?.getConnection` existing
(`components/ChatView.tsx:4327`). That object is injected by
`electron/preload.js` / `electron/chat-hud-preload.js` via `contextBridge` —
it does not exist in a plain browser tab. A `playwright-core`
`chromium.launch()` + `page.goto()` test (the pattern used by
`scripts/verify-error-fix-e2e.mjs`) **cannot** reach this feature at all;
confirmed empirically (`window.claudeSessions.voice.getConnection` reads
`true` only under `_electron.launch()`, never under `chromium.launch()`).

### 1 — prepare a WAV file

```bash
say -o /tmp/hud-voice-e2e.aiff "What is two plus two"
afconvert /tmp/hud-voice-e2e.aiff /tmp/hud-voice-e2e.wav -d LEI16 -f WAVE
```

`-d LEI16 -f WAVE` = 16-bit little-endian PCM in a WAVE container, exactly
what Chromium's fake-capture device expects (any sample rate/channel count —
Chromium resamples). It loops the file for as long as the "microphone" stays
open. `ffmpeg -i in.mp3 -ar 16000 -ac 1 -c:a pcm_s16le out.wav` works too. A
silent/non-speech WAV proves transport only — it never triggers VAD, so state
never reaches `capturing`.

### 2 — launch Electron with an isolated profile

`CORTEX_FAKE_MIC_WAV` must be set **before** `app` emits `ready`
(`electron/main.js` reads it at module-load time), so it must be in the
child process's `env` at spawn.

**Use an isolated `--user-data-dir`, distinct from any already-running dev
instance.** Sharing the default profile (`~/Library/Application
Support/Cortex`) with an already-running `bun electron:dev` process causes
Chromium profile-lock contention (`Failed to delete the database: Database
IO error`) and the main window fails to load (`ERR_FAILED`) — confirmed by
hitting this exact failure. Also isolate `CORTEX_DATA_DIR` so cua-driver/etc.
state doesn't collide either.

```js
import { _electron as electron } from 'playwright-core';

const app = await electron.launch({
  args: ['--user-data-dir=/tmp/cortex-hud-voice-e2e-profile', '.'], // repo root
  cwd: process.cwd(),
  env: {
    ...process.env,
    CORTEX_FAKE_MIC_WAV: '/tmp/hud-voice-e2e.wav',
    CORTEX_DATA_DIR: '/tmp/cortex-hud-voice-e2e-data',
    PORT: '3000', // must match an already-running `next dev`
  },
  timeout: 60_000,
});
```

`use-fake-device-for-media-stream` + `use-fake-ui-for-media-stream` (appended
alongside `use-file-for-fake-audio-capture` in `electron/main.js`) mean
`getUserMedia()` is answered instantly with the WAV loop and no permission
prompt appears — real macOS TCC is bypassed entirely, since Chromium never
opens the real hardware device.

**Find the real window, don't trust `firstWindow()`.** On cold start this
app creates more than one `BrowserWindow`; `app.firstWindow()` can resolve to
one that stays `about:blank` forever (confirmed: `app.windows()` returned
`['about:blank', 'http://127.0.0.1:3000/']`, and blindly using
`firstWindow()` picked the blank one). Poll for the real URL instead:

```js
let mainWindow = null;
for (let i = 0; i < 30 && !mainWindow; i++) {
  mainWindow = app.windows().find((w) => w.url().includes('127.0.0.1:3000'));
  if (!mainWindow) await new Promise((r) => setTimeout(r, 500));
}
await mainWindow.waitForLoadState('domcontentloaded');
```

### 3 — an isolated profile has no sessions

**Gap found, not yet resolved by this skill:** a brand-new profile has zero
chat sessions, and `ChatView` (and its live-voice button) does not mount
without one — the root route shows an unrelated widget
(`WebConversationPopup`, class `web-chat-popup-composer-tool`) instead.
`buildChatHudUrl`'s `draft=1` query param alone does not bootstrap a session
by itself in this state. Before Step 4, either:

- create a real session first (the heavy path: an actual turn via
  `app/api/session/new/route.ts`, which spends a real provider call), or
- point `CORTEX_DATA_DIR` at a **copy** of a real, already-populated
  `~/.cortex-ai-sessions` (large — tens of GB in a real dev environment;
  copy is likely impractical) — or run the app once interactively first to
  create one durable session in the isolated data dir, then reuse that
  profile/data dir for subsequent runs.

If you don't need full window-chrome fidelity, Method B avoids this problem
entirely by reusing a profile that already has real sessions.

### 4 — open Chat HUD and start live voice

Chat HUD is the same app root rendered with `?cortexWindow=chat-hud` (see
`electron/chat-hud-url.js`), opened via IPC from the **main window's**
renderer context:

```js
const identity = { provider: 'claude', slug: 'e2e-test', sessionId: 'existing-session-id' };
await mainWindow.evaluate((id) => window.chatHud.open(id), identity);

const hudPage = app.windows().find((w) => w !== mainWindow);
await hudPage.waitForLoadState('domcontentloaded');

const liveVoiceButton = hudPage.getByRole('button', { name: /continuous voice/i });
await liveVoiceButton.waitFor();
await liveVoiceButton.click();
```

`CORTEX_CHAT_HUD` defaults to `'1'` (`electron/main.js:51`) unless already
set otherwise in the environment; if `window.chatHud.open()` throws
`CHAT_HUD_DISABLED`, check for an inherited `CORTEX_CHAT_HUD=0`. Skip this
step and use `mainWindow` directly if window-chrome fidelity doesn't matter.

### 5 — assert on the real state machine

```js
await hudPage.waitForFunction(
  () => document.querySelector('.composer-live-voice-btn')?.className.includes('capturing'),
  { timeout: 15_000 },
);
```

`capturing` is the load-bearing assertion: it proves the fake mic's audio was
actually heard by VAD. A silent WAV gets stuck at `armed` forever — expected,
not a bug. `speaking` proves the model replied and TTS played back.

### 6 — clean up

```js
await app.close();
```

Owns the whole process tree; closing it tears down both windows and the
fake-mic Chromium session.

---

## Method B — computer-use on the real running app (validated live)

Use this when you want to test against the user's actual dev session (real
sessions, real config) without relaunching anything, or when Method A's
isolated-profile session gap is in the way. Confirmed working end-to-end: a
"What is two plus two" phrase was correctly transcribed and answered "4".

### 1 — grant access to the right bundle id

A dev build launched via `bun electron:dev` runs under the generic
`node_modules/electron/dist/Electron.app` binary, so computer-use sees it as
app **"Electron"** (bundle id `com.github.Electron`), not "Cortex" —
requesting access to "Cortex" alone will fail to click inside it:

```
request_access(apps: ["Cortex", "Electron"])
open_application(app: "Electron")   # brings the existing instance forward
```

### 2 — prepare the WAV (same as Method A step 1)

```bash
say -o /tmp/hud-voice-e2e.aiff "What is two plus two"
afconvert /tmp/hud-voice-e2e.aiff /tmp/hud-voice-e2e.wav -d LEI16 -f WAVE
```

### 3 — select an existing session, then open Chat HUD

Click a session in the sidebar so `ChatView` mounts (skips Method A's empty-
profile gap entirely — a real dev profile already has sessions). Then:

```
key(text: "cmd+shift+h")
```

This is the real `CmdOrCtrl+Shift+H` accelerator (`electron/main.js:784`).
The HUD appears as a small floating window; screenshot to find it (position
varies with prior window state).

### 4 — click the live-voice control, install the speech model if prompted

Zoom on the HUD first to confirm the orb icon before clicking (see
"Identifying the live-voice control" above — a wrong click can land on an
adjacent tool toggle). If the "Speech model ... is not installed" banner
appears, click **Install speech model** and wait for the download progress
bar to finish before retrying the click. Once armed, the HUD shows:

```
CORTEX · JARVIS
Voice ready
Speak naturally when you are ready.
```

### 5 — feed the fake mic acoustically

With no `CORTEX_FAKE_MIC_WAV` wired into this already-running process, "fake
mic" here means: play the WAV through the system speakers loud enough for
the real microphone to pick it up as ambient sound.

```bash
osascript -e 'set volume output volume 100'
osascript -e 'set volume input volume 100'
afplay /tmp/hud-voice-e2e.wav
```

**Both output and input gain matter — confirmed empirically.** At the
default input volume (57 in the observed run) nothing registered even at
max output volume and three replays; only after also setting **input**
volume to 100 did the state actually transition to `capturing`/`Thinking`.
If your input device is a separate microphone from your output device (see
below), this acoustic path may need to be louder than you'd expect for a
person speaking normally.

Check which physical devices are actually in play before assuming a failure
is a bug in the app:

```bash
system_profiler SPAudioDataType 2>/dev/null | grep -B2 "Default Input Device: Yes\|Default Output Device: Yes"
```

In the validated run, input was a USB webcam mic ("Brio 100") and output was
the machine's internal speakers ("Mac mini Speakers") — two physically
separate devices, which is why high gain was necessary.

### 6 — watch the result

Poll the HUD's status text (there's no CSS class to read via computer-use,
only pixels — zoom the small text block repeatedly):

```
zoom(region: <hud status area>)
```

Expect: `Voice ready` → (briefly `Thinking`) → back to `Voice ready`, plus a
reply chip/message appended to the session transcript (in the validated run:
a `4` chip with `Model: gpt-5.6-sol` appeared, then folded into the
transcript). If it stays on `Voice ready` for a long time after playback,
raise gain further or re-check the default input/output devices — this is
the acoustic path's main failure mode, not a bug in live voice itself.

### 7 — clean up

- Click **Stop Live voice** in the HUD (do not just close the window — the
  session keeps running otherwise).
- Restore audio settings you changed:
  ```bash
  osascript -e 'set volume output volume <original>'
  osascript -e 'set volume input volume <original>'
  ```
  Read the originals with `osascript -e 'get volume settings'` *before*
  changing anything, so you can restore them exactly.

---

## Known pitfalls (both methods)

- **Method A's fake-audio-capture device is confirmed silent on this repo's
  Electron/Chromium build** — see "Known-broken" under Method A. Default to
  Method B; don't spend time re-diagnosing Method A without a new lead.
- **This makes a real, live call** — Method A to whatever backend the active
  persona uses (OpenAI Realtime for non-local personas), Method B to the
  local model pipeline (a real download + real local inference) or further
  to a hosted reply model. Do not add either to hermetic/offline CI; treat
  like `scripts/verify-cua-driver-live.ts` — manual/release-time, not a
  default `verify:*` gate.
- **Don't assume the OpenAI Realtime backend.** The "C.O.R.T.E.X" persona is
  local-first; check which persona/brand is active before debugging a
  missing `OPENAI_API_KEY` that may not even be relevant.
- **A misclick two rows over looks like a state-machine bug but isn't.**
  Confirm you're driving the live-voice control (tooltip / aria-label), not
  an adjacent "Computer" or "Full access" toggle, before concluding voice
  itself is broken.
