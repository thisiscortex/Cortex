### Local voice bridge

`electron/voice-main.js` owns an ephemeral loopback WebSocket. Its STT child
starts on the first trusted `voice:get-connection` request, which waits for a
ready or structured setup-failure status before returning. Passive
`voice:get-status` returns `stopped` when the model has not been started; it
does not spawn a child. After the last started WebSocket voice session closes,
the `stt_daemon.py` child exits following a 60-second idle period. Renderer
control and PCM protocol are identical when a verified optional STT artifact
provides the Python/script entrypoint. Artifact selection reads a fixed local
manifest with source/lock hashes and an OS minimum; an invalid or absent
artifact retains the bundled helper. The `voice:install` IPC still owns the
explicit setup request; a selected immutable runtime may add a missing model
through that runtime, while the old managed environment remains the fallback.
The explicit `voice:install` IPC can first fetch the reviewed macOS 26 arm64
STT archive from the fixed public voice repo release. Its progress event adds
`runtime_download` with bounded `receivedBytes`/`totalBytes`,
`runtime_extract` and `runtime_ready` before existing package/model/verify
stages. The archive URL, byte count and SHA-256 are host-owned constants;
unsupported systems and a missing release use the managed installer, while an
integrity failure activates nothing. A download cannot start from passive
`voice:get-status` or `/api/voice/capability` reads.
While one setup is active, `voice:get-status` and `voice:get-connection` return
`state:"installing"` and its latest bounded `progress`. A second trusted
`voice:install` call joins the same promise, immediately receives that progress
on its own renderer event channel, and does not start another download. This
supports navigation while setup is running; progress is process-local and is
cleared when the installer settles.
The trusted renderer may separately call `voice:get-tts-install-status`
(`idle` or `installing` with latest progress) and `voice:install-tts`.
`voice:tts-install-progress` emits bounded stages `runtime_prepare`, `package`, `runtime_download`,
`runtime_extract`, `model_download`, `model_verify`, `profile_verify`, `ready`
and `runtime_ready`; download stages include exact received/total bytes.
One in-flight TTS setup is shared across renderer requests. A compatible
prebuilt artifact is activated only after the fixed Pocket model archive,
the bundled Jarvis profile hash and an offline PCM check pass. Unsupported or
missing artifact falls back to `/api/update` repair from the composer; digest
or profile errors stay visible and do not activate a new runtime.
Windows takes a separate fixed-package managed install path and returns
`{ state: "ready", platform: "win32" }` after staged and promoted-runtime
qualification. Its new preparation/package stages carry no raw package output.
After that result, the renderer allows up to 60 seconds for a warming capability
to become ready. Existing Mac result and fallback semantics stay unchanged.
After an explicit successful TTS install the renderer requests
`/api/voice/capability?fallback=local&warm=1&refresh=1`: `refresh=1` expires
only the process-local negative TTS probe so the same Next process can see the
new runtime without a relaunch. A passive capability GET never supplies that
parameter and never starts Pocket.
Renderer control messages are `start`, `speech_start`,
`endpoint`, `bargein`, `cancel`, and `stop`; binary frames are PCM16LE at 16 kHz and each
utterance is capped at 60 seconds. The `start` control has no language field:
every final utterance performs automatic detection across Whisper's complete
language set. Apple Silicon on macOS 13.5 or newer uses
the fixed MLX Whisper Small model `mlx-community/whisper-small-mlx`; renderer
messages, settings, and environment variables cannot select another MLX model.
Intel, older macOS, and a persisted MLX
install fallback use OpenAI Whisper `small`; `CORTEX_STT_ENGINE` can override
that backend selection. The bridge `ready` message includes `engine`, `model`,
and `warm`. Partial responses are disabled unless `CORTEX_STT_PARTIALS=1`; when
enabled they are a monotonically-growing locally agreed word prefix. Final
responses may include detected `language`, bounded `languageConfidence`, and
the separate bounded transcription `confidence`. The daemon clips MLX decoding
to the captured duration and rejects segments that extend impossibly into model
padding after the utterance.
Electron accepts an upgrade only when the request Origin equals the active
Cortex app origin and its query token matches the 256-bit launch token in
constant time. The server never receives PCM.

Renderer VAD speech starts distinguish a new utterance from speech that resumes
while the 500 ms continuation grace is pending after MicVAD's 250 ms base
window. A resumed segment retains the renderer's agreed partial text and turn
generation; its completed PCM is resent with the earlier completed segments
before the single `endpoint`.

Capture requests browser echo cancellation, noise suppression, and automatic
gain control. It also requires a 0.65 speech probability for at least 240 ms;
when the VAD later reports a misfire, the renderer sends `cancel` to clear the
Electron buffer rather than forwarding the burst for transcription. This keeps
keyboard clicks and similar short transient noise out of the multilingual STT
path.

The renderer treats an unexpected recoverable bridge error as a bounded local
transport failure: while it is armed and not sending a voice turn, it disposes
the old capture and retries connection/microphone setup up to three times.
The capability route defaults to `duplex:false`: renderer capture pauses while
Jarvis responds and the VAD/bridge is rebuilt before the next turn.
`CORTEX_VOICE_DUPLEX=1` opts into experimental `duplex:true`; renderer VAD then
remains armed during playback, and speech start sends `bargein`, cancels local
playback, and reuses the active session interrupt endpoint. Each
`speech_start` advances an Electron-owned utterance generation. STT results
carry their captured generation internally and stale results cannot clear or
finalize the current audio buffer. A passive `/api/voice/capability` GET probes
installed packages without starting Pocket. The renderer adds `warm=1` only
during active Live voice startup or an active capability refresh; this warms a
cold local PCM daemon, bounded by
`CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS` (default 8000). Active warm requests
carry the renderer-only `x-cortex-voice-active: 1` header and a UUID lease query
parameter for local voice. A warm GET without the header returns `403`; passive
reads do not create leases. Capability and TTS route bundles share the same
process-global Pocket daemon. A TTS route that is
actually isolated waits up to `CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS` (default:
the capability wait) for its own cold daemon. The renderer allows up to 10
seconds for response headers and 10 seconds from headers to the first PCM bytes.
When capability reports `tts:"none", ttsState:"warming"`, the renderer keeps the
turn speech-eligible and makes this bounded local request; `unavailable` remains
text-only. This prevents a response that finishes just after daemon warmup from
being silently skipped.
The local provider separately caps one synthesis request at 45 seconds through
`CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS` (minimum 10 seconds). Pocket
emits PCM during synthesis, so the renderer permits a short complete first
sentence at a four-character minimum and otherwise keeps natural thoughts
together up to 480 characters. Cortex frames each incremental Pocket chunk over
the existing stream contract.
Hosted streaming and warm request setup are unaffected. If a PCM chunk still
times out, returns no bytes, or no PCM provider is available, the renderer
stays silent instead of using OS/browser speech. `tts:"none"` never blocks
capture: the renderer arms Whisper, sends subsequent unavailable turns with
`voiceSpoken:false`, and rechecks capability so future turns can switch to PCM
without restarting the bridge; warming turns use the bounded attempt above.
The response also includes `ttsState:"ready"|"warming"|"unavailable"`.
When speech is not ready, `reason` describes the bounded local warmup or a
sanitized setup/model/voice failure; raw subprocess stderr is never exposed to
the renderer.

For a newly started Codex or Meta thread, Cortex supplies a provider-branded
dynamic namespace through app-server's `thread/start.dynamicTools`: `codex_app`
for Codex and `cortex_app` for Meta. Its `list_projects` tool returns the current
cwd with the same `local-<sha256-prefix>` project-id shape used by Codex
Desktop, and `automation_update` accepts
create/view/update/delete modes for standalone cron tasks. App-server invokes
the host with an `item/tool/call` request; Cortex answers with a
`DynamicToolCallResponse` (`success` plus `inputText` content) only after the
shared automation store mutation succeeds or fails. A thread that remains in
the same app-server process retains that schema. After restart, resumed Codex
or Meta threads receive the equivalent scoped `cortex_automations` MCP because
the installed app-server does not register new dynamic tools on `thread/resume`.
The initialize handshake advertises `experimentalApi: true`, which app-server
requires before accepting `dynamicTools` on a fresh thread.

Claude, Local LLM, Antigravity, and Grok local turns use the standard stdio MCP
protocol instead of app-server dynamic tools. The injected
`cortex_automations` server exposes
`list_scheduled_tasks`, `create_scheduled_task`, `update_scheduled_task`, and
`delete_scheduled_task`. Its provider/cwd/session context comes from the
engine-controlled child environment, never from model supplied arguments, and
each mutating result is returned only after the same native automation store
write completes.

`internalBrowser.onPostizCaptureCompleted` emits the allowlisted provider/value
payload described above. `internalBrowser.onVoiceApiKeyCreated` emits only the
newly generated `{ provider: 'openai' | 'elevenlabs', key }` from fixed native
Voice TTS setup and never grants browser-data or clipboard-read access.
`internalBrowser.onWebSessionRestored` emits `{ source: 'grok-web' }` only; it
never includes cookie names, values, expiry, or other browser-session material.

The `automations` namespace accepts only a supported local `EngineKind`, fixed
slug/session identity, bounded title/prompt, and the recurrence subset emitted
by the scheduler UI. It never accepts a command, executable, filesystem target,
or arbitrary URL. Electron persists mutations before re-arming timers; change
events carry no task contents and tell the renderer to call `list` again. During
an unattended run Electron resolves a newly streamed approval with `deny`; it
does not synthesize `allow` or `allow_always`.

For a newly started Codex or Meta thread, Cortex supplies a provider-branded
dynamic namespace through app-server's `thread/start.dynamicTools`: `codex_app`
for Codex and `cortex_app` for Meta. Its `list_projects` tool returns the current
cwd with the same `local-<sha256-prefix>` project-id shape used by Codex
Desktop, and `automation_update` accepts
create/view/update/delete modes for standalone cron tasks. App-server invokes
the host with an `item/tool/call` request; Cortex answers with a
`DynamicToolCallResponse` (`success` plus `inputText` content) only after the
shared automation store mutation succeeds or fails. A thread that remains in
the same app-server process retains that schema. After restart, resumed Codex
or Meta threads receive the equivalent scoped `cortex_automations` MCP because
the installed app-server does not register new dynamic tools on `thread/resume`.
The initialize handshake advertises `experimentalApi: true`, which app-server
requires before accepting `dynamicTools` on a fresh thread.

Claude, Local LLM, Antigravity, and Grok local turns use the standard stdio MCP
protocol instead of app-server dynamic tools. The injected
`cortex_automations` server exposes
`list_scheduled_tasks`, `create_scheduled_task`, `update_scheduled_task`, and
`delete_scheduled_task`. Its provider/cwd/session context comes from the
engine-controlled child environment, never from model supplied arguments, and
each mutating result is returned only after the same native automation store
write completes.

Other preloads are intentionally narrower:

- `browser-preload.js` receives mode/recording state and sends
  `internal-browser-inspected`, `internal-browser-console`, and
  `internal-browser-action-recorded` IPC events. It also replaces the page's
  `window.close()` with `internal-browser-close-request` (main frame only),
  because Electron's own `window.close()` in a preloaded view closes the owner
  BrowserWindow, which for a docked tab is the Cortex workspace.
- `macro-hud-preload.js` exposes `window.macroHud.platform`, `onStatus`, and
  `stopRecording` to the HUD.
- extension preloads provide badge and compatibility shims to extension contexts.

