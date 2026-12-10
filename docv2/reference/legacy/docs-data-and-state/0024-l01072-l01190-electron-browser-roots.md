### Electron browser roots

Native browser state is split between Electron's standard `userData` directory
and a Cortex extension directory. `electron/main.js` chooses the extension
directory as:

- macOS: `~/Library/Application Support/Cortex/internal-browser`
- Windows: `%APPDATA%\Cortex\internal-browser`
- Linux: `$XDG_STATE_HOME/cortex/internal-browser` or
  `~/.local/state/cortex/internal-browser`

`CORTEX_INTERNAL_BROWSER_DIR` overrides this location. Its `extensions/`
subdirectory holds Cortex-managed runtime copies; each installed extension can
carry a `cortex-meta.json` record describing its source/import provenance. AI
Trader is no longer installed or loaded from this directory. Existing builds
may leave an inert legacy `extensions/ai-trader` copy; native install-state
migration recognizes it once without loading it, and product uninstall removes
it. The replaceable App Store tree under
`CORTEX_DATA_DIR/appstore/ai-trader/current/runtime/` supplies the utility
engine/UI payload. Its receipt and hash inventory are separate from native
userData. Update/repair preserve native state; the confirmed native uninstall
removes it under the established policy. Package removal alone never purges
exchange credentials, history or screenshots.

Electron's `app.getPath('userData')` remains the owner of:

- `chat-lock/`: the `safeStorage`-wrapped 32-byte device secret and per-policy
  biometric private-key, recovery-route and PIN-attempt envelopes. Missing or
  corrupt attempt state applies the maximum cooldown then permits another PIN
  attempt; it is not a permanent data-loss gate. Raw PIN/device/private keys are
  never persisted or sent to a provider/renderer;

- the persistent `persist:cortex-internal-browser-native` Chromium partition,
  including cookies, storage, cache, permissions, and other profile data;
- the isolated `persist:cortex-capforge` Chromium partition for the dedicated
  CapForge window. The host denies page permissions and does not persist its
  native-picked media/output path capability sets; those sets are cleared when
  that product window closes;
- `voice-stt/`, the Cortex-managed Python virtual environment for realtime MLX
  Whisper or OpenAI Whisper fallback packages (models remain in their
  Python/Hugging Face caches); its mode-`0600` `release-provisioned` marker
  records the engine/model and release tag that completed managed readiness.
  Electron uses that profile to retain an MLX-to-Whisper fallback across
  relaunch, then still performs live package/model checks. Supported Apple
  Silicon always selects MLX Whisper Small; there is no persisted STT model
  preference or model override;
- `internal-browser-history.json` (bounded to 5,000 visits); and
- `internal-browser-action-recordings.json` (bounded to 80 recordings, each
  bounded to 200 actions). Stopped unsaved recordings remain in browser context
  memory and also appear in Actions; only Save writes this file;
- `ai-trader-native-ui/`, a replaceable generated copy of the reviewed separate
  AI Trader page; and
- `ai-trader-native-install.json`, the mode-`0600` native product installation
  marker; and
- `ai-trader-native-storage.json`, the mode-`0600` native owner of the reviewed
  page's persisted `chrome.storage.local` compatibility state. Its session area
  and bounded change queue are process-memory only; and
- `ai-trader-screenshots/`, a mode-`0700` app-owned directory containing
  mode-`0600` reviewed job/chart-history images. Screenshot IDs are validated
  filenames; the native page cannot choose or traverse an arbitrary directory.
- `local-concierge-system-audio-lease.json`, the mode-`0600` crash-recovery
  journal for the development macOS call-audio lease. It exists only while the
input/default-output/system-output selectors are the two BlackHole endpoints
rather than the user's own, and holds exactly the three captured device labels,
the owning pid, and a
  timestamp — no campaign, target, purpose, or media. A graceful restore
  deletes it; at startup an abandoned journal whose owner is gone is restored
  and deleted, one whose owner is alive is left untouched, and a malformed one
  is discarded without changing a device;
- `local-concierge-call-diagnostics.ndjson`, the append-only Phone
  accessibility diagnostic log: one bounded line per command with its result
  state or code and duration, current-call state, and the dialer's
  accumulator-empty proof, plus fixed-key connection/hangup timing samples,
  audio-lease transitions, and periodic digit-redacted live-call label shapes.
  It never contains the dialed number, a raw UI label, child stderr,
  transcript, or PCM;
- `local-concierge-windows-inbound.json`, the version-1 owner-only persisted
  `{ enabled, updatedAt }` setting for incoming answering. Missing or malformed
  state resolves to off; there is no environment-variable enable bypass;
- `local-concierge-windows-inbound-audit.ndjson`, bounded content-free Electron
  lifecycle diagnostics for watcher, route, answer, connected, cleanup, and
  recovery states plus the opaque host-generated note id after persistence. It contains no caller identity, phone number, UI label,
  transcript, PCM, prompt, or structured message; and
- `inbound-calls/windows/`, owner-only atomic Markdown notes written by the Next
  host only after native hangup and route restoration succeed. A note contains
  the bounded result fields accepted by `cortex_inbound_call.complete_call` and
  an explicit `transcript_stored: false`; filenames are host-generated opaque
  identifiers. The authenticated Windows sidebar history lists at most 100
  regular generated files without content and reads one exact selected filename
  with a 256 KiB ceiling; it never scans another state directory or turns a
  report path into caller-controlled filesystem authority.
- `chat-hud-state.json` (behind `CORTEX_CHAT_HUD`, plans/cortex-chat-hud):
  written atomically and debounced (250ms) by `electron/chat-hud-main.js`.
  Contains only `{x, y, width, height}` — no prompt, transcript, approval
  payload, credential, or provider/session identity. Read back on the next
  HUD open only if it still validates (minimum size, ≥40px on-screen overlap
  with a live display); otherwise the HUD centers above the display nearest
  the cursor instead. Active HUD/session/window state, including a provider-only
  unsaved draft target before its first turn, the target handoff,
  and the bounded live-turn replay (`lib/live-turn-broker.ts`) are all
  process-memory only and never written here or to Electron logs.
- `cortex-pet-state.json`: written atomically with mode `0600` by
  `electron/pet-main.js`. Contains only `{enabled, size, followPointer, x, y,
  displayId}`. Malformed preferences fall back to enabled/medium/following;
  stale geometry is clamped into the selected live display's work area. The
  native **Close Pet** context-menu action writes `enabled:false` through the
  same settings path; it stays off until re-enabled in View or Settings. Pet
  activity, completion timers, cursor positions, and the session context used
  to distinguish completion from navigation are process-memory only. The
  Running panel is also process-memory only: the Next active-turn registry owns
  lifecycle state, Electron polls a metadata-only snapshot, and the pet receives
  only an ephemeral display ID, canonical provider, sanitized workspace/voice
  label, state, and start time. Prompts, transcripts, approval bodies, absolute
  cwd values, raw control/session identity, and credentials are never persisted
  or sent to the pet renderer.

The Cortex Builder add-on keeps everything it remembers under a mode-`0700`
`~/.cortex-ai-sessions/builder/` (override: `CORTEX_BUILDER_STATE_DIR`):

