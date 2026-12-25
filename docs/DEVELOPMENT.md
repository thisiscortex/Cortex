# Development and Verification (legacy omnibus)

> Use [`../docv2/verification/README.md`](../docv2/verification/README.md) plus
> the owning feature card for maintained verification routing.

## Voice startup memory and overlapping turns

Run `bun test lib/voice/realtime-speech-gate.test.ts
lib/voice/context/startup-memory.test.ts lib/voice/realtime-event-stream.test.ts
lib/voice/result-playback-ready.test.ts lib/voice/realtime-turn-health.test.ts
lib/voice/realtime-input-device.test.ts` plus `bun run verify:jarvis-context`,
`verify:realtime-chat-ui`, `verify:voice-response-policy`, `verify:session-settings`,
`verify:steering`, `verify:system-prompts`, typecheck and build. Authenticated
`verify:codex-realtime-voice` and `verify:realtime-relay` are separate protocol
checks. Use `node scripts/analyze-voice-latency.mjs <absolute-voice-log>` for
content-free timing/missing-data reports. Do not interpret final transcript
receipt as the acoustic endpoint or output transcript as audible speech.
The report separates queue wait, host context preparation and provider time to
first actual tool. `byExecutor` groups native provider/model/reasoning values;
older unlabelled rows remain `unknown`, never assumed to match a new arm. Run
`node --test scripts/analyze-voice-latency.test.mjs` for missing-data and grouping
checks. Handoff elapsed time begins at admission, including transcript
correlation and queue waits.

Session-opening acceptance must include old compressed history larger than
64 MiB decoded, exact-session cwd inside a project group spanning multiple
folders, proved sidebar aliases, and invalid pair rejection without local setup.
Keep the source archive byte-identical and require scratch cleanup.
`bun run verify:voice-session-opening` covers that regression with an isolated
provider store and a >64 MiB synthetic archive; it performs no user-provider turn. Run the
Codex rollout cache/history, session metadata/path and voice context verifiers
when changing this shared reader or identity boundary.

Run `bun run verify:voice-unclipped-playback` for raw and DSP preservation of
leading speech through delegation, a mid-sentence result and subsequent native
chunks, plus retained manual Deaf/Undeaf and post-master PCM. The old standalone
speech-gate unit suite is compatibility coverage, not the active playback policy.

Run `bun run verify:voice-input-ownership` for real local WebRTC capture
replacement, reused-track, Mute-during-attach, failed-replacement and Stop cleanup.
It uses a virtual device catalog and local peer, and makes no provider acceptance
claim. For provider acceptance, delay HTTP result metadata while retaining the
real media path; verify the complete spoken answer and post-DSP PCM. Fault tests
must check exactly one recovery, retained Mute/Deaf, no cue echo, no partial work
replay, and 409 refusal while actual provider work remains active/queued.

Live acceptance must open a disposable conversation in the real app, ask related
questions through the microphone, start an actual provider tool and speak again
while it is running, then verify the later answer has unmuted playback and new
output energy as well as correct text. Repeat after Stop/reopen, corrections and
Deaf/Undeaf. Fixture/protocol passes do not substitute for that gate. Record
actual evidence and remaining blockers in
`plans/voice-context-and-latency/VERIFICATION.md`.

The supplementary `scripts/voice-tests/live-playback.ts` probe accepts
`CORTEX_VOICE_TEST_MODE=ordinary` or `overlap`. It uses real authenticated WebRTC
and the production playback/filter implementation, but its held host tool result
is a fixture. Overlap requires `followup.wav` asking “What is two plus two?”;
`repeat.wav` optionally exercises spoken result recall. Assert post-master Jarvis
PCM, not WebRTC energy alone: Chromium can report zero inbound energy while the
muted audio element feeds an audible DSP graph. Its legacy default mode injects
additional host speech and a duplicated result as a separate stress probe; do
not present that mode as ordinary production delivery or a substitute for the
real provider/API/microphone ladder.

This document is the operational guide for changing W3I. Read `AGENTS.md` first for task routing, then use this page to run and verify the change.

`bun run verify:translation-hooks` checks renderer sources, including new files, for
`useTranslations` calls inside callbacks, loops, conditional paths, or ordinary
helpers. Call the hook once at the top of a component or custom hook and pass
the returned translator or translated text into helpers.

## Windows Mini App regression checks

`verify:miniapp-native-install` and `verify:miniapp-tauri-local` exercise the
macOS process-table reader with injected paths on Windows too. Only the Windows
host normalizes fixture backslashes; production macOS process matching is
unchanged. Passing these checks does not enable local native installation on
Windows or replace physical native acceptance.

The long streaming Markdown parity test retains all 8,346 suite assertions.
Its timeout is 180 seconds on Windows and 60 seconds elsewhere: the uncached
oracle alone measured about 44 seconds on the Windows QA host, while cached
splitting took about 0.23 seconds. This is a correctness-test allowance, not a
renderer performance target or a runtime change.

## Sentry setup and release checks

See [OBSERVABILITY.md](OBSERVABILITY.md) for SDK ownership, staging activation,
privacy/queue verification and the incident runbook. Use `verify:observability`
and `verify:observability:electron` with disposable state. The coordinated dev
launcher shares only the private reporting bridge with Next. Windows release
and macOS release builds use a deterministic post-Next CLI step to inject and
validate matching Debug IDs in the original and standalone artifacts before
signing. The explicit macOS webpack fallback reuses existing injected IDs.
`sentry:upload-sourcemaps --required` uploads immutable
Next artifacts; local releases read the per-product token described in
[RELEASE.md](RELEASE.md) (the `SENTRY_AUTH_TOKEN_CORTEX` GitHub Actions secret
applies only to Actions builds). No runtime receives this token. Physical Windows/Intel and packaged crash/
symbolication proof remain separate from unit/build success.

`bun run verify:response-styles` checks the API 1.6 manifest declaration,
installed-body/default resolution, Normal override, provider exclusions, the
loopback mutation intent boundary, and existing-session command routing,
collision, forged-slug, unsupported-surface, and active-turn rejection cases.

`bun run verify:perspectives` checks channel URL validation, the current and
legacy YouTube catalog shapes, bounded transcript extraction, atomic storage,
custom avatar replacement, per-session resolution, provider exclusion and
withdrawal guidance without network access. `bun run verify:perspectives:defaults`
also verifies all 68 bundled source categories plus avatar receipts, hashes, signatures and runtime
reads. `bun scripts/verify-perspectives.ts --live` additionally proves
ten real public transcripts from the maintained Neil Patel fixture channel.
`bun run verify:perspectives:identity` runs one live bundled-marketer turn with
the exact **Who are you? What are your strengths?** regression prompt and rejects
provider-identity fallback; it also rejects a newline-bearing instruction-shaped
persona label before provider execution.
After building that real Brain, `bun run verify:perspectives:live-calibration`
runs one clean tool-disabled model turn and requires at least 80% of the
precommitted decision rubric.

`bun run verify:codex-app-server-retries` verifies app-server v2 retry notices
remain nonterminal through recovery, while terminal errors, timeout, and Stop
still reject the turn. It also covers reply assembly: an empty `final_answer`
sent after the real one (a sub-agent's late report starts one more model round)
must not erase the answer, and a turn whose every message is empty still fails
with "finished without a reply".

This document is the operational guide for changing Cortex. Read `AGENTS.md` first for task routing, then use this page to run and verify the change.

For a local macOS test package from the current dirty worktree, use
`bun run build:isolated-test` (or `APP_PRODUCT_ID=cortex bun run build:isolated-test`
for an explicitly requested Cortex test artifact from another product checkout). It snapshots source under the ignored
`.cortex-run/`, excludes Git/build/runtime/user-output roots, clone-copies
`node_modules` (resolving a shared worktree symlink before copying), runs the ordinary `dist:dir` plus packaged smoke/architecture/
budget/voice gates, bakes a product-owned Isolated Test identity with separate bundle ID, app/browser/state
roots and no released-app shared lineage, clears release/update metadata, and
copies the verified arm64 app into
`.cortex-run/isolated-builds/`, prunes only older artifacts bearing its own
`cortex-isolated-test-` prefix, and always deletes its temporary snapshot (which
may contain `.env`) in `finally`. It never creates a branch, clone or worktree,
and it does not sign for distribution, notarize, tag or publish. Run
`bun run verify:build-isolated-test` for its path/exclusion/pruning policy.

`bun run verify:chat-lock` checks the chunked authenticated container, wrong
AAD/corruption rejection, RSA generation-key wrapping, artifact path/link
policy, opaque identity digests, an isolated seal/unlock/materialize/reseal/
remove service round trip, EN/VI/FR responsive/reduced-motion UI structure,
Electron PIN/device key brokering, detached guardian public sealing and provider
secret-scrubbing syntax. Also run typecheck and build. Shipping Touch ID or
crash recovery still requires a signed packaged Mac with Touch ID and physical
Windows DPAPI/process-lifecycle proof; fixtures do not establish those claims.

## Sidebar folders and new-session shortcuts

Run `bun run verify:project-labels` for generated names, same-name parents and
name-independent project matching. Run `bun scripts/verify-sidebar-folders.ts` for immutable catalog projection,
identity/fallback/drag validation and exact visible-member deletion (including
partial failure). `bun scripts/verify-session-transcript-renderer.mjs
--composer-toolbar-only` additionally mounts Cmd/Ctrl/native shortcut dispatch,
listener cleanup, drag/drop, canonical opening/deletion, provider isolation,
empty/collapsed folders, collapse/expand all, remembered open state, remount persistence and narrow theme/font layouts.
Keep `bun run verify:session-pins`, typecheck, Electron main/preload syntax
checks and `bun run build` as regressions. Native menu/dialog changes need an app
restart; the mounted drag checks use disposable Electron state and mocked
provider requests, not the user's live conversations.

## Prerequisites

`bun run verify:brain-history` checks durable scoped history/migration/recovery,
session API/MCP pagination parity and pure turn-boundary placement with disposable
state. `bun run verify:brain-history:ui` mounts history and live-tail reconciliation,
empty conversations, avatar fallback and light/dark narrow layouts in isolated
Electron. Keep `verify:brain-mcp`, `verify:brain-mcp:ui`, perspectives/settings,
transcript-renderer/selection-reply, typecheck and production build as regressions.
These fixtures do not prove paid provider execution or packaged platform behavior.

For before/after agent latency comparisons, run
`node scripts/analyze-tool-call-latency.mjs <absolute-rollout.jsonl>` on each
completed rollout. Compare success/readback as well as `tool_calls`,
`elapsed_seconds`, `tool_wall_seconds` and `outside_tool_seconds`. Tool wall time
uses the union of matching call/result intervals; time outside tools includes
model and host work, not just reasoning. `nested_tool_references` counts textual
references in scripts, not dynamic executions. Error signals are heuristic.
Do not claim a measured improvement from a prompt/helper change alone.

Required for the core app:

- Node.js 22 LTS (`>=22.12.0 <23`). Native modules and release CI are qualified
  against Node 22.
- Bun 1.3.14, pinned by `packageManager`, for the repository's preferred
  install/run workflow and TypeScript verification scripts.
- Git.

Feature-dependent tools:

- Claude, Codex, Antigravity, or Grok CLI for that local provider.
- Python and the dependencies installed by setup for Claude.ai/ChatGPT web
  helpers. Local Whisper, FFmpeg, Pocket TTS, its model, and the reusable Jarvis
  clone are prepared only after an explicit local voice setup or repair. Normal
  text installation and app update leave them asleep or absent.
- Windows setup prefers 64-bit Python 3.12 and accepts qualified Python
  3.10-3.12 only. It executes a bounded version/architecture probe, so a
  Windows Store alias, blocked executable, timeout, or non-zero candidate does
  not count as an installation. `PYTHON_BIN` may name an explicit candidate.
  Setup then imports each required native package through that same interpreter;
  an Application Control or DLL policy failure is reported with the package and
  policy error and does not count as successful provisioning.
- Git for Windows (including Git Bash) is required on Windows only when running
  Cortex Builder's POSIX release driver; the driver resolves `bash.exe`
  explicitly.
- Packaging on Windows additionally requires Visual Studio Build Tools 2022's
  C++ x64/x86 toolchain and latest v143 Spectre-mitigated libraries. CI calls
  `scripts/ensure-windows-native-build-tools.ps1 -Install` from its elevated
  runner before Electron rebuilds node-pty; local developers can use the same
  command from an elevated PowerShell prompt.
- Platform accessibility/screen-recording permissions for computer control and macro recording.
- Obsidian for direct Obsidian navigation; the graph vault itself remains plain Markdown.

Run the platform bootstrap from the repository root:

```bash
bun install --frozen-lockfile
```

`postinstall` invokes `setup.command` on macOS/Linux or `setup.ps1` on Windows. To run setup explicitly, use the platform script directly. Do not commit generated dependencies, provider credentials, browser profiles, or runtime state.

The desktop development launcher owns process spawning, readiness and shutdown
directly; it requires no `concurrently`, `cross-env` or `wait-on` dependency.
OpenBot's checked-in stylesheet is built by `bun run build:openbot-css` through
`@tailwindcss/cli`; Next does not use a Tailwind PostCSS plugin. Keep the CLI
when changing dependency ownership. For reproducible dependency-only A/B timing,
run `node scripts/bench/dependency-install-bench.mjs <before-snapshot-directory>
<after-snapshot-directory> <output.json>` under Node 22. Each snapshot contains
`package.json` and `bun.lock`; measurements disable lifecycle scripts and retain
the existing package cache. They are not a full application-install benchmark.

`bun run verify:local-llm-adapter` uses only a loopback upstream fixture. Its
streaming platform matrix simulates Windows text-tool recovery and verifies that
macOS/Linux keep the response as text, restoring the host platform between cases.

Repository setup recognizes `app/` plus `next.config.mjs` and keeps the full
development install. Installed support bundles instead contain a generated
runtime-only root manifest, lock, and `support-runtime.json` marker;
`setup.command` installs that manifest with `bun install --production
--frozen-lockfile` or `npm install --omit=dev`. `SETUP_SKIP_INSTALL=1` still
skips installation in the source postinstall hook. Installed support setup
uses `scripts/install-support-runtime.mjs` to stage/validate those dependencies
before replacing the generated module tree and reclaiming obsolete packages;
source checkouts never undergo this migration. An unmarked legacy support
directory retains its old behavior until a release replaces its manifest.

Installers never trust a Bun or Node just because it is on `PATH`. `install.sh`,
`install.ps1`, `setup.command` and `setup.ps1` run each candidate, and accept it
only if it executes JavaScript and meets the minimum version: Bun ≥ 1.2, which
is needed for the text `bun.lock`, and Node ≥ 20 with a working sibling npm. The
first passing candidate is used: the login/`PATH` entry, then the copies Cortex
manages. A missing or broken runtime is replaced with a verified download:
- Bun `bun-v1.3.14`. The macOS SHA-256 values are pinned in `install.sh`, and
  x64 uses the baseline build, which runs without AVX2. Windows checks GitHub's
  asset digest.
- Node LTS, verified against nodejs.org's `SHASUMS256.txt`. It goes into
  `~/.local` on macOS and `%LOCALAPPDATA%\Programs\cortex-node` on Windows,
  plus `%APPDATA%\npm` on the user `PATH`.

Before anything else, the macOS DMG front-end checks that `/Applications` is
writable (`FileManager.isWritableFile`). A standard, non-admin account fails it
and gets a **Quit-only** "Administrator access is required" alert, before any
runtime is installed or anything is downloaded. `install.sh` repeats the check
in its Preflight step (`require_app_dir_writable`), which also covers
`curl | bash` and the in-app updater: it runs before downloads and before the
running app is quit. A locked or managed `/Applications` on an administrator
account gets a distinct message. The check is repeated at the bundle swap as a
guard.

The macOS DMG front-end bundles `installer/runtime-preflight.sh` and runs it
before starting the remote `install.sh`. It checks the first Node/Bun resolved
by the user's login-shell PATH. Missing runtimes and broken copies in
`~/.bun/bin` (Bun) or `~/.local/bin` (Node) are installed or replaced with
verified downloads; directory location is the ownership test. When the resolved
copy is outside those directories and fails the probe, exit code 10 opens a
**Quit / Continue Anyway** warning. The preflight does not search additional
working fallback copies before that warning. Shell PATH additions are written
to `.zshrc` or `.bash_profile`; other shells receive a manual PATH notice.
Other nonzero exits fail installation. A missing bundled script or failure to
start it falls through to `install.sh`, which retains its own runtime checks.

A user's own broken copy is never modified. Setup receives the proven paths
through `CORTEX_SETUP_BUN_BIN` and `CORTEX_SETUP_NODE_BIN`, and falls back to npm
when no Bun runs. The computer-control MCP server is registered with the proven
node. `bun run verify:support-bundle` (`scripts/verify-installer-support.mjs`)
covers these cases:
- a broken Bun or Node on `PATH`;
- a Bun older than 1.2;
- `~/.bun`, `~/.local` and installer-handed fallbacks;
- support setup failing closed when nothing runs;
- the running app found only by its exact executable, so a Claude turn whose
  arguments name the app is never signalled;
- Claude sign-in diagnostics staying secret-free (token length plus an 8-hex
  SHA-256 fingerprint only), using the CLI's scoped Keychain service, surviving
  a missing Keychain item, and honoring `CORTEX_CLAUDE_AUTH_DIAG=0`;
- a tampered Bun download.
`start.command`/`start.cmd` are repository web-development launchers; packaged
users open the installed app. The legacy `start-bot.command`/`start-bot.cmd`
now direct users to the App Store; they do not load Core dependencies or launch
a manual unsupervised bot. Core support bundles do not ship those launchers.

## Development modes

### Web-only mode

```bash
bun run dev
```

This starts Next.js. Core routes and fallback implementations work, but native browser views, PTY terminals, OS dialogs, and Electron IPC features are unavailable or reduced.
The command rebuilds the ignored session transcript parser artifact before
starting Next, so a changed parser source cannot leave session pages on a stale
manifest after a pull.

If Windows live history reports `503: Parser artifact manifest is invalid`,
check that the loader compares manifest path identifiers with POSIX paths,
not Windows filesystem separators. The builder writes portable `/` paths on
every platform. `bun run verify:session-transcript-parser-resolver` covers this
boundary, exact path rejection, artifact integrity and symlink rejection.
A valid artifact digest alone does not prove that the host resolver can load it;
run the worker verifier through the packaged Electron executable as well.
Older protocol-v5 workers can also report `The transcript worker input is invalid`
for NTFS file IDs above JavaScript's safe-integer range. Protocol v6 carries exact
BigInt-derived decimal device/inode IDs and preserves provider revision tokens.
`bun run verify:session-transcript-file-identity` covers large IDs, rounding
collisions, cache/rotation behavior, malformed IDs and descriptor/root replacement.
Deploy the matching host and worker together in a rebuilt application; replacing
only the installer does not update a pinned application payload.
The compressed-history route test also checks scratch creation in the worker's
empty environment. Windows requires the host-resolved temp directory in worker
startup data; relying on `os.tmpdir()` inside that worker fails without `TEMP`.

### Full desktop mode

Session catalog loading gives the first development page up to 60 seconds for
Next's on-demand compilation; each cursor page keeps a 12-second deadline.
Check server compilation/CPU diagnostics before interpreting a first-load list
timeout as provider-history corruption. `bun run verify:session-catalog-client`
exercises deadlines/recovery without real provider reads; repeat with
`NODE_ENV=production bun scripts/verify-session-transcript-renderer.mjs --catalog-ui-only`
to check production's 12-second first-page deadline (this is a renderer test,
not a release build).

The Electron dev launcher starts Next through the Node runtime that launched
it. It does not refuse other versions, but Node 22 (`package.json` engines,
22.x, at least 22.12) is the one native modules, CI and the transcript
verifiers are qualified against; prefer it when a failure looks
runtime-specific. Next is launched with that same Node executable and the local
`scripts/electron-dev-diagnostics.cjs` preload inherited by Next's server fork.
It observes (does not swallow) uncaught exceptions and records at most 16 per
process under a 64 KiB file cap in ignored `.next/cortex-dev-errors.jsonl`
(owner-only file). Records contain time/PID/type/code, a one-way message digest
and only already-materialized stack locations when available—never error bodies,
cause graphs, environment or chat contents. No lazy stack getter/console logger
is invoked in this failure path. It neither auto-restarts nor claims to fix an
unreproduced runtime failure. Provider CLI command lines do not receive the
preload through a global `NODE_OPTIONS` override. The same preload absorbs errors on
`process.stdout` and `process.stderr`: once their reader is gone, every write
fails with EPIPE, and re-raising that as an uncaught exception made Next's
logging handler write to the dead stream again in a tight loop. Output that can
no longer be delivered is dropped; unrelated exceptions still reach every
handler.

In development, automatic older-history loads emit the local User Timing
measure `cortex:history-load-visible`: scroll-triggered request through two
animation frames after the prepend commits. Inspect it in DevTools Performance
or with `performance.getEntriesByName('cortex:history-load-visible')` in the
development console. This includes waiting, fetch, reconciliation and a rendered
frame; it is not an API-only benchmark or remote telemetry. Measure normal UI
separately from an active profiler, which adds substantial overhead.
Worker-backed opens also emit `cortex:session-open-readable` and
`cortex:session-open-synced`, measured from the open handler through two frames
after readable content and fresh lifecycle/settings respectively. The former
may be a display-only preview; it is not proof of healthy canonical live sync.
The mounted `verify:session-transcript-renderer` load-more regression also holds
a poll across the automatic-backfill effect, proving that unchanged refreshes
release pending history and navigation prevents an old queued read from running.
`bun run verify:session-transcript-load-more` runs the focused mounted proof that
one gesture crosses assistant/tool-only cursor pages to an earlier user turn.
`bun run verify:session-transcript-large-source` builds a source above the former
70 MiB ceiling and proves streamed worker paging while normalized state remains
bounded. The broader route verifier still requires `zstd` for its compressed
fixture.

```bash
bun run electron:dev
```

This is the normal development mode for native browser, terminal, extension, wallet, macro, computer-control, and packaging-sensitive work. The launcher resolves one `ProductProfile`, exports its product environment to Next and Electron, and resolves one shared `CORTEX_PROJECT_DIR` from an explicit shell override, then this checkout's `.env`, then the product-specific checkout default. Development never reads the packaged app's support-directory configuration; that file belongs to packaged/Finder launches and may reference another checkout. Both dev processes use the same product profile and checkout while their mutable Cortex state is isolated from the installed app. See `PRODUCT_VARIANTS.md` for selection precedence.
For Electron process ownership, the launcher adds the non-packaged-only
`CORTEX_ELECTRON_DEV_INSTANCE=1` marker. Electron uses the display name and
`userData`/`sessionData` identity `Cortex Development` plus a development
AppUserModelID before it claims the singleton lock. An installed Cortex may
therefore remain open while this dev window runs. This isolation covers
Chromium/native Electron state only: `HOME`, provider homes,
and the checkout-backed `CORTEX_PROJECT_DIR` remain shared so local provider
sessions are available for real development checks. Mutable Cortex state uses
the isolated `~/.cortex-ai-sessions-development` `CORTEX_DATA_DIR`.
Production and other direct Electron launches do not inherit this marker.

For release-like runtime speed without HMR, build once and reuse the production
standalone renderer inside the same development Electron identity and state:

```bash
bun run electron:dev:fast:rebuild # after source changes
bun run electron:dev:fast         # reuse the existing build
```

Fast dev keeps the development singleton, bridges, provider homes and
`~/.cortex-ai-sessions-development`, but runs Next with `NODE_ENV=production`.
It therefore needs a rebuild to observe source edits. On the measured macOS
checkout its warm homepage/subscriber/catalog throughput averaged about 82% of
the installed release (14.7/2.2/7.0 ms versus 11.3/1.7/6.1 ms), with roughly
422 MiB server RSS. Normal HMR mode remains the default. Its Turbopack engine
has a 4 GiB task-graph target; total process footprint can be higher, but the
full desktop route set stabilized around 6.2 GiB instead of growing past 14 GiB.
Every fast launch reuses `electron/copy-assets.mjs`, so the standalone server
receives the same generated transcript parser manifest/artifacts, scripts,
public/static files and runtime assets as the packaged boundary. Missing parser
assets fail before Electron opens instead of surfacing as a session-open 503.
The launcher rebuilds the ignored session transcript parser artifact before it
starts Next or Electron. This also applies when launching
`scripts/electron-dev.js` directly.
Both the launcher and package-level Next commands remove inherited
`__NEXT_PRIVATE_*` variables first. Those variables belong to a packaged
Cortex host and must never replace this checkout's `next.config.mjs`.
The same wrapper gives production builds an 8 GiB Node heap unless the operator
already supplied an explicit heap limit; development and runtime heaps are unchanged.
Do not pair `bun run start` with `bun run electron` for desktop testing: those
commands do not share the launch-only browser bridge configuration. Use the
coordinated launcher above. Cortex also refuses a second Electron process for
the same profile and focuses the existing window instead.
When that state root differs from the checkout, the WhatsApp worker still runs
the checkout's `bot/index.js`; credentials, logs, company configuration
and workspaces retain `CORTEX_PROJECT_DIR`. Telegram has no development Core
fallback: build the owner repo's platform archives, assemble its small manifest
packages, and use gated App Store local-source overrides to test installation.
The coordinated launcher selects the first free active-product development
port (Cortex `31000–31999`, W3I `33000–33999`); override both processes with
`PORT=4100 bun run electron:dev`.


```bash
PORT=4100 bun run electron:dev
```

The launcher exits before opening Electron if the selected port is already
occupied, so it cannot accidentally attach to another development server. Stop
the process holding the port or choose another port, then rerun the command.

The launcher also allocates an independent Internal Browser bridge address for
each launch and passes it to both Next and Electron. This is required when
Cortex and W3I run together: choosing a different Next port alone does not
identify the owning browser. An occupied bridge port fails startup instead of
silently selecting another address. `bun run verify:electron-launcher` covers
this isolation and bind-failure behavior with real loopback sockets.

The Electron 45 native WebAuthn controller is packaged-macOS-only by design.
Ordinary `electron:dev` reports passkeys unavailable because an unsigned source
window is not signed entitlement proof. Run
`node --test electron/internal-browser-webauthn.test.js` for the hermetic
platform/runtime/API/configuration matrix, idempotent session binding, exact
callback settlement and secret-free logging. A successful test or unsigned app
must never be reported as native passkey support. Production qualification also
requires inspection of the outer app's effective App ID, Team ID, embedded
provisioning profile and WebAuthn entitlement, while helpers must lack
outer-app-only values. Physical packaged proof must complete a same-device
system sheet and cross-device QR ceremony against an authorized relying party.
The managed arbitrary-RP browser entitlement and provisioning/AASA inputs are
external and currently pending.

`Ctrl-C`, launcher `SIGTERM`, and a terminal hangup (`SIGHUP`) use a staged
shutdown. Next and Electron run detached in their own process groups, so only
the launcher receives the hangup; handling it keeps a closed terminal from
leaving them running as orphans. A Node signal listener overrides `nohup`, so
`nohup` no longer keeps the app alive after its terminal closes — start the
launcher in its own session instead (see `AGENTS.md`). The launcher first
resolves and starts the package's native Electron executable directly, signals
only that Electron-main PID, and keeps Next alive while main awaits Local
Concierge host/controller disposal. It must not retain the
`node_modules/.bin/electron` Node shim because that intermediary does not
forward the cleanup signal on macOS. If a development Phone operation owns the
system-audio lease or is still preparing it, disposal makes the one bounded
semantic cleanup attempt, waits for the exact in-flight preparation, and
restores/readbacks the captured defaults before normal Electron quit. The
launcher then reaps Electron's detached renderer/helper group and stops Next;
if main fails to exit, that group kill is delayed until the fixed 150-second
outer grace expires. Repeated signals coalesce and do not create a native retry
or host request. Verify this ordering without starting Electron, Phone, or an
audio device with:

```bash
node --test electron/dev-shutdown.test.js
```

The macOS Phone/Continuity external-handoff and call-audio paths are deliberately
absent from a normal development launch unless this checkout has the exact,
local-only one-command preset below. First verify the normal fail-closed driver,
the compile-gated live rings, browser route, isolated speech policy, and helper
boundary without installing anything:

```bash
bun run verify:local-concierge-call-audio
```

For a controlled physical test on an explicitly authorized local Mac, build the
unsigned development package to an explicit scratch target:

```bash
PKG_PATH=/private/tmp/CortexCallAudioDevelopment.pkg \
bun run build:local-concierge-call-audio-dev-package
```

That command ad-hoc signs the development-live driver and creates the package;
it does not open Installer, write `/Library`, change a device, start Phone, or
restart Core Audio. Inspect the artifact, then explicitly open it in macOS
Installer, approve the system change, and restart the Mac. This is an unsigned
development artifact, not a production installer. Do not install it on a shared,
production, or unapproved machine.

The controlled automated Phone smoke uses the frozen dual-BlackHole profile. It
also requires `SwitchAudioSource` at the fixed Apple Silicon Homebrew path
`/opt/homebrew/bin/SwitchAudioSource` or the fixed Intel Homebrew path
`/usr/local/bin/SwitchAudioSource`; install the `switchaudio-osx` formula before
the smoke if neither exists.

Before starting it, turn Mac Wi-Fi on and place Mac/iPhone on the same LAN.
On the iPhone verify **Settings → Apps → Phone → Calls on Other Devices → Allow
Calls on Other Devices** and this Mac are enabled; on the Mac verify FaceTime's
**Calls from iPhone** setting. The runtime proves only that the Mac Wi-Fi radio
is on—it cannot read or infer those iPhone-side settings. Do not use a direct
number smoke when Phone offers only FaceTime rather than the intended iPhone
cellular relay.

For the proven local macOS setup, add this one value once to the ignored
checkout-local `.env.local` file:

```bash
CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE=macos-phone-blackhole-v1
```

After that, the only daily launch command is:

```bash
bun run electron:dev
```

`electron:dev` accepts that value only on non-production macOS. Before it
spawns either Next or Electron, it invokes the wrapper's fixed prepare mode:
it rejects a parallel development launcher, requires exactly one `BlackHole
2ch` and one `BlackHole 16ch`, requires one fixed `SwitchAudioSource` path, and
builds/revalidates the ignored read-only BlackHole contention guard. It then
injects the frozen root/renderer-bridge/MCP/direct/assisted/automatic Phone, Keypad,
business-Realtime, speech-fallback, FaceTime-quit, and dual-BlackHole Call Audio
gates for only that launch. The existing launcher mints the local host URL,
token, and capability key freshly before Next starts; never put any
`ELECTRON_LOCAL_CONCIERGE_*` value in `.env.local`.

The preset itself neither opens Phone nor creates authority to call; an
explicitly authorized typed turn still owns the only native dial. Omit the
preset and ordinary `electron:dev` remains fully fail-closed. An invalid preset,
non-macOS/production attempt, unavailable `SwitchAudioSource`, ambiguous
inventory, unavailable guard, or concurrent launcher fails before any child is
spawned. Do not replace this with a hand-copied raw flag bundle: that bypasses
the launcher preflight and per-launch credential setup.

The explicit wrapper remains available for an intentional alternate-profile or
operator diagnostic launch:

```bash
bun run electron:dev:local-concierge-macos
```

It applies the same read-only preflight and frozen automatic adapter for the
default profile. The gated Electron adapter—not the shell wrapper—uses the
fixed Phone accessibility program during an explicitly authorized typed call
turn. The wrapper suppresses the checkout-local one-command preset inside its
already-prepared child so an explicit `cortex-driver-v1` wrapper invocation is
not silently replaced by the BlackHole baseline.

The Windows development path is separate and does not change the macOS route.
Use the dedicated launcher:

```powershell
npm run electron:dev:local-concierge-windows-phone-link
```

It enables the reviewed Phone Link handoff, the explicit automatic-dial/UIA
flags, and the `CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` development
profile. Install VoiceMeeter Banana and VB-Cable through the guarded
`scripts/install-local-concierge-windows-call-audio.ps1` flow, or provide an
already-installed development setup. Cortex starts the VoiceMeeter engine,
waits for the Remote API parameter cache to report two consecutive clean
dirty-state polls, sets the fixed VAIO/AUX to B1/B2 assignments, and requires
parameter readback,
and leases/restores the Windows communications defaults around the call. The
exact VoiceMeeter Input/AUX and Out B1/B2 endpoint names must be present;
unrelated endpoints are ignored. The fixed Phone Link UIA path remains a
development experiment: endpoint, bus, and default-device readiness are not
proof of a connected call or bidirectional audio. If the backend was started
outside this launcher, the readiness blocker
`windows_call_audio_profile_not_selected` means the explicit
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` flag was not inherited; the
route is not auto-selected and the call remains fail-closed. Use only a
consenting test target and do not treat the launcher as release qualification.
Windows reports Accessibility as `not_applicable`; the automated readiness
contract accepts that one row without `pass`, but every other automated row
must pass.
Readiness exposes whether the Phone Link dialer is empty, while the dial
boundary itself clears residual digits before entering a target. The reviewed
Phone Link build exposes keypad `InvokePattern` controls that are no-ops, so
the fixed runner focuses the window and sends only bounded digit, backspace,
and Call virtual keys through fixed UIA controls. It waits for each backspace
and digit to appear in the accumulator readback rather than relying on a fixed
sleep. Foreground activation is retried within a bounded timeout: each attempt
temporarily attaches both the current foreground and target Phone Link input
queues, applies bounded `SetActiveWindow`/`SetForegroundWindow` activation with
a targeted `SwitchToThisWindow` fallback, and verifies the exact Phone Link
handle is foreground before proceeding. Fixed controls are re-resolved after
view refreshes, and keyboard focus must read back before any key is sent;
window-activation and control-focus failures are reported separately. The
diagnostics file records bounded Phone Link `state`,
`current_call`, `accumulator_empty`, connection-proof kind, result `code`, and
duration without recording digits or labels. The monitor searches only
top-level windows owned by the fixed `PhoneExperienceHost` process, so a
separate call surface is included. It reports `connected` only for the paired
visible End control and elapsed-time proof; End alone remains `ringing`. When
the main dialer remains open beside that call surface, hangup prioritizes the
live-call window so it resolves the reviewed End control.

`CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL=1` exists because Phone 26 runs
this call as FaceTime Audio and gives its live controls to NotificationCenter,
so Phone never shows a dial transition or End Call control. Diagnostics from a
real answered call recorded `phone_call_transition_unverified` while the
NotificationCenter banner showed the callee and a running timer. With the flag,
the exact single Call `AXPress` is accepted as the dial action; the half-second
post-press redraw check lets muted Realtime attach promptly. Its pre-answer
monitor then reads only the shallow primary NotificationCenter banner instead
of traversing Phone's stale accessibility tree; the banner remains the
observation surface.

The development launcher selects the reviewed Phone 26 Keypad action as the
primary automatic exact-number request. It opens or reuses one reviewed Keypad
surface, but permits target entry only when its fixed number field is empty;
any non-empty field fails closed unchanged. On an empty field it writes only the
leading `+`, presses each remaining E.164 digit through exact Keypad `AXPress`
controls, requires an exact echo, and invokes the semantic Call `AXPress`. It
never searches Contacts or Recents. Set
`CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY=tel` only to diagnose the
separate user-confirmed macOS handoff: a resolved `tel:` request is only
`dial_requested`, not proof that the call connected. Neither strategy retries
the other after an ambiguous request, so cleanup retains the one native
operation instead of risking a duplicate call.

`CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION=1` exists because Phone
builds whose accessibility tree never exposes both live-call signals cannot
reach the native `connected` transition, which keeps the model muted for the
whole call. With it, the listening leg opens at dial and real remote speech on
the exact dialed attempt is accepted as the connection proof; model output
prefers the first-speech acknowledgement, but a five-second renderer-only
output release prevents a missing V3 edge from silencing already-generated
audio. That release never records speech or connection proof; the durable event
records only real remote speech explicitly. Drop the flag to restore strict native-only
proof. When a call still ends `unknown`, read
`local-concierge-call-diagnostics.ndjson` in Electron `userData`: its
`phone_ax_sample` lines show the digit-redacted label shapes Phone actually
exposed while the monitor was looking for the End Call control and timer.

The one-command preset locks this MVP to
`blackhole-dual-development-v1`. The wrapper's unfinished `cortex-driver-v1`
path remains an explicit operator-only development choice and is not on the
physical-smoke critical path. The BlackHole profile fixes Phone microphone to
`BlackHole 2ch`, Phone output to `BlackHole 16ch`, and uses the inverse sides in
Chromium for GPT output and call capture. Do not use one BlackHole device for
both directions, and never package or qualify either BlackHole driver as a
Cortex production artifact.

Before the automated adapter is allowed to probe Phone or enter any target, its
fixed read-only Wi-Fi probe must pass. It invokes only
`/usr/sbin/networksetup -listallhardwareports` and `-getairportpower <exact
enN>`; it neither joins a network nor reads SSID/account/handset data. The fresh
Electron-main Chromium preflight must then print
`[local-concierge-call-media-preflight] phase=ready`. That proof runs only in
the loaded main Cortex renderer. Electron main first snapshots input, normal
default output, and macOS system output, temporarily sets/read-backs exact
input `BlackHole 2ch` plus `BlackHole 16ch` for both output selectors, and
revalidates the renderer. If Chromium has not exposed device labels
yet, the proof opens only `default` with audio processing disabled, requires
one track, re-enumerates while it remains active, and requires its
special `deviceId: "default"` and nonempty group ID to match the unique default
alias and unique real `BlackHole 2ch` row before stopping it. Electron may
render real virtual endpoints with the exact ` (Virtual)` suffix; only bare or
suffixed canonical names are accepted and pseudo-default/partial/duplicate
rows reject. It rejects a mismatched binding, permission failure, or a
still missing/ambiguous device pair. It then opens exact `BlackHole 16ch`
capture with processing disabled and attaches an in-memory analyser. Only after
that exact capture/analyser is live can the zero-argument trusted-top-frame
bridge request Electron main's fixed native system tone through the leased
`BlackHole 16ch` default/system-output route. The renderer creates no source
audio or loopback sink and requires a non-flat capture frame before stopping the
stream. It then selects exact `BlackHole 2ch` on a source-less audio element and
restores that element to the default sink without playback. Any other allowlisted phase (`renderer`, `route`, `devices`,
`permission`, `input`, `output`, `capture`, `signal`, `sink`, or `restore`)
blocks the call before Phone automation or target handling; it is a diagnostic
to fix, never a reason to bypass readiness. The log contains no device ID,
browser error, sample, or level. Main restores and reads back the prior three
selectors before reporting ready; prepare and restore failures are
`phase=route` and `phase=restore`.
The launcher wrapper itself remains read-only and only verifies inventory; the
bounded Electron preflight owns this temporary mutation and restoration. Main
shares that exact route owner with Phone automation, uses a 1,500 ms bound for
each fixed helper command, and keeps the complete automated probe/hangup inside
the controller's 60-second operation envelopes.
The coordinator's ready result is consumed once by the immediately following
dial, avoiding a second capture/Phone-menu probe; after five seconds or one
use, the controller probes again.

For a one-time no-call physical route check, launch the same wrapper with
`CORTEX_LOCAL_CONCIERGE_DEV_CALL_MEDIA_SELF_TEST_ON_LAUNCH=1`. After the loaded
main renderer is ready, Electron runs only the fixed media proof and prints
`[local-concierge-call-media-self-test] phase=<allowlisted phase>`; it does not
open Phone, inspect a target, place a call, or expose media/device details.

Use only a recipient/test number that the operator is authorized to call. To
exercise the automatic development path, from a canonical local CLI session
send one deterministic reviewed English, Vietnamese, French, German, or Spanish
typed message containing exactly one E.164 number, that profile's positive
direct-call wording, and a bounded purpose. That actual user turn is the
one-message authority: the provider receives an empty-schema tool and cannot
replace the number or purpose.
After native readiness succeeds, Electron
captures the input, default-output, and system-output selections in memory,
sets and reads back exact `BlackHole 2ch` input plus `BlackHole 16ch` for both
output selectors, then requires Phone's section-specific
**Use System Setting** checkmarks before entering the target and pressing the
exact Phone Call control. Direct Phone device rows are not clicked. Electron
restores and reads back the prior defaults after natural end, hangup, pre-call
failure/cancellation, or adapter disposal; a restore mismatch fails closed. It
then observes a bounded call surface. Only a snapshot containing both the
semantic End Call control and a live timer may produce exact
`connected_observed` evidence and allow the always-mounted nonvisual supervisor
to start the isolated Realtime route in the background; the route begins muted and unmutes
only after WebRTC connects. The verifier must prove that a Recents
`AXIdentifier=Timestamp` cannot connect or block idle cleanup. **Take over /
stop AI** and **Stop campaign** must
mute/destroy Realtime before semantic Phone hangup/cleanup.
If an accepted voice result and an explicit **Stop campaign** overlap, verify
they share one exact native cleanup and that Stop wins the terminal campaign
state without a second accessibility command.
Quit Cortex normally or stop the launcher with `Ctrl-C`; both paths await the
native host and route restoration before process teardown. Do not use `kill -9`
during a leased call unless accepting manual audio-default recovery.

A supported French, German, or Spanish profile exercises the same automatic
path as English and Vietnamese. Any unsupported, mixed/ambiguous, negative,
declining, broad, or repeated-number command is rejected by the host: it creates
no target or proposal and has no review-panel fallback. The retained `tel:`
handoff endpoints are internal compatibility surfaces, not a user workflow or
evidence for the automatic typed-turn path. If native state is ambiguous,
Realtime does not start, the campaign enters
recovery, no redial occurs, and another call stays blocked until bounded cleanup
observes Phone idle.

Keep proof layers separate. On the manual handoff,
`external_handoff_requested` proves only that Cortex asked macOS to show the
`tel:` call surface. On the optional automatic `tel` diagnostic path,
`dial_requested` likewise proves only a sealed request; only native monitor
evidence can establish a connection. Passing hermetic/native verifiers proves contracts and synthetic
PCM only. Seeing the four devices proves only enumeration. A successful
authorized controlled call is the only evidence for real bidirectional audio
and GPT conversation, and this repository has not yet recorded that physical
proof. Never infer dialing, reachability, connection, echo quality, device-loss
recovery, hangup, recording, signing/notarization, or production readiness from
a source test or visible Phone window.

Production release qualification is a separate credentialed operator flow.
The release workflows install the root dependencies and the nested W3I Hedge
Fund checkout's own frozen lockfile before running its typecheck; local release
rehearsals should do the same. First run the hermetic policy and packaging checks:

```bash
bun run verify:local-concierge-call-audio-release
bun run verify:local-concierge-call-audio-packaged
```

Then follow `native/macos-call-audio-driver/release/README.md` with explicit
matching Developer ID Application/Installer identities, Team ID, release/build
versions, authenticated `notarytool` keychain profile, and private absolute
output directory. `make -C native/macos-call-audio-driver build-release` is the
only production artifact command. It must finish signing with hardened runtime
and secure timestamps, notarization, stapling, Gatekeeper, package signature,
and receipt publication before its output can be supplied to packaging through
`CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR`,
`CORTEX_CALL_AUDIO_RELEASE_VERSION`, and `CORTEX_CALL_AUDIO_TEAM_ID`. Normal
builds omit the package. A packaged clean Mac must still exercise explicit
Installer approval, restart, production doctor, manual Phone selection,
controlled bidirectional call, Stop/device-loss, update, and recovery. No real
signed artifact or controlled-call evidence is currently recorded; reviewed
uninstall remains a shipping gate.

Packaging also requires the universal read-only doctor at
`native/macos-call-audio-doctor/build/cortex-call-audio-doctor`; build/verify it
with its checked-in scripts before `afterPack`. The resulting signed resource
set contains the package, release manifest/digest, and fixed doctor. On a normal
Finder launch it enables only missing product flags; explicitly setting any
flag (including `0`) remains authoritative. The packaged status probe is only
setup guidance—Next's independent full production doctor still authorizes the
Realtime adapter.

Development compilation is written to a port-scoped directory such as
`.next-dev/33000/`, while production builds continue to use `.next/`. This
separation lets parallel dev servers run without sharing route modules and
allows `bun run build` without deleting modules from an active dev server.
Next's required generated type include is kept in an ignored, port-scoped
derived `tsconfig.next-dev-<port>.json` at the project root, so custom ports do
not rewrite the canonical `tsconfig.json` or change `@/` alias resolution. On
Windows, `scripts/electron-dev.js` clears only the selected free port's stale
`cache/` child before launch. Next development uses Turbopack by default;
`CORTEX_DEV_TURBOPACK=0 bun run dev` (or `electron:dev`) selects the explicit
Webpack diagnostic fallback, whose hook disables its filesystem cache. This prevents a long physical UI
run from filling the system drive with cache packs while preserving the
selected port's non-cache outputs, every parallel port tree, and current
macOS/Linux caching behavior.

On Windows the launcher prefers Bun's native `.exe` shim. A trusted `.cmd`
fallback is invoked only through explicit `cmd.exe /d /s /c` argv construction;
the launcher never uses `shell: true`. POSIX keeps the extensionless binary and
process-group behavior.

### Call Assistant add-on

The Store add-on provisions the reviewed call dependencies and applies a narrow
platform-specific access grant. On Windows, setup downloads only the two pinned
official VB-Audio archives, verifies their SHA-256 and Authenticode signatures,
and runs the exact `voicemeeterprosetup.exe` and `VBCABLE_Setup_x64.exe` files
with Windows elevation; the user does not select installer files. The Windows VoiceMeeter/Phone Link
route remains development-only and packaged Windows stays fail-closed. Existing
dependencies are reused, missing dependencies are installed, and a vendor
nonzero exit is accepted only when the expected artifact is present afterward;
the final probe must find both dependencies before the product is marked
installed. In a
packaged macOS build, automatic Phone dialing uses the established production
adapter/doctor and per-call native readiness checks; a production flag alone
must not reject a ready route. Do not use successful Homebrew, vendor install,
guard, restart, or UI checks as physical-call evidence.

If setup repeatedly reports **VB-CABLE missing** after the verified vendor
installer returns, check the detection layout before reinstalling shared audio
drivers. The pinned Pack45 `vbMmeCable64_win10.inf` uses DIRID 13: Windows 10/11
keeps `vbaudio_cable64_win10.sys` (or the ARM64 variant) in its exact package
directory under `System32/DriverStore/FileRepository`. Legacy installs use
`System32/drivers/vbaudio_cable64_win7.sys`. Both the server inventory and
PowerShell pre/post-install checks recognize these layouts. The modern package
must also contain its exact INF and catalog; other VB-Audio products and linked
or incomplete packages do not satisfy it. File presence also requires the exact
present `VBAudioVACWDM` MEDIA device, signed VB-Audio/OEM INF binding and
`VBAudioVACMME` service pointing at that driver. The installer's `-ProbeOnly`
switch is the shared read-only server probe. A legacy SYS/stopped orphaned
service or a staged package without a device is missing, rather than already
installed. Registered/provisioned and normally running driver states are
distinct; failed OS inventory blocks setup. A missing dependency after those
checks remains an installation error. Reboot Windows after a driver install,
as directed by the [vendor](https://vb-audio.com/Cable/), before checking active
audio endpoints.

For changes to the add-on, run:

```bash
bun run verify:call-assistant
bun run verify:local-concierge
bunx tsc --noEmit
git diff --check
```

`verify:call-assistant` includes filesystem fixtures for legacy and modern x64/
ARM64 VB-CABLE packages. On Windows it also runs
`scripts/verify-call-assistant-windows-dependencies.ps1`, which parses the actual
installer, loads only its probe/wrapper functions, and substitutes the process
boundary to verify that a new DriverStore directory and device binding are
discovered after setup. It covers orphaned legacy files/services, unregistered
staged packages, wrong hardware identity, unsigned bindings, provisioned versus
running drivers, duplicate failed devices, and failed Windows inventory. The
live PnP INF/provider/section binding plus the reviewed service binary's valid
signature is authoritative; `Win32_PnPSignedDriver` can lag after setup.
A fixture transport/signature
boundary retains real hash/ZIP checks under the actual child-local native
module-path setup, including rejection of a wrong archive hash.
It never downloads or executes a vendor installer or requests UAC.

The same verifier checks persisted Windows reboot receipts, same-boot Cortex
restarts/Fast Startup, a later full boot, reinstall, failed probes, and legacy
successful-install audit migration. The mounted
`scripts/verify-call-assistant-setup-ui.mjs` fixture exercises the actual Store
notice and its fetch/recheck/Cortex restart controls in a disposable headless
Chromium browser. A physical OS restart is still required to qualify a clean
driver installation; synthetic boot times do not constitute that evidence.

On 2026-10-12, reboot tracking and the mounted setup notice passed a physical
Windows restart using the production boot query and an isolated persisted
receipt. The OS boot changed from `2026-10-05T03:07:12.954Z` to
`2026-10-12T10:29:46.500Z`; the requirement changed from pending to verified,
and the notice displayed **Windows reboot confirmed**, including after a fresh
recheck. The then-current file inventory reported both dependencies; a later
PnP audit found that VB-CABLE was an orphaned legacy file/service, and the
registration probe correctly reported it missing before repair. The prepared post-login
runner was invoked manually after the restart; its JSON result and before/after
screenshots are private runtime evidence under
`.cortex-run/reboot-proof/6397ceaa2efe/`. This proof tested only reboot tracking and
does not qualify a clean vendor installation, the packaged app, or a physical
phone call.

The real repair on that machine then fetched the pinned VB-CABLE archive,
verified its hash and installer signature, and registered Windows package
`oem20.inf` (`vbMmeCable64_win10.inf`, version `3.3.1.7`). The authorized cleanup
removed only the newly created failed duplicate device. A physical post-install
restart at `2026-10-12T11:32:54.500Z` passed against the actual production setup
receipt: its hash, the tested product source hashes, and Git HEAD were unchanged;
the reboot projection became verified with `machineRestartRequired=false`.
Fresh PnP readback confirmed one signed VB-CABLE device and preserved VoiceMeeter,
both with problem code 0. **CABLE Input** and **CABLE Output** are healthy and
parented to that remaining device; Windows refreshed the stereo render label
from its pre-reboot **Speakers** label to **CABLE Input**. The mounted actual
setup notice displayed **Windows reboot confirmed**, including a fresh recheck.
The prepared post-login runner was invoked manually because its startup hook
had not run yet; the temporary hook was removed after verification. Private
JSON and screenshot evidence is retained under `.cortex-run/vb-cable-repair/`.
This qualifies the real driver repair, device/endpoint health and reboot
handling on this machine. A clean-machine packaged install, signed production
Phone Link route, and physical call remain separate, unverified evidence.

If packaging inputs change, run a standalone build followed by
`node electron/copy-assets.mjs`; the output must contain only the shared grant
JSON and the regular BlackHole guard `build.sh`/`main.c` below
`.next/standalone/call-assistant-assets/`. A release build must then exercise the
existing before-signing `afterPack` assertions. A clean packaged install/restart
and controlled physical call remain the release evidence for changes to the
automatic route.

### CapForge developer demo (removed)

The unpackaged CapForge demo launcher, Vite config, index template, both smoke
scripts, and `demo:capforge` / `verify:capforge-demo` were removed from this
repository as part of the CapForge externalization
(`plans/capforge-externalization/README.md`): demo ownership moves to the
`cortex-app-capforge` app repo. The App Store install path is unaffected.
### Production-like builds

`bun run verify:next-tracing` exercises the pinned Next/NFT tracer with a
runtime-path fixture, a real import, and a bounded asset directory. The
`electron/next-tracing-policy.js` guard rejects inferred checkout-wide asset
globs before expansion in both webpack tracing and final standalone tracing.
Next 15 applies ordinary `outputFileTracingExcludes` too late for the webpack
pass; without the early guard, dynamic runtime paths can scan `.git`, graph
caches, vaults and add-on trees until Node exhausts its heap. The guard preserves
normal imports and bounded asset globs; runtime scripts remain explicitly
owned by `electron/copy-assets.mjs`. A changed Next plugin hook fails the build
with an actionable error rather than silently losing the guard. Local macOS
releases retain their existing 6 GiB heap default.

```bash
bun run build
bun run dist:dir
```

Tools launched inside packaged Cortex can inherit Next's serialized standalone
configuration. For a source build in that environment, use
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG bun run build`; otherwise Next can fail
before compilation with `generate is not a function`. The mounted renderer
verifier's React Profiler assertions require development React: use
`NODE_ENV=development bun run verify:session-transcript-renderer` if the host
has exported `NODE_ENV=production`.

`dist` and `dist:dir` generate a minimal `.next/electron-app` runtime manifest before Electron Builder runs. Add new Electron package imports to `electron/write-app-manifest.mjs`; generation fails on unlisted static or unreviewed dynamic imports. Electron source files that require repository-owned CommonJS modules outside `electron/` must also list those runtime files explicitly in `electron-builder.config.cjs`; `electron/product-profile.test.js` guards the packaged product port policy dependency. The post-pack boundary omits per-route NFT deploy traces from the generated app
copy after materialization (18 MiB in the W3I check), preserving the source
traces, runtime manifests and W3I inventory. Startup verification also renders
the workspace page. After packaging, run `bun run verify:bundle-budget` on either a macOS `.app` or Windows `win-unpacked` output to check bundle contents and native runtime loading (through the executable when the host can run the target architecture) while reporting ASAR, unpacked and standalone sizes without hard limits. `bun run bench:session-memory --standalone <directory> --json <file>` benchmarks the production server on port 3197 with Node 22 and isolated temporary state. The release workflow runs architecture, bundle-content and packaged native/startup gates after each build.

`bun run bench:chat-lock` measures disposable session/project vault create,
unlock, lock and restore phases without reading user transcripts.
`bun run bench:chat-lock-graph --docs 1600` measures exact targeted Knowledge
Graph removal at a representative note count. Compare runs sequentially on the
same machine; parallel runs intentionally measure disk contention instead.

`bench:ui-requests` measures read-only renderer network/React commits with the
production standalone and an owned browser profile. Use Node 22 (or set
`CORTEX_BENCH_NODE` to its absolute executable); `--scenario`, `--label`,
`--selection` and `--json` pin the workload and raw results. `--url` attaches to
an existing target without restarting it. External append uses a copied Codex
fixture under OS temp and checks the server-resolved file before writing; an
attached dev fixture also requires an empty owned `cortex-ui-bench-fixture-*`
root and the existing catalog test-root environment. Results and source-map
attribution live in `docs/audits/ui-perf/`. `verify:session-catalog-etag` and `verify:session-catalog-conditional` cover catalog validators and mounted no-change sharing. Run `verify:session-catalog-freshness` with Node 22 and a current standalone for a real temporary-home sidebar deadline. `verify:session-runtime-etag` checks runtime validators; `verify:session-runtime-approval` mounts actual approval, reattach and usage wait hooks, including the ≤1.5 s approval deadline, cadence and cancellation proofs. Run `verify:session-page-etag` for
page validators and `bun scripts/verify-session-transcript-renderer.mjs
--page-etag-only` for mounted Bridge/Panel 304 and epoch behavior. The complete
renderer verifier includes this proof and retains all previous assertions.

`bun run verify:new-session-view-isolation` checks the production owner helper,
the renderer send single-flight gate, and a focused mounted `ChatShell`
transition from old history/live tail to a fresh draft and canonical adoption.
Add `--reduced-motion` to the underlying renderer command when changing its
transcript remount/reset behavior.


`build` verifies the Next application. `dist:dir` creates an unpacked Electron application after a standalone Next build; use `bun run dist` for distributable artifacts. Release orchestration sets `APP_PRODUCT_ID=cortex|w3i`; `electron-builder.config.cjs` derives package identity and artifact names from the selected profile, and `afterPack` bakes that profile into resources. The standalone build trace explicitly includes Next's runtime-loaded incremental-cache implementation and both the standalone-copy and `afterPack` boundaries assert it exists; this prevents Electron from opening a black window when its local Next server cannot start. The session-transcript worker is additionally asserted as a byte-identical regular ESM asset at each boundary; run its unpacked verifier through Electron's executable after `dist:dir`, not the checkout's Node. Before signing, the `afterPack` hook materializes Bun-generated standalone symlinks that still point into the source checkout, because macOS rejects external or absolute destinations inside a signed bundle; portable relative links contained by the app remain links. A link resolving outside both the app and source checkout stops packaging instead of copying arbitrary host data. The path-aware standalone state policy is asserted again after materialization, so a traced symlink cannot reintroduce local agent settings/worktrees, Accountant data, credentials, or other runtime state. Every boundary also checks the standalone root against `STANDALONE_ROOT_ALLOWLIST` and fails on any unreviewed top-level entry: local releases build in the working checkout, where `STATE_DIR` is the repository root, so a Next file-tracing wildcard can otherwise ship conversation state (cortex-v1.0.147 through v1.0.160 shipped `session-forks/` this way). A new state path under `STATE_DIR` must be added to the policy's forbidden roots; `electron/standalone-state-policy.test.js` fails until it is. Avoid `path.resolve()` or other path calls on a template like `` path.join(importedDir, `${name}.json`) `` in server code: the tracer cannot evaluate the imported directory and anchors the wildcard at the checkout root. The build deliberately excludes Pocket's large weights. App release workflows never package the weights; the verified `Pocket-English-model.tar.gz` lives in its own immutable `thisiscortex/pocket-tts-model-weight-dist` GitHub Release. Use `scripts/provision-pocket-model.mjs` with an authorized `HF_TOKEN` only when publishing a new dedicated model release. Production outputs go to `.next/` and `dist-electron/`; development output goes to `.next-dev/`. These generated directories must not be edited or committed as source.

Before integrating `main` into `w3i-main`, fetch `origin/main` and run
`bun run verify:main-merge-readiness`. The command is read-only: it prints the
common-base file intersection and fails when `git merge-tree --write-tree`
finds a conflict. Routine integration uses a merge commit, not a rebase.

`clean`, `dist` and `dist:dir` refuse to replace a macOS app currently running
from this checkout's `dist-electron/`. Rebuilding underneath that process removes
the standalone Next child's current working directory and leaves the open app
returning `ENOENT ... uv_cwd`; close the unpacked app and rerun the command.

`afterPack` also downloads or reuses the cached official Node 24.22.2 archive
for the exact target architecture, verifies its source-pinned SHA-256, extracts
it with contained links, and writes the Node/npm/npx manifest under
`Resources/appstore-node/` before signing. `CORTEX_APPSTORE_NODE_ARCHIVE`
provides a pre-fetched offline archive but never bypasses the digest.

macOS and Windows production Next builds use Turbopack by default through
`scripts/next-build-low-memory.mjs`; passing `--webpack` remains an explicit
diagnostic fallback. The wrapper consumes that compatibility flag because the
pinned Next 15 CLI selects Webpack by receiving no bundler flag. On the measured
Windows checkout, a clean 8 GiB-heap Turbopack compile completed in 36.2 seconds
instead of the successful webpack
baseline's 33.6 minutes; the complete standalone command, including safety
verifiers, tracing, Debug IDs and asset checks, completed in 2 minutes 55.6
seconds with the existing 8 GiB heap limit and a 4.2 GiB peak across Node
processes. Do not treat these build numbers as release qualification: the packaged gates in
`docs/RELEASE.md` remain mandatory.
On the same Windows qualification checkout, a later clean `dist:dir` completed
in 278.1 seconds (48 seconds in Next compilation), including the standalone
verifiers, trace pruning, Debug-ID injection, asset copy, native rebuild,
Electron packaging and signing hooks.

On the Apple Silicon macOS qualification checkout, clean Turbopack compiles
completed in 23–24 seconds. The explicit Webpack fallback completed in 6.6
minutes with the release 8 GiB heap. Before static-resource signing was pruned,
the signed arm64+x64 packaging phase took 501 seconds and the complete directory
build took 649.7 seconds. With the reviewed sign-ignore policy, packaging took
111 seconds and the complete build—including architecture, bundle,
native-module and launch smokes—took 261.8 seconds. The complete Turbopack build
peaked at about 5.4 GiB RSS. These local measurements demonstrate the intended
build path; they do not replace release notarization or physical Intel
qualification.

Packaged renderer verification accepts both webpack's nested
`static/chunks/app` layout and Turbopack's flat `static/chunks` layout, then
applies the same recursive Git Review byte-contract checks to either output.

macOS and Windows production Next builds also enable `experimental.webpackMemoryOptimizations` and
`experimental.webpackBuildWorker`. Cortex's large server/client graph and hidden
source maps make webpack's default representation expensive; Next's built-in
optimization interns duplicate strings and purges the shared input filesystem
after compilation. The build worker moves webpack compilation out of the Next
orchestrator, allowing the parent process to release its graph. It does not split
each compiler into an independent heap or replace appropriate release-machine
heap sizing. Neither setting changes the standalone, source-map or tracing
contracts. `verify:next-output-isolation` pins both settings. A lower heap is not
proof by itself: release qualification must still measure the exact Windows
build with Docker and other large workloads quiesced, then run the unchanged
packaged gates.

Server minification is disabled for the Windows desktop archive. Keeping the server
unminified avoids a whole-program transformed copy of the server graph while
private source maps are generated; runtime semantics stay unchanged. Production
maps retain module, source-file and line mappings but omit embedded source
content and column mappings on Windows to bound its compiler graph. Sentry retains
file/line symbolication while source context and column precision are unavailable.
Sentry's bundler asset rewriting is disabled for desktop Turbopack builds.
Immediately after Next exits, `scripts/observability/inject-source-map-debug-ids.mjs` injects Debug
IDs into `.next/server` and `.next/static`, mirrors the exact injected server
bytes into the standalone subset, validates every packaged server ID against the
original, and leaves the later upload step read-only. Mirroring is required
because two independent Sentry CLI injection passes assign different IDs even
when their input files were identical.

The explicit Windows webpack fallback externalizes the Node-side
Sentry/OpenTelemetry runtime packages while keeping `@sentry/nextjs` bundled.
Those packages otherwise expand to more than one thousand repeated modules
across its App Router route entries. Default desktop Turbopack keeps the existing
package graph; this avoids a Turbopack version-mismatch externalization warning.

The standalone policy rejects generated runtime/index trees and local build
caches from packaged output, including `.next/cache/`, `.next-dev/`, `.cortex-run/`, `.archmap/`,
`.gitnexus/`, `core/target/` and ignored app checkouts such as
`addons/w3i-hedge-fund/`. Next can still enumerate a dynamic trace wildcard
before applying those exclusions. In a long-lived checkout these trees can hold
tens of thousands of files and add several GiB of heap without changing the
packaged application.

`build:standalone` also moves the largest trace-only trees atomically to a
same-volume sibling stash while `next build` runs, then restores them on success
or failure. It moves only generated development output, indexes, build targets,
ignored app checkouts and REA verifier scratch directories; persistent Cortex
state and release locks remain in place. A later build restores an interrupted
stale stash before starting, while a live stash blocks concurrent builds. Never
delete a `.claude-sessions.next-trace-stash-*` sibling manually: it contains the
original generated state until restoration completes.

If a running dev server recreates `.next-dev/` during the build, restoration
keeps the active directory and moves the stashed copy to a unique
`.<checkout>.next-dev-preserved-<uuid>` sibling, logging its location. It does
not merge or overwrite either tree, and the preserved copy is outside both
file tracing and automatic stale-stash recovery. This also handles interrupted
build recovery. Divergent recreations of other stashed paths still stop the
build and preserve the stash for inspection.

The managed optional `scripts/computer-mcp/.venv` is also stashed and restored.
Its Python symlinks may resolve outside the repository, which Turbopack rejects
during tracing; it is runtime-provisioned state, not packaged source.

The standalone trace also excludes `scripts/**` and `addons/**` from every
route. On desktop Turbopack, `scripts/next-turbopack-adapter.cjs` additionally
prunes each generated trace to reviewed standalone roots before Next copies it;
the wrapper then removes direct Next copies such as `.env` immediately after the
build. `electron/copy-assets.mjs` replaces broad script/add-on traces with
reviewed copy policies and asserts the required runtime assets are present. The
adapter also aliases `node:` built-ins to their equivalent bare names so dynamic
external chunk filenames remain portable.

`scripts/next-build-low-memory.mjs` also scrubs inherited packaged Next runtime
configuration before spawning the source build. A build launched from inside
Cortex must not reuse `__NEXT_PRIVATE_STANDALONE_CONFIG` from the running
packaged server; the explicit `--webpack` fallback also drops inherited
Turbopack selectors.

The mounted session-transcript renderer verifier similarly forces
`NODE_ENV=development`. Packaged Cortex launches inherit `production`, where
React intentionally disables Profiler callbacks even though the tested DOM
updates still render; commit-isolation assertions therefore require the
development React build regardless of the shell that started the verifier.

For an unpacked local macOS build with `CSC_IDENTITY_AUTO_DISCOVERY=false`,
`dist:dir` finishes with `scripts/sign-macos-local-adhoc.mjs`. It preserves the
normal Electron helper entitlements, adds local library-validation allowance,
removes individual signatures from the reviewed static-resource allowlist, and
gives only the packaged AXe subprocess the same local allowance so its reviewed
ad-hoc-signed frameworks can load, then reseals the framework/app with an ad-hoc
hardened-runtime signature. The signer resolves the active product profile, so
W3I uses its own app path, executable, helper names and entitlements while
static assets are excluded before signing. Developer
ID release signing remains owned exclusively by the release scripts.

The Windows release build disables webpack's production filesystem cache. A
cold Cortex build otherwise creates an approximately 2 GiB cache pack and keeps
its serialization graph beside the compiler graph; exact-tag release builds do
not benefit enough from a later incremental rebuild to justify that peak. macOS
keeps the existing filesystem-cache behavior. Once Sentry Debug-ID rewriting is
outside webpack, the Windows wrapper defaults `NEXT_WEBPACK_PARALLELISM` to `32`
to maximize throughput without restoring the removed asset-rewrite peak. An
explicit override remains authoritative; non-Windows builds retain Next's
existing cache and parallelism behavior.

### Dual macOS build and Intel release gates

`bun run dist:dir:both` builds Next once, prepares locked arm64/x64 dependencies
in `.next/target-modules`, then packages and signs both architectures at the
same time, each from its own `.next/electron-app-<arch>` staging directory
(`CORTEX_MACOS_PARALLEL_PACKAGING=0` packages them one after another). The
architecture, bundle-content and launch checks still run per app; the launch
smokes run one at a time after packaging, because the Rosetta x64 smoke timed
out while competing with signing. `node
scripts/build-macos-architectures.mjs --arch arm64|x64` packages one architecture
for debugging; `release-macos-local.sh <tag> --arch arm64|x64` never publishes a
single-arch debug result. Default local/Builder releases require both.

The macOS signer ignores only the reviewed non-executable resource extensions
declared by `electron-builder.config.cjs`. Electron's signer otherwise treats
binary-looking locale packs, images, fonts, model weights and WebAssembly as
individual code and timestamps them one by one; the final app signature already
seals those bytes. `afterPack` removes accidental executable bits from exactly
that static allowlist. `verify-macho-arch` rebuilds the ignore match set for
every bundle, rejects ignored Mach-O/native containers or executable files,
samples every ignored extension for an accidental individual signature, and
runs strict deep signature verification when the app is signed.

Run `bun run verify:intel-mac`, then `node scripts/verify-macho-arch.mjs
<app> <arch>` and `node scripts/verify-bundle-budget.mjs <app> --arch <arch>`.
`node scripts/verify-macos-app-smoke.mjs <app> <arch>` loads PTY/sharp under the
packaged Electron ABI, uses a marked temporary `CORTEX_MACOS_RELEASE_SMOKE_DIR` to isolate appData,
launches its own app/state/port and checks About, then
allows managed Node/npm probes and the first workspace render up to three
minutes under Rosetta, and reaps
only its own process group. An Intel host can only statically verify
arm64; Apple Silicon needs Rosetta for the x64 native/startup probes. This does
not prove Intel hardware performance, TCC permissions or provider auth.

CI uses native `macos-15`/`macos-15-intel` runners, Node 22, Bun 1.3.14 and an
8 GB Next heap. `smoke-intel` installs the local release assets and exercises
the packaged path before either repo is published. Support is generated once
and checked to contain no Mach-O. Both zips must exist before upload; private
source then public distribution releases are staged as drafts, uploaded fully,
then made visible as prereleases until the maintainer sets repository variable
`INTEL_MAC_RELEASE_QUALIFIED=true` after physical acceptance. Subsequent tag
releases are stable but retain every dual-architecture/smoke gate. Existing published tags must not be retried
in place. Promote the first Intel prerelease after the physical tester guide
passes; keep the two-architecture gate for future stable releases.

The macOS SDK and the linker must come from the same toolchain. The macOS 27
SDK declares an `arm64e.x1` target that older linkers reject (`tapi error:
malformed file … unknown architecture`), so Xcode 26.5's `ld` cannot link
against the Command Line Tools 27 SDK. Use one matched pair: for SDK 27 set
`DEVELOPER_DIR=/Library/Developer/CommandLineTools` (Command Line Tools 27,
`ld-27037`) and leave `SDKROOT` unset; Xcode 26.5 with its own 26.5 SDK also
works. Both build, launch-smoke and notarize arm64 and x64. The Command Line
Tools 27 Swift toolchain no longer ships x86_64 slices of the
`libswiftCompatibility56`/`libswiftCompatibilityConcurrency` back-deploy shims,
so `build-installer.sh` compiles the installer with
`-runtime-compatibility-version none`; it uses no Swift concurrency, so the
shims only added unused task-API overrides. Do not hardcode an SDK path in
production scripts.

`verify-intel-voice.yml` is a manually dispatched Intel-only qualification of
Whisper packages, model and daemon readiness using Python 3.12. It avoids a
full Next/Electron rebuild when checking speech dependency compatibility.
The ordinary installer retains nonfatal speech failure; this dedicated check
requires the Whisper marker and exact Intel wheel family to pass.

### Installer support verification

Both release workflows invoke `bun run verify:support-bundle` and
`node scripts/build-support-bundle.mjs support.tar.gz`. The builder stages
tracked inputs and required generated transcript artifacts, reuses
`electron/copy-assets-policy.js` for script exclusions (including Pocket
weights), generates the minimal Core manifest/normalized Bun lock, and bundles
`scripts/migrate-legacy-voice.ts` plus its domain module into the Node-only
`scripts/migrate-legacy-voice-runtime.mjs` used by both platform installers.
MCP
entrypoint discovery requires an actual `server.mjs`; UI-only harness folders
with an `-mcp` suffix are not runtime servers. The
verifier extracts an actual temporary archive, checks required files and
exclusions, enforces `SUPPORT_BUNDLE_BUDGET_BYTES` (20 MiB; the runtime Jarvis
clone prevents a 5 MB archive), and exercises only extracted installer download
and setup-dependency blocks in temporary directories. It never runs setup or
the installer as a whole. macOS downloads app/support concurrently through the
existing `dl` function and waits for both transfers before extraction or failure.

For an isolated dependency proof, build with a temporary stage path as the
second argument, install there with `bun install --production --frozen-lockfile`,
then run `node scripts/verify-support-bundle.mjs --runtime-root <stage>`.
This syntax/resolution check does not start bots, MCP servers or native input
hooks. Core support contains no messenger/browser dependencies. Compare
`du -sk <stage>/node_modules` with the baseline. The shared support verifier now
also exercises staged upgrade, reclamation, failed-install preservation,
interrupted activation/stale-stage recovery and lock/symlink/source guards.
Existing Python/browser caches are
preserved. Release stages strip declaration files, JS/CSS source maps and the
known fluent-ffmpeg coverage report, then validate imports again before swapping;
this leaves runtime code/data/licenses intact but removes TypeScript-source stack
locations for dependencies whose maps are stripped. Source checkouts retain all
development files. Clean install,
upgrade/config preservation, Chromium/WhatsApp login, computer-control native
loading and Windows packaging remain real-machine release checks.

`bun run verify:session-memory-streaming` checks exact JSON bytes, UTF-8/escape
seams, giant fields, cache boundaries, descriptor-source/full-parser equivalence
and stream cancellation. The existing native worker-host verifier additionally
checks idle retirement/restart, including a cancelled navigation and queued job.
Measure legacy full GETs and the mounted page path separately. Include
the live child process when reporting working-set peaks; a settled parent alone
does not measure peak concurrent memory. Warm hits must retain their latency and
conditional requests must avoid source bytes/normalization.

### REA App Store add-on checks

The sibling `cortex-app-rea` owns `npm test`, `npm run verify:mcp`,
`npm run release:package`, and `npm run verify:appstore`. The last command uses
the real `npm-pin` engine, install adapter, two MCP connections, session/provider
filters, deterministic archive and uninstall in scratch roots. Core changes run
`bun run verify:appstore-session-mcp`, `bun run verify:appstore-api-version`,
`bun run verify:session-settings`, system-prompt/provider regressions, typecheck
and build. Computer Use must confirm REA is off by default, toggles on in a
Claude/Codex/Meta/Local draft or existing session, and is absent for an
unqualified provider. This does not replace a packaged Electron provider turn
or real Hopper/Ghidra/IDA proof.

### Native notification checks

macOS development launchers compile the small in-process notification permission
adapter automatically; a manual `electron .` launch should first run
`bun run build:notification-permission`. The build needs a selectable Xcode
macOS SDK and Node-API headers (node-gyp downloads headers when absent). Both
native development helpers select `xcrun --sdk macosx` and pass that SDK's
explicit sysroot, so Xcode 26 and Xcode 27 each use their matching compiler/SDK
instead of a mismatched CommandLineTools SDK symlink. `afterPack`
builds the selected architecture into `Resources/notification-permission.node`
before signing. Generated development binaries stay ignored. A Next build alone
does not certify native notification delivery.

Windows startup explicitly uses the selected product's `appId` as its AUMID;
the installer stamps its Start Menu/Desktop shortcuts and registers the per-user
display name, and packaged startup repairs missing Start Menu identity. The
WinRT permission query receives that same identity. Plain desktop apps need a
first toast before reading `Setting` ([Microsoft's compatibility adapter](https://github.com/CommunityToolkit/WindowsCommunityToolkit/blob/main/Microsoft.Toolkit.Uwp.Notifications/Toasts/Compat/ToastNotifierCompat.cs)).
Only explicit Allow initializes it with a silent, popup-suppressed probe that
is immediately removed. `bun run verify:windows-notification-registration`
uses a nonce-named temporary app identity and real Electron Shell/WinRT to prove
the missing-setting HRESULT, shortcut repair, passive-versus-Allow boundary,
probe removal, and later status readback. It cleans up only its own shortcut and
registry entries, without changing notification preferences. The runtime proof
can also run against a packaged adapter with
`node scripts/verify-windows-notification-registration.cjs <absolute-path-to-app.asar>`.
The unit suite checks all SDK denials and macOS passive behavior. Actual Windows Settings
revocation, user-visible delivery/click behavior and signed macOS authorization
remain packaged smoke tests (see [Electron platform requirements](https://www.electronjs.org/docs/latest/tutorial/notifications#windows)).
The updated installer alone cannot fix an old app's permission query: release
the app ZIP containing the native adapter fix alongside the rebuilt installer.

The mounted transcript verifier also covers popup completion between discovery
polls, observed auth errors, canonical/live deduplication, composer containment
at all font scales, and permission onboarding plus Settings recovery after
Not now. It also checks delayed approval focus and retry after a failed saved-history read. Fixture proof is separate from packaged OS permission/delivery tests.

### Windows release qualification

#### App Store installation qualification (2026-10-12)

The 44-listing installation audit of installed Cortex 1.0.169 was followed by
real App Store retries in the coordinated source Electron host on Windows x64,
using Node 22.23.3 and the source project's pinned Bun 1.3.14. Eight previously
failing host installs succeeded: GitNexus, Office Preview, Crucix, OpenMontage,
Chrome DevTools MCP, Travel Flights, Dopamine and Cortex Builder. This brought
the local installed flag count to 27; the count is not proof of every app's
account-dependent functionality. Builder's interrupted source tree was retained
in a separate backup before preparing its new checkout. Its source UI reported
Ready. AI Trader opened the login screen on two source-host launches, and the
real Chromium regression verified distinct field labels and a responsive timer.
Crucix opened its native dashboard and completed a data sweep. OpenMontage's
installed Python tool discovery completed; optional API/GPU/HyperFrames setup
remained outside the required installation result.

GitNexus, Office Preview and Travel Flights answered MCP initialize/tools-list
requests. Meetily 0.1.4, MarkItDown 0.1.0 and Video Use 0.2.1 were repaired in
separate owner-source fixtures and passed the real engine's installation,
managed health and uninstall ladder. These proofs use `local-checkout` trust;
the fixes need owner releases and signed registry publication before the normal
Store packages are repaired. Cached signed packages and production receipts
were not rewritten. Account login, trading, messaging, publishing, microphone
recording and physical calls were not tested. Unsupported platform artifacts and
the Book to Skill/I Have ADHD hosted authorization 404s remain blockers.

Use `verify:windows-appstore-install` for actual native npm/literal argv/LF
checkout proof, `verify:windows-appstore-service-stop` for a live identity-probe
outage followed by verified exit and directory removal, and
`verify:ai-trader-page-bridge` for the hidden Chromium fixture. The service test
is compiled with Bun and executed by Node, matching the production host runtime.
Run shared engine/npm-strategy tests with Node 22 and a TypeScript loader when
qualifying Windows: direct Bun 1.3.14 execution currently fails its named-pipe
listen fixtures. Both shared tests passed under Node 22. The broader Builder
verifier retains its unrelated POSIX mode assertion failure on Windows, and the
CRM verifier retains its existing Grok MCP queue source assertion failure;
neither gate was weakened. CRM's real Store retry now reports macOS-only before
its cleanup runs. Local detailed evidence and reviewable owner patches live in
ignored `.cortex-run/appstore-windows-fix/`. This is source-host proof, not a
signed packaged release qualification.

The subsequent compatibility pass limits LF checkout configuration, replacement
removal retries, stricter process-exit handling, Builder checkout detection,
Python encoding overrides and associated-label lookup to Windows. macOS keeps
the pre-fix commands and behavior. `verify:appstore-platform-isolation` compares
macOS fetch, replacement, checkout, npm, shutdown, Chrome probe, Dopamine and
Builder contracts with source commit `0376345e`; the separate Chromium platform
fixture compares macOS label behavior and exercises the Windows branch. The
owner-patch parity fixture additionally preserves Meetily directory durability,
MarkItDown environment and Video Use spawn options on macOS. Physical macOS
testing was not available. Callbot is outside this repair;
the existing macOS-only runtime restrictions remain enforced. Evidence for this
pass is under ignored `.cortex-run/appstore-windows-macos-isolation/`.
On 2026-10-13, the final Node 22 production build, typecheck, shared engine/npm
tests, Windows native command/shutdown proofs and both Chromium fixtures passed.
The three owner patches apply to the cached original packages; local MarkItDown
and Video Use retries passed installation and uninstall after platform isolation.
Fixture profiles are removed by a Node parent after Electron exits, avoiding a
Windows profile-lock error during `will-quit`. No fixture process remained.
The local GitNexus index refresh has a separate `Property.property_fts` UTF-8
failure; its repair attempt also failed. Symbol lookups from that refreshed
index are incomplete, so source callers and the frozen parity fixtures supplied
the final scope checks. This is an indexing-tool limitation, not a passing gate.

The 2026-10-13 continuation traced the two authorization 404s to GitHub repository
transfers: the old signed API asset URLs return 301 to numeric repository URLs,
and dropping the source token at that hop produces 404. The Windows downloader
now retains it only for one first-hop permanent redirect to the identical asset
on the same HTTPS GitHub API origin. `verify:windows-appstore-download` covers
the transfer, unsafe path/asset/query/status variants, later redirects, token
removal at storage, and unchanged macOS/Linux behavior. Live signed-registry
resolution returned both original archive hashes. I Have ADHD 0.1.0 passed
isolated production-engine installation and uninstall with `registry` trust.
Book to Skill 0.1.0 now reaches its actual `darwin-arm64` artifact restriction;
Windows installation remains unsupported and its fixture cleanup passed.

The three app-owned repairs are now reviewable in
`release/appstore-windows-fixes/`, with source versions and before/after hashes.
`node scripts/verify-appstore-windows-owner-patches.cjs --packages-root <cache>`
applies them only to owned temporary copies and checks exact results and syntax.
It disables Git autocrlf for that child invocation, keeping the delivered LF
bytes independent of the user's Git settings. Cached signed packages and
installed app trees are never rewritten by this verifier. These owner patches
still require fresh app releases before normal Store installation is repaired.
All three patched archives also passed actual loopback download, ephemeral-key
signature and archive/hash validation, production-engine installation, managed
health and uninstall. The fixture keeps its cache, app/native/provider/model
roots isolated and does not publish or alter the production registry. Detailed
results live in `.cortex-run/appstore-windows-fix/owner-archive-tests/`.
I Have ADHD additionally completed the normal Store API install on the source
host with the original published archive hash and a `registry` receipt.
The download verifier compares macOS request URLs, redirect mode and headers
against actual source commit `0376345e`, in addition to its Windows cases.
The continuation's full production build did not complete: Webpack reported
`ENOSPC` while writing its cache, then the shell reported insufficient disk
space for the build log. This is not a passing build of the follow-up patch.
The earlier successful build above predates this downloader change. Repeat the
full build after freeing disk space. The separate source-host window and its
owned Next/Electron tree were closed; all owner-archive test services exited.
The first visible Store retest was blocked because a notification-permission
prompt required user action. Normal API installation proof is recorded above.
Automatic approval review rejected deletion of the owned `.next-dev/4310`
generated cache with `blocked by policy`, so that cache was left intact.
The final Node 22 typecheck and `git diff --check` passed. Cleanup readback found
no test host or owner-archive processes and no listener on the test port 4310.
Current HEAD and the user's `version.json` bytes were preserved; this
continuation made no commits or pushes.

After the user dismissed the prompt, the resumed Computer Use retest confirmed
I Have ADHD's visible Manage details show Installed 0.1.0 after a host relaunch.
Book to Skill's actual Store install retry downloaded its package and displayed
the `win32-x64` / `darwin-arm64` artifact restriction instead of the authorization
404. AI Trader was activated through its normal native install disclosure in
the isolated Electron profile, then opened its Login screen with distinct
account/public-address and API-wallet-private-key labels. It did not remain on
Loading. No credentials were entered and no trading was performed. The AI
Trader window and isolated Cortex host were closed through Computer Use; its
Next/Electron launcher exited cleanly. UI text evidence is saved under
`.cortex-run/appstore-windows-continue/ui-*.txt`. The owner patches still need
releases.

The 2026-10-13 pre-push check exported the exact staged tree, excluding the
user's separate `version.json` change, after incorporating remote commit
`d59fb5db` without switching the detached checkout. Node 22 typecheck, shared
engine/npm tests, native Windows install/download/shutdown proofs, both Chromium
fixtures, host/owner macOS contract comparisons, owner patch/hash checks and
Chrome DevTools/Dopamine/Crucix/private-artifact verifiers passed. The complete
Next production build also passed. Its verification process disabled only
Webpack's filesystem cache to fit the available disk space; production source
and configuration were unchanged. Next's standard generated type declarations
were prepared in the exported tree before standalone typechecking. Detailed
results are under ignored `.cortex-run/appstore-windows-prepush/`. Test processes
exited and the Store test port was closed. Physical macOS testing was not
available, and the unrelated Builder/CRM/GitNexus limitations above remain.

#### Published app-owned Windows repairs (2026-10-13)

The earlier pending owner-release steps are now complete for Meetily 0.1.5
(`thisiscortex/cortex-app-meetily`, `c015ac94`), MarkItDown 0.1.2
(`thisiscortex/cortex-markitdown`, `c8d4c5c1`) and Video Use 0.2.2
(`thisiscortex/cortex-app-video-use`, `4b073e37`). Each existing owner `main`
was updated without creating or switching a local Git branch/worktree. All
published archive file blobs match their exact source commits; uploaded sizes
and GitHub SHA-256 digests also match. Video Use was packaged from a plain
committed-file input tree, excluding test-generated Python bytecode.

The real production signed registry, using its built-in unchanged trust key
and the normal hosted subscribed source-token path, resolved all three new
versions and exact published archive hashes:

| App | Archive bytes | SHA-256 | MCP tools |
| --- | --- | --- | --- |
| Meetily 0.1.5 | 102398 | 14f81d7adc8bd60f35f38d94c26b1a2027705ac99757b44c3585f49a39282703 | 10 |
| MarkItDown 0.1.2 | 63282 | 803ca6850fd3754af828aa3ced514e20f5a63fccdd6b09e1d5294c4cf0e4b053 | 2 |
| Video Use 0.2.2 | 60524 | 1d3fa4321d934df4add3e836f2356b0847151fc2d887ce6d0fac15fce80c208c | 9 |

Windows install/managed health, MCP status/tools, skill registration and
uninstall all passed with `registry` receipts in isolated app/data/provider/model
roots. Their test services and MCP processes exited, and registrations were
withdrawn. Owner suites and the exact archive/test-key registry ladder passed
before publication. Meetily's suite passed 147 tests plus six MCP checks;
MarkItDown exercised real document formats, archive upgrades, signature rejection
and conversion cancellation/removal. Video Use passed Python, SDK MCP and
Settings checks, with the POSIX file-mode test skipped on Windows. That skip
does not qualify Windows ACLs. No account credentials or API keys were supplied
for real transcription, microphone recording or provider turns.

Additional Meetily Windows repairs preserve atomic file durability and use
bounded replacement-lock retries, Windows-safe transcript revision directories,
proper root/export containment and MCP endpoint validation. MarkItDown's new
release retains its pre-existing unreleased 0.1.1 parser/process hardening.
Video Use preserves literal npm/npx arguments and sets both Python UTF-8 modes
on Windows. Function contracts were compared with each owner's pre-change
`main`; macOS branches, platform restrictions and native tiers remain unchanged.
Physical macOS verification was unavailable. Meetily R0 remains native-free;
R1 native recording is still restricted to its existing macOS artifact.
The installed older packaged Cortex is not qualified by these source-host
checks; Windows shared installer fixes are in Cortex `b9b86666` and need to be
included in the next packaged Cortex release.

The existing 38-entry hosted signed registry was not edited or re-signed.
Display version hints and a maintained release note were pushed to the store
repo `example-owner/thisiscortex` in `6cd2530d`. Its signed registry/route checks
and Next production build/typecheck passed. Its source-token verifier passed
the authorization cases, then hit the existing unrelated Superpowers icon-path
assertion: the original catalog uses `/appstore/icons/superpowers.png`, while
the test expects `/assets/superpowers.png`. No gate was weakened. The external
store is absent from the local GitNexus index; exact catalog comparison proves
only the three version hints changed. The existing Builder, CRM and Core
GitNexus limitations documented above remain unrelated to these owner passes.

Vercel initially reported `Deployment was blocked` for the store commit; the
user chose manual deployment. Subsequent production `/api/listings` readback
confirmed Meetily 0.1.5, MarkItDown 0.1.2 and Video Use 0.2.2 display hints.
Live package installs had already passed through the new stable tracks.
Computer Use window inventory and process readback found no remaining owner-test
app window or test process. Detailed source, archive, release and production
install results are under ignored
`.cortex-run/appstore-owner-release-20261013/`. Frozen original patch hashes in
`release/appstore-windows-fixes/patchset.json` remain unchanged.

#### Graphical installer

Build on Windows with the .NET 8 SDK:

```powershell
pwsh ./build-installer.ps1 -ProductId w3i -Arch win-x64
pwsh ./scripts/verify-windows-installer.ps1 -LiveReleaseCheck
pwsh ./scripts/verify-windows-installer-native.ps1
```

The builder embeds reviewed `install.ps1`, `setup.ps1`, the selected profile and
their SHA-256 declaration without rewriting source. Outputs are
`dist-win/W3I Installer.exe` or the compatible `Cortex AI Installer.exe`, plus
an `.exe.build.json` receipt with exact source/output hashes and signing status.
The receipt records `releaseSelection: latest-complete-stable-windows` and the
product repository. No application release tag is embedded: the same executable
resolves the latest complete stable Windows release whenever Install runs.
The builder rejects PowerShell payload assignments to `CORTEX_VERSION` or
`CORTEX_LOCAL_DIR`, including custom `CORTEX_INSTALL_SCRIPT` inputs. The
graphical child clears inherited version/offline overrides and fixes the public
repository to its embedded profile; direct `install.ps1` invocations still allow
those overrides. Native fixtures inject stale version 160/offline/repository
values and prove they cannot reach the actual graphical child. Selection
fixtures prove a later complete release is observed without rebuilding.
The native child prepends Windows PowerShell 5's built-in module path, so a
PowerShell 7 launching environment cannot hide required cmdlets such as
`Get-FileHash`; the fixture executes that cmdlet inside the real child.
The manual Windows-installer workflow gates publication on the selection and
native child verifiers and fails immediately if either verifier or build fails.
Standalone completion records are written only after full installation succeeds.
The graphical child clears inherited `CORTEX_IN_APP_UPDATE` so it always records
standalone completion; the actual in-app installer retains its own worker result.
Installer fixtures qualify atomic replacement, malformed-version rejection and
temporary-file cleanup. Updater tests cover the old-160-log/new-installed-build
case, valid completion records, corrupt/mismatched/future records, preservation
of newer errors and active voice repairs, and unchanged macOS log semantics.
The mounted About fixture verifies current-version copy and real failure display.
Rebuild after any payload change; the launcher no longer fetches a mutable
remote bootstrap script. Existing `SIGN_*` credentials remain optional. Without
credentials the output is unsigned; publisher/reputation warnings and AV
detections remain possible.

Install consent explicitly authorizes process-only `RemoteSigned` for the
bundled local script. The launcher does not persist policy changes, disable
Defender, remove Internet-zone metadata or request elevation. The reviewed
local `setup.ps1` receives a child-process-only `ExecutionPolicy Bypass` so a
downloaded launcher cannot strand setup behind Mark-of-the-Web; Group Policy
still takes precedence. A blocked policy, arbitrary setup exception, or any
non-zero setup exit fails the install, suppresses the standalone success
receipt and launch, and restores the previous app payload (or removes a fresh
partial payload and its new shortcuts/notification identity). Failures preserve
diagnostics and never instruct the user to disable protection.
The installer removes the downloaded support manifest's duplicate root
`postinstall` hook before installing dependencies and runs the reviewed bundled
setup once. Dependency lifecycle hooks remain enabled. W3I's managed voice
runtime uses the W3I state directory, keeping Cortex's runtime separate.
Pocket's package probe uses the shared Windows argument encoder so Windows
PowerShell 5.1 preserves Python's quoted module names.

Release selection skips draft/prerelease, partial and macOS-only tags. App ZIP,
`support.tar.gz` and `install.ps1` must be uploaded with SHA-256 metadata. An
explicit tag must meet the same requirements. Both app/support archives must
match GitHub's size/SHA-256 before the existing app is stopped or replaced.
This checks integrity against the distribution repository, not trusted
publisher identity or a malware-free build. API/network/missing-metadata
failures stop clearly. Bun uses a version-pinned, verified native ZIP instead
of evaluating its web installer. Other provider bootstraps remain vendor-owned
scripts.

Pocket's pinned archive is checked before extraction. Its two published
AppleDouble metadata entries are allowlisted but only the model/tokenizer are
extracted; both model-file hashes remain mandatory. Extra/duplicate/missing
entries are refused.

Offline `CORTEX_LOCAL_DIR` runs require `installer-artifacts.json`, generated
with `scripts/write-installer-artifacts.ps1 -Directory <artifacts> -ProductId
cortex|w3i -Arch x64|arm64`. Windows CI and the local Cortex release driver
publish it. Online checks use GitHub's asset digests directly.

The hermetic verifier covers pagination, stable/complete releases, pinned-tag
failure and corrupt/truncated/missing/local artifacts. The native fixture uses
an unshown WPF object to verify consent gating, product config isolation, the
actual child `-File` path and corrupt embedded payload rejection. It also
arranges the real controls to check that Install/Cancel remain separate and
that opening/closing logs preserves the approval text and window height, and
that successful and failed child output/exit codes survive window closure in a
product-specific log. `scripts/verify-windows-installer-mcp.ps1` exercises
Windows PowerShell 5.1 and PowerShell 7 with a harmless failing Node fixture,
stderr on success, missing Node, spaced paths and restored error preference.
Fixtures do not install the real app.
The installer verifier also executes the extracted setup child against success
and non-zero fixtures, checks its process-only policy scope, and pins the
qualification point. It executes the production rollback helper against
disposable upgrade and fresh-install trees, proving restoration of the prior
app and removal of a partial app/shortcut. `verify:app-uninstall`,
`verify:uninstall`, and `verify:file-preview` run natively on Windows without a
WSL or `/bin/bash` dependency. The Windows uninstall fixture exercises both
Cortex and W3I through dry-run, KeepData, full Remove and an external-path
tamper refusal under separate disposable profile roots.
`scripts/verify-windows-installer-shortcut.ps1` stamps both product AUMIDs on a
harmless temporary link, preserves launch arguments, checks per-user display-name
registration, and rejects malformed IDs on both PowerShell hosts. The standard
installer verifier includes it.

Each consented Windows GUI run saves child stdout/stderr and the exit code in
`%LOCALAPPDATA%/Cortex/Installer/Logs/` or
`%LOCALAPPDATA%/W3I/Installer/Logs/`. Output includes the exact path; each file
is capped at 8 MiB and remains after temporary payload cleanup or window closure.
Show logs / Copy remains available if log creation/writing fails. Optional
computer-control self-test failure is a warning and does not qualify Computer
tools or suppress required app download/setup failures. Older installer EXEs
retain output only in memory: use Copy before closing, or run the installed
`scripts/computer-mcp/selftest.mjs` with Node and redirect stdout/stderr to a file
on the affected PC to obtain its startup diagnostics.

Before replacing the website EXE, record the static
scan, actual installation and first app launch with Defender enabled. A fixture
or file-scan pass alone does not prove the full install, clean-machine behavior
or SmartScreen reputation.

#### Application qualification

The Windows release path is a gate, not only a packaging command:

```powershell
bun run verify:windows
bunx tsc --noEmit
bun run build:standalone
node electron/write-app-manifest.mjs
bunx electron-builder --config electron-builder.config.cjs --win --dir --publish never
bun run verify:windows-unpacked
git diff --check
```

`release-windows-local.ps1` builds this host's architecture by default and takes
`-TargetArch x64|arm64` to cross-build another one. `install.ps1` downloads
`W3I-win-x64.zip` only and refuses ARM64 hosts outright, so an arm64 release
machine must pass `-TargetArch x64` or it publishes an asset the installer never
requests; the script fails rather than renaming a host-arch build. Run it under
PowerShell 7 when `BUILD_EXE=1`, because `build-installer.ps1` writes the
injected install URL with `-Encoding utf8BOM`, which Windows PowerShell 5.1 does
not support.

Windows release discovery skips newer macOS-only releases, drafts, prereleases,
and partial uploads. Publish `W3I-win-x64.zip`, plus `support.tar.gz` and
`install.ps1`, together on a
stable public release to make it eligible. The app
update check and installer both paginate the GitHub Releases API; anonymous API
rate limits or network failures fail clearly instead of selecting an unverified
tag. `CORTEX_VERSION` still pins an exact release without fallback. The in-app
updater pins both its installer script and artifacts to the selected Windows
release. `bun scripts/verify-windows-app-release.ts` (also run by
`bun run verify:app-update`) covers mixed-platform releases, incomplete
uploads, pagination, API failures, and the PowerShell selector on Windows
without installing or replacing the app. Sync the updated raw `install.ps1`
through **Sync installers to dist repo** to update the executable installer's
bootstrap; existing app builds receive the updater change with their next
Windows release. The updater derives both its default distribution repository
and archive prefix from the active product profile, preserving W3I ownership.
On Windows, `bun scripts/verify-w3i-app-update.ts` exercises the actual updater with mocked
GitHub responses and process launch in a temporary state root; it proves W3I
channel/archive selection, exact-tag pinning, voice-repair forwarding, and
duplicate-start prevention without replacing an application.

For a Windows-only qualification release, publish complete Windows assets with
`gh release create ... --latest=false`. Preserve the existing macOS latest
pointer; do not copy old Mac binaries under a new version. Qualify the fixed
starter once, publish a newer Windows target, then use the real automatic popup
and its install button. Require persisted installer completion plus the
reopened app's `/api/about` version, rather than treating a click or manual
recovery install as proof. `verify:app-update` includes the mounted Electron
popup and physical Windows PowerShell parent-exit tests; its POSIX regression
asserts that a normal background bootstrap exit is not an installer failure.
The native About fixture loads the production sandboxed preload and clicks
**See logs** before and after a reload, checking the exact persisted path at
the Electron IPC boundary. Packaged verification additionally requires a real
file-manager reveal from the native menu's About window.

`bun run verify:voice-windows-install` covers the trusted native action,
single-flight progress, staged environment rollback and model integrity.
For a real download/install proof, run
`bun run verify:voice-windows-install:live <absolute-packaged-scripts-dir> <absolute-Python-3.12-executable>`.
It creates fresh temporary environments, invokes actual native setup, verifies
Pocket PCM, and sends generated speech through the authenticated Whisper
bridge. Evidence is retained in its printed temporary root; this test does not
use the microphone or replace the user's installed voice environment.
The manual **Verify Update and Voice Compatibility** workflow runs the updater,
native artifact paths, voice policy, typecheck and production bundle on a real
macOS runner without publishing or moving any release pointer.

`release-windows-local.ps1` builds this host's architecture by default and takes
`-TargetArch x64|arm64` to cross-build another one; the script fails rather than
publishing a host-arch build under the requested arch's asset name. Publication
requires the target executable to run on the release host so the packaged gates
can pass. The output directory and the executable PE architecture must agree.
The Windows unpacked verifier supplies a marked live-owner temporary Electron
appData directory, so smoke can run alongside the installed Cortex application
without sharing its profile or singleton. Old packages lacking this isolation
must be rebuilt before they can pass smoke while the installed app is running.

Operator commands (`-BuildOnly`, `-PublishOnly`, parallel run with macOS) are in
[RELEASE.md](RELEASE.md); the internals below explain what the script checks.

The operator must already have the requested tag checked out. The script never
fetches, creates tags, or changes branches. It selects Node `>=22.12 <23` from
`CORTEX_RELEASE_NODE_BIN` (an executable or directory), PATH, or an existing
isolated `%LOCALAPPDATA%\cortex-release-tools\node-v22*` runtime. It does not
change the global Node default. Build mode requires the exact Bun version from
`packageManager`, supplies a minimum 8192 MiB Node heap while retaining larger
limits and other Node options, sets `CI=1`, and uses an empty temporary
HOME/USERPROFILE so Next tracing avoids real profile junctions and state.
The heap options are removed for packaged Electron smoke, whose runtime rejects
the Node build flags, and restored for subsequent Node build commands.
PowerShell 5.1 and 7 are supported; built-in Utility and Archive modules are
loaded before building, including when a PS5 child inherits a PS7 module path.
Use `pwsh -NoProfile -File` where Windows PowerShell execution policy blocks
local scripts; the release script does not modify machine execution policy.

Only an unstaged `version.json` matching the generated four-field release stamp
schema is permitted in an otherwise clean tracked tree. All other tracked edits,
including staged version edits, block the release. The stamp's original bytes,
caller directory and every changed process environment variable are restored on
success or failure. `.cortex-run/windows-release.lock` prevents concurrent local
release builds. Publication credentials are withheld from build subprocesses,
and Electron packaging always passes `--publish never`.

Before any asset replacement, the script runs the Windows unpacked application
smoke, the packaged transcript worker with its parser oracle enabled, packaged
trading safety, and `verify-windows-release-artifacts.mjs`. The archive gate
checks exact tag/commit/publication repository, baked product identity, executable
architecture, ZIP entrypoints and standalone state policy, shared support bundle
Unix line endings, and installer checksums. `-PublishOnly` reruns these gates
against existing output and skips dependency installation/building; it requires
the matching unpacked application as well as the archives. `BUILD_EXE=1` also
binds the optional installer to its checksum declaration.

GitHub repository access and the shared draft release candidate (see Release
notes) are opened before a full build: the script joins the draft the macOS run
created or creates it, and refuses a tag already published with Windows assets
or a draft from another source commit. Uploads require matching GitHub SHA256,
size and uploaded state, including a metadata readback; identical existing
assets are reused. A `support.tar.gz` already on the release (normally the macOS
bundle) is kept rather than replaced. The checksum declaration is published
last, then the release candidate publishes the release if macOS has finished
too; otherwise the macOS run publishes it. The ZIP is written entry by entry
with `/` separators, because Windows PowerShell 5.1's `Compress-Archive` stores
`\` paths that the archive gate rejects. Keep the distribution repository's raw installers
synced through **Sync installers to dist repo**, as described above; this script
publishes release assets and does not change that repository's source branch.

`bun run verify:windows-local-release` runs the actual entrypoint in temporary
fixtures with substituted build commands and GitHub responses, plus real ZIP/tar
mutation cases. It covers restoration, interrupted stamps, failed build/smoke
gates, foreign releases, joining and publishing the release candidate, upload
integrity and publication resume without real publication. Run the PowerShell fixture separately under
Windows PowerShell 5.1 when qualifying that host. These fixtures supplement the
real packaged gates; they do not claim a new production build or publication.

`verify:windows` covers setup qualification, portable provider fixtures,
line-ending/path behavior, updater selection, private ACLs, PTY and
computer-control lifecycle, browser-skill parsing, the offline conversation,
turn-control, steering, and realtime handoff gates, and explicit fail-closed
CapForge/CuaDriver/Comp AI CRM results. `verify:realtime-relay` remains a
manual release smoke because it requires an authenticated Codex live turn.
Browser UI checks run against an owned Next server in Windows CI and discover
`CHROME_PATH` first, then installed Chrome or Edge. The unpacked verifier starts a deterministic loopback
Ollama-compatible fixture and launches `Cortex.exe`; the packaged application
must load its root/status routes, discover a model, traverse the real local LLM
adapter for one response, reach both native bridges, create/resize/exit/recreate
a PTY, inspect required assets, shut down, and leave no packaged process behind.

The smoke is not a substitute for hardware checks. Real microphone,
display-capture exclusion/click-through, wallet approval, signing, and branded
installer behavior require their corresponding manual environment. Windows
publication depends on `.github/workflows/verify-windows.yml`; shared launcher,
process, dependency, typecheck, and build regressions run separately on macOS
without changing signing/notarization.

Release dependencies are deliberately pinned to Next 15.5.21, tar 7.5.22, and
ws 8.21.3, with direct-version parity enforced across both lockfiles. The
reviewed `npm audit --omit=dev` exceptions are Next 15's exact PostCSS and Sharp
lines (a fix requires the separately scoped Next 16 migration), Puppeteer's
unfixed `extract-zip` browser-provisioning path, and nut.js/Jimp's unfixed
`file-type` malformed-media denial of service. Release CI rejects critical
runtime advisories; `plans/windows-release-readiness/04-dependencies-and-security.md`
records dependency paths, reachability, and mitigations for the current
high/moderate exceptions.

## Command reference

`bun run verify:background-tasks` checks the provider record, the Claude
transcript parser (shell and agent launches, duplicated queue/user
notifications, killed/stopped tasks from a previous process), the output-file
guard (task id match, temp root, `..` and symlink escapes), the 16 KB output
tail, duration formatting, and — on macOS/Linux — lists, reads and stops a real
detached process group shaped like Claude Code's, confirming the parent keeps
running and a stopped task reads as **Stopped**. For Codex it checks the rollout
parser (code-mode and classic exec launches, `write_stdin` polls, quick commands
that never backgrounded, a reused process id, failed exits) and the service with
a fake app-server connection: ended rows without one, live and not-yet-recorded
terminals, thread-scoped output capture, terminate, the user-stop note, and the
connection exit. It reruns itself with `HOME` on a scratch directory and makes no
provider request.

`bun run verify:session-side-chat` checks the side chat read guard (tool and
input-key whitelist, realpath containment, symlink/`..`/brace/device/Windows
drive-relative refusals), replay history bounds and escaping, the service
(refusals, multi-turn, busy, stale id, interrupt, disconnect ≠ stop, respawn with
replay, model change, guard-breach stop, restart/parent-delete/idle cleanup) and
both runners against a fake Claude CLI and a fake Codex app-server, then mounts
the real `ChatShell` and `SessionSideChatPanel` in isolated Electron
(`verify-session-transcript-renderer.mjs --session-side-chat-only`) to drive a
real DOM selection → **Start a side chat** → quoted input → send through mocked
side chat routes, during an idle and a running main turn, inherited rows,
themes and font scales. It makes no provider request. Real forks were checked against Claude Code 2.1.295 and
codex-cli 0.162.1 (`plans/session-side-chat/01-spike.md`).

`bun run verify:selection-reply` runs format/parser, marker escaping, multiline
and Unicode cap cases, numbered batches, and disposable Claude/Codex/Kimi
transcript read/reload checks, then mounts the production shell/composer in
isolated Electron for selection eligibility, send/steer/refusal, retry, session
and remount draft restoration, staged batches, streaming anchors and narrow
theme/font layouts. It makes no real provider request and touches no user
transcript. Live Claude/Codex send-and-reload and physical keyboard/pointer checks
remain separate runtime qualification.

| Command | Purpose |
|---|---|
| `bun run verify:windows-appstore-install` | Actual Windows npm launch, shell-free literal arguments and pinned LF source checkout. |
| `bun run verify:windows-appstore-service-stop` | Node-host Windows process identity outage, preserved running service and verified shutdown before directory removal. |
| `bun run verify:ai-trader-page-bridge` | Real hidden Chromium label/MutationObserver responsiveness regression. |
| `bun run verify:appstore-platform-isolation` | Compare macOS install, replacement, shutdown, Chrome, Dopamine and Builder contracts with the frozen pre-fix source; verify Windows dispatch. |
| `bun run verify:ai-trader-platform-isolation` | Hidden Chromium comparison of pre-fix macOS label behavior and Windows associated-label behavior. |
| `bun run verify:appstore-ag-ui` | Verify the shared App Store/miniapp AG-UI gate, per-app socket auth, permission, bounded input, event chronology, projected app tools, JSON RPC, cancellation, live-model selection and error redaction without spending provider quota. |
| `bun run verify:appstore-site-bridge` | App API 1.11 site bridge without any real site: manifest pairing/API floor/origin and script-path rules; the host handler through the real permission gate (installed script and manifest origin forwarded with the private token, app-supplied script/origin and bad ops refused before Electron, symlink escapes and missing scripts refused); and `electron/app-site-bridge-main.js` (user tabs only, exact wrapping, page-missing/timeout/script-error/origin-change/oversize results, same-origin `open` that never navigates another tab). |
| `bun run verify:appstore-api-version && bun run verify:appstore-host-bridge` | Verify the API 1.9 permission ledger, host-method gate, default-deny behavior and clear web-only failure for the background-browser capability. Follow with `node --check electron/internal-browser-main.js`; a real Electron search still requires its app-owned runtime verifier. |
| `bun run verify:appstore-mcp-services` | Verify the stable wrapper around all seven engines and Stop before/during app-service readiness. The Vibe app-owned verifier additionally exercises real managed-service startup, MCP discovery and provider inference. |
| `bun run dev` | Next development server with Turbopack by default; prefix `CORTEX_DEV_TURBOPACK=0` only for the Webpack diagnostic fallback. |
| `bun run verify:claude-auth-diagnostics` | App-side sign-in diagnostics with a scoped dummy Keychain item: flag-only process summaries, present/cleared/missing classification, renewal before/after records with a CLI debug log, NOT-renewed flag, the watcher catching a cleared login with a process snapshot, the refresh-lock tracer naming the holder and flagging a lock released without a new login (but not a valid-login check), renewal-window process records logged once per change, bounded debug logs, opt-out, and no token in the log. |
| `bun run verify:claude-login-refresh` | Per-app login store (`electron/claude-login-store.js`: set when unset, owner-only, user choice kept, applied by `electron/main.js` and `scripts/electron-dev.js`, kept by the provider env filters, read by `claudeCredentialLocation`) and the login renewal policy before stoppable Claude CLI work: 6-minute margin, one shared renewal for concurrent callers, cached expiry, 60 s back-off, skipped non-renewable logins, never-rejecting failures, and a detached `/config` CLI that outlives a SIGKILLed parent. |
| `bun run verify:claude-oauth` | Hermetic scoped credential discovery, cross-reader token rotation, rejected-token classification from `claude auth status` (no `auth login`/`logout` is ever spawned and the stored credential is never rewritten), static environment tokens, unavailable network versus sign-in-required classification, secret-free errors and retained stale Burn percentages. Uses its own credential/CLI fixtures. |
| `bun run verify:claude-auth-ui` | Real Chromium mounted auth-status hook and Burn quota view: transient/malformed errors retain sign-in state, explicit logout blocks, renewal copy differs from sign-out, cached remaining quota survives transport failure, and view changes cancel obsolete responses. Requires installed Chrome/Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. |
| `bun run verify:usage` | Verify Astra/Opus/Fable/Mythos/Sonnet, GPT-6.1 Sol and Claude Haiku 5.5 pricing, prompt-length thresholds, exact-decimal BigNumber aggregation, unknown-model preservation, Plus/Pro/Spark windows, missing quota values, per-ID local fallback, live request coalescing/failure TTL, streaming JSONL/zstd errors and duplicate/token aggregation; includes the Meta usage verifier. Follow with typecheck, build, and the Usage view in the real runtime. |
| `bun run verify:usage-dashboard-loading` | Mount the production Usage data hook with four deferred requests and prove summary/provider parallel dispatch, independent provider settlement, scan-state ownership, range-only summary reload and abort fencing. It also locks the quota route to the side-effect-free published-index snapshot. Requires installed Chrome/Chromium or `CORTEX_TEST_CHROME`. |
| `bun run verify:session-usage` | Compare one-file Claude/Codex/Meta/Antigravity usage with dashboard session rows, check last completed assistant usage and unsupported providers, and reject a foreign capability. |
| `bun run verify:session-handoff` | Check active-turn capability binding, mandatory approval denial/allow, same-turn replacement and rejection outside a Cortex window. Follow with a real provider-to-provider fork and continue smoke test. |
| `bun run verify:child-turn` | Verify the shared child-turn runner (running-list visibility, provider CLI update guard, busy and canonical-id leases, collision refusal, release on success and failure), Council members' use of it (metadata origin, browser access off, Stop reaching the provider turn, session cleanup records), and that `delegation`/`council` session-metadata origins read back. |
| `bun run verify:composer-quota` | Verify shared quota polling, Strict Mode/visibility/offline/unmount cleanup, abort fencing, retry backoff, scan-free live route, model buckets and EN/VI/FR translation parity. Mounts the production composer in Chromium (auto-discovers Chrome/Chromium; override with `CORTEX_TEST_CHROME`) with intercepted quota responses and checks both themes, all font scales and narrow widths. This does not certify live provider credentials or native Electron occlusion. |
| `bun run verify:storage` | Verify the Storage panel's folder walker (symlinks, hard links, missing, abort, unreadable), plan registry, summary grouping, scan cache/join/invalidate, Claude and Codex session listing, cleanup preview/run (single-use per-provider token, expiry, one at a time, activity re-check), type guards, path-free route and en/vi/fr parity. Live check: open Settings › Storage in the dev app; use Review… only — it deletes nothing. |
| `bun run verify:disk-warning` | Verify the disk-space level thresholds (exactly 5 GiB) and 5.5 GiB hysteresis, critical level, statfs failure -> unknown, `CORTEX_DISK_FREE_BYTES_OVERRIDE` ignored when `NODE_ENV=production`, path-free response, ENOSPC/EDQUOT/Windows message classification, fixable-error exclusion, poller lifecycle and en/vi/fr key parity. Live check: start the dev app with `CORTEX_DISK_FREE_BYTES_OVERRIDE=3221225472` (3 GiB) or `524288000` (500 MB) and open any local agent chat. |
| `bun run verify:network-status` | Verify offline classification of provider failures (Codex "workspace routing discovery failed", DNS/connect errors) and that 401/cancelled/account-changed routing failures are not classified, `codexProtocolError` mapping to `network_unavailable` (503, raw `detail` kept, login detection unaffected), fixable-error exclusion and en/vi/fr key parity. Live check: in the dev app run `Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false}); dispatchEvent(new Event('offline'))` in the console, or turn off Wi-Fi. |
| `bun run verify:folder-access` | Verify macOS protected-area classification, the folder probe (denied/missing/unknown, symlink target, no probe outside protected areas or off macOS, no caching, one shared in-flight probe, passive `pending` timeout), the `folder_access_denied` payload, send preflight and late-EPERM mapping, the dev-only `CORTEX_FOLDER_ACCESS_DENY_FILE` override, fixable-error exclusion and en/vi/fr key parity. Live check: start the dev app with `CORTEX_FOLDER_ACCESS_DENY_FILE=<file>` listing a session folder, open that session (banner), send (draft kept, notice), empty the file and press **Check again**. |
| `bun run verify:claude-thinking-stream` | Spawn a fake Claude CLI for new/resumed sessions, with acknowledgements required before the next thinking chunk or block stop; verify Unicode chunks, block identities, observer compatibility and no snapshot/signature duplication. No real provider request. |
| `bun run verify:codex-async-question` | Verify Codex `request_user_input_async` normalization, malformed input, rollout reading, and when its question opens while a turn runs, with blocking-question behavior unchanged. It does not cover the live tail store; that needs a real running turn. |
| `bun run verify:chat-work-ui` | Mount production assistant rendering in isolated Electron with synthetic owned/external/goal streams; exercise the extracted stream hook with partial thinking, then verify full reasoning, one accessible wait indicator through tool- and steering-ending quiet frames, approval/question/goal replacement, terminal cleanup, visible latest tool progress, consecutive counted tool groups (including a 1,000-call burst), independent tool details, stream-state preservation, terminal collapse/reopen defaults, reachable approvals and 36 locale/theme/font-scale/width layouts. `bun scripts/verify-session-transcript-renderer.mjs --work-ui-only --reduced-motion` repeats the focused mounted matrix with Chromium reduced-motion emulation and static accent-dot assertions. Also checks activity short-circuit parity and live-tail isolation. No provider request or release build. |
| `bun run verify:new-session-view-isolation` | Verify atomic `{key, epoch}` renderer ownership, stale A → Draft → A rejection, production send single-flight ordering, and mounted old-history/live-tail isolation through draft-to-canonical adoption. No provider request. |
| `bun run electron:dev` | Full Turbopack/HMR Electron development app with a launch-only `Cortex Development` Electron identity, isolated `userData`/`sessionData`, singleton lock and `~/.cortex-ai-sessions-development` mutable state; provider homes remain shared for real-session testing. |
| `bun run electron:dev:fast[:rebuild]` | Reuse, or rebuild then launch, the production standalone renderer inside the same development Electron/state boundary. Runtime is release-like; HMR is intentionally unavailable. |
| Concurrent Cortex/W3I development | Desktop servers scan only their profile range. The launcher allocates each launch-private bridge before starting Next/Electron and passes the exact URL/port to both. Do not hard-code a bridge port in an E2E harness. |
| `node --test electron/single-instance.test.js` | Verify that a duplicate Cortex Electron process exits before creating native bridges and that a repeated launch focuses the existing workspace. |
| `node --test electron/dev-shutdown.test.js` | Hermetically verify native Electron-main ownership without the non-forwarding Node shim, development signal coalescing, awaited Local Concierge host close before `app.quit`, production-handler isolation, positive-PID-first launcher shutdown, and post-grace-only process-group force cleanup. |
| `bun run verify:electron-launcher` | Cross-platform launcher selection, argv, and exit propagation. |
| `bun run verify:electron-dev-smoke` | Launch the coordinated Turbopack renderer and real Electron window from a host-like environment, require `/api/subscriber` to compile and return 200, require its AI Trader snapshot in an existing shared state root, reject packaged Next selector leakage, prove the root's POSIX mode/owner or Windows ACL is unchanged, then shut down through the normal lifecycle. |
| `bun run verify:electron-dev-fast-smoke` | With an existing production build, launch the standalone renderer inside the development Electron identity, require `/api/subscriber` and the real window, then shut down normally. |
| `node --test electron/internal-browser-webauthn.test.js` | Verify Electron 45 packaged-macOS native platform-passkey configuration, unsupported/runtime/API/configuration fail-closed states, idempotent Internal Browser session handlers, platform-only authenticator selection, private account cancellation and absence of credential/account values in logs. This is source proof only; Apple managed entitlement, provisioning/AASA, signed artifact and physical QR qualification remain pending. |
| `bun run verify:python-qualification` | Windows Python qualification, including aliases, timeout, spaces, unsupported versions, and absence. |
| `bun run verify:dependency-locks` | Direct-version parity between `package.json`, `bun.lock`, and `package-lock.json`. |
| `bun run verify:private-state` | POSIX owner modes or exact SID-based current-user/SYSTEM-only Windows SDDL for sensitive state, including file-only hardening below a shared state parent and path-qualified `icacls /save` records. The Windows matrix injects parent-ACL, empty-temp-ACL, same-handle write/fsync/close, final-rename, and cleanup failures; every pre-commit failure must preserve the old bytes and cleanup must not mask the primary error, while success permits no filesystem cleanup or ACL operation after rename. It also proves shared-parent metadata is unchanged and cached private-directory ACLs are revalidated after tamper and path replacement. This is byte-before-DACL proof, not native atomic-at-create confidentiality; that stronger Windows property requires `CreateFileW` with `SECURITY_ATTRIBUTES`. |
| `bun run verify:session-title` | Claude transcript title precedence: tail-first scanning, `custom-title` over `ai-title`, last-wins re-appends, a cleared custom title falling through, titles past the tail window, whitespace and exact tail boundaries, sanitized first-user fallback for new print sessions, delayed native titles, header/catalog agreement and the full-scan ceiling. |
| `bun run verify:codex-title` | Codex title tiers: the generated thread name outranking the derived title, entries assembled across reads (including a multi-byte character on a read boundary), attachment-preamble stripping and its heading variants, and a missing thread index staying non-fatal; generated-title parsing and normalization (`session-title-generation.ts`), Claude `claude -p` title output parsing, the Claude `ai-title` writer against a user rename, and the title-job pending registry. |
| `bun run verify:session-perf-baseline` | Create synthetic Codex rollout fixtures and report reader, session-route 200/304, append/rewrite and two-stream protocol baseline timings without reading user transcripts. It runs the quick fixture; add `--full` to exercise 1,000/10,000 source rollouts and 56 MiB transcripts. Electron renderer/startup and real-provider measurements are separate later gates. |
| `bun run verify:session-response-cache` | Verify the process-wide raw JSON response LRU's byte/entry bounds across stores, per-body ceiling and oversized canonical bypass, eviction promotion, configuration, exact UTF-8 bytes, Codex/Claude hits without full reads or serialization after parsed eviction, selectors, revision/settings/rename/delete invalidation and persisted/owned live-turn bypass using isolated provider fixtures. |
| `bun run verify:session-http-matrix` | Built-server conditional GET and retained-WAL/settings mutation harness with 5 warmups and 3 × 100 samples. It asserts target digest/rollout count/size before route and HTTP measurements; `:full` uses 10,002 rollouts and a 56 MiB target. Pass `--server-runtime /absolute/path/to/node` to make the built Next server use a specific Node binary (the Bun harness remains only the fixture driver); the result records both identities, `BUILD_ID`, route-artifact hash, scoped runtime-source digest, and harness hash. A fixture-local Node preload proves its cold positive control reads/normalizes the target, while the warm requests have zero rollout read bytes and zero full normalizations; target stats remain reported separately. The matrix also proves title/WAL, settings, page selector/cursor, same-size/same-mtime atomic replacement, same-slug CWD, active lifecycle, dead-owner/expired-lease recovery, and source-deletion representation behavior. Electron renderer/startup remain separate gates. |
| `bun run verify:session-catalog` | Verify exact-rollout cwd resolution for Codex-family session reads: ambiguous project slugs stay ambiguous for project actions, sessions outside the 500-row list cap still resolve directly, atomic replacements invalidate parsed cache identity, reader homes stay isolated, and deleted sessions never borrow another cwd. |
| `bun run verify:codex-session-paths` | Compile the isolated fixture with Bun and execute it with Node 22 and its real SQLite reader. Verify ordinary/verbatim Windows cwd agreement, Documents/Codex Chat grouping, repeated worker-page reads, export, wrong-project rejection, immutable JSONL and rebuilding Codex/Meta/Local catalogs predating the path policy. Other-provider snapshots retain their policy. |
| `bun run verify:session-catalog-snapshot` | Verify owner-only 500-row metadata shards, 10,001-row generation load, interrupted publish retaining the old pointer, corrupt-current recovery to the previous complete generation, home isolation, and pruning to the two valid generations. |
| `bun run verify:session-catalog-page` | Traverse a 10,000-row snapshot through the unchanged 100-row flat API, then verify project heads expose five deterministic rows per project and fixed-five project cursors traverse without duplicates/missing rows; normalize legacy duplicates; reject tampered, wrong-provider/project, expired and stale-generation cursors; revoke flat/project pages before returning newly Chat-Locked rows; and bound exact-row resolver output. Mounted provider/generation races, deep retry and project-local Load-more behavior are covered by `verify:session-transcript-renderer`. |
| `bun run verify:project-pins` | Verify owner-only project-pin persistence without changing shared state-root metadata, provider isolation, monotonic newest-first/idempotent and rapid-reorder behavior, read/write cap, input/corrupt-state handling, target-only route behavior, a cold catalog rebuild after memory/disk cache removal, and full-versus-partial authoritative project-delete receipts/pruning against an isolated real catalog. Route-status failures include their bounded JSON error body for Windows diagnosis without weakening the expected status. |
| `bun run verify:project-tags` | Verify the sidebar tag store and routes: defaults that persist only on write, name and `#rrggbb` validation, provider scoping, keep/clear assignment semantics, deletes that keep a folder's own color, no listing of unrequested slugs, corrupt-file recovery, owner-only mode, and the filter and color rules. |
| `bun run verify:session-catalog-adapters` | Prove independent bounded metadata scanners exceed legacy caps without touching CRITICAL resolver/list paths: 121 Claude, 1,002 canonical Codex JSONL sessions including a newer repeated-file winner, state-indexed `.zst`, 502 Grok, 502 Kimi, and merged 502-each Antigravity CLI/agent/IDE rows. Missing compressed/imported cwd metadata remains visible and forces partial coverage. `bun run verify:session-delete-idempotency` additionally proves missing-artifact cleanup and real-error retention; `bun scripts/verify-codex-history-segments.ts` proves plain child-agent exclusion, recursive root-deletion cascade, and ordinary-fork preservation. |
| `bun run verify:session-catalog-watch` | Verify unchanged warm polls do not publish redundant generations; provider-root events retain last-good rows then refresh in background; a mutation racing an older scan stays dirty; and the 60-second fallback remains available where recursive watching or the provider root is unavailable. |
| `bun run verify:session-catalog-relaunch` | Against a built standalone server, seed one snapshot, take the provider root offline, then copy that immutable state through 20 clean Node 22 process relaunches. Every first catalog response must retain the exact cached row/title; the command reports process-to-row p50/p95 and enforces p95 ≤4 s. |
| `bun run verify:session-catalog-electron-mount` | Run one full-app DOM-row smoke. Electron retains real HOME and uses scratch `userData`/`sessionData` plus a nonpersistent partition; only the standalone server receives an explicit temp-contained provider-root seam. `--diagnose` adds content-free provider/alert/console/API/cursor timing, and `--validate-main` syntax-checks the generated Electron main without launching it. Failure must not be blindly retried. `:matrix` runs 20 warm Electron process relaunches only after a passing smoke; `:no-cache` runs 20 fresh state/server/Electron processes. Both enforce K03 mount and process-to-row thresholds and a ≤100 mounted-row bound. |
| `bun run verify:session-ux-electron` | Against a freshly built standalone server, run a serialized real-HOME/scratch-profile Electron regression over 317 isolated Codex files representing 170 canonical sessions in 159 projects, including one 12-session project. It reports cold/warm `dom-ready→first row` and `dom-ready→full canonical catalog`; proves initial five rows, zero eager project cursor requests, then 5 → 10 → 12 through exactly two project-page requests; and checks 30 idle polls with disclosure/visual-anchor/draft preservation, append, automatic upward-scroll history loading, session round-trip, no manual history controls and no duplicate-key warnings. These short fixtures do not certify full process launch or real-session switch latency. |
| `bun run verify:session-representation` | Verify session GET representation invalidation for same-size/mtime atomic replacement and same-inode rewrite, followed by a valid 304 from the fresh ETag. |
| `bun run verify:session-transcript-parser` | Pure normalizer import-boundary/golden, callback tests, and SHA-256-bound frozen legacy oracles. The verifier checks the current reader against pre-cutover expected output and the pure projection against the same output. It covers S05.A; generated worker artifact/page/cache work remains S05.B–F. |
| `bun run build:session-transcript-parser` | Build the ignored Node ESM parser artifact and source/artifact digest manifest. It runs before standalone builds. |
| `bun run verify:session-transcript-parser-artifact` | Verify current source, generated ESM digest/manifest and exported parser function. `:standalone` verifies copied artifact/manifest from `.next/standalone`; unpacked Electron proof is included in `verify:session-transcripts:packaged`. |
| `bun run verify:session-transcript-parser-resolver` | Verify the default worker parser-artifact resolver accepts a current dev artifact, accepts source-absent packaged shape, and rejects tampered or symlinked artifact metadata. |
| `bun run verify:session-transcript-page-contract` | Exercise the worker-only page DTO: chronological append/update ordering, generation-independent stable IDs for existing provenance across an append, forward and backward selector traversal, default/max item limits, frozen parser-message projections, a 2.5 MiB text field, reasoning/tool/image UTF-8 fragments, byte caps, and exact reassembly. |
| `bun run verify:session-transcript-page-fragments` | Verify contiguous UTF-8 byte-offset split/join semantics and stable per-item field fragment IDs, including indexed tool/image fields. |
| `bun run verify:session-transcript-page-client` | Verify client-side generation reset, identical-page state reuse, non-enumerable worker row identity, incomplete-fragment suppression, complete text/tool-input reassembly, materialized MCP UI update application, hidden-item suppression, and chronological message projection. `bun scripts/verify-session-transcript-poll-state.ts` additionally proves identical page/envelope identity retention, metadata-only representation changes without resetting complete rows, staged fragment/update replacement, complete hidden-only/empty views, opaque cursor ownership, and late/navigation-stale rejection. |
| `bun run verify:session-transcript-zstd-capability` | Verify whether the executing runtime exposes Node's native streaming `createZstdDecompress` API. The page worker uses it only when present; packaged and cross-platform qualification remain separate. |
| `bun run verify:session-transcript-zstd-line-reader` | Create a test-only zstd fixture and verify the native async decoder emits complete UTF-8 JSONL records with decompressed byte offsets/ordinals, suppresses a partial final record, and enforces the record cap. |
| `bun run verify:session-transcript-zstd-scratch` | Verify the native async zstd reader streams only complete decoded records into an owner-only temporary JSONL file, preserves decoded bytes/CRLF offsets, enforces the decoded-byte cap, and removes scratch state. The parser worker owns this scratch lifecycle for `read_page`; route verification proves parsed compressed session/cwd authority. |
| `bun run verify:session-transcript-control-under-parse` | Hold a large `read_page` job at a worker parser barrier, then issue 20 real HTTP Stop requests through the existing interrupt route. It proves exact control abort and local HTTP p95 ≤100 ms while parsing stays off the server thread; it does not prove renderer input/paint or the real two-session K05 matrix. |
| `bun run verify:session-fork` | Verify total capabilities; exact boundary/stale-prefix rejection; visible-text archive; delimiter-safe budgeted bootstrap; restart-safe reservation/recovery; capability-bound request digest/exclusive dispatch; and one-target adoption receipt. It still does not claim live provider qualification or native fork support. |
| `bun run verify:session-metadata` | Isolated provider/app roots; seven native metadata layouts, a no-`sqlite3`/no-child-`node` Bun read-only fallback for Codex names/metadata and Antigravity cwd, 28 create/fork/continue/resume combinations, immutable capture and home isolation, metadata/transcript priority and project conflicts, complete JSONL records past 64 KiB, Windows drive/UNC/relative paths and JSON/multipart continuation provenance. See `SESSION_METADATA.md`; this is not physical Windows Explorer or live provider inference proof. |
| `bun run verify:session-fork-service` | Prepare all 49 source×target portable fixture pairs through the server-owned service, preserve the parent digest, retain 240-message archives after parent deletion, reuse same request/body and reject changed-body/active-parent requests. This is fixture parity, not 49 live certificates. |
| `bun run verify:session-fork-source-adapters` / `verify:session-fork-parity` | Launch a child with isolated HOME/provider/state roots, then cross seven production source engines (no injected engine) with all seven targets. All 49 directions require exact provider-owned files, >240-message full-history canaries, target-bound bootstrap authority, one exclusive dispatch and one durable canonical adoption while leaving parents byte-identical. It also covers isolated Meta/Local/Grok/Kimi homes, writable Antigravity CLI plus imported read-only parent mode, process-owner/quarantine rejection, traversal/symlink rejection, and runner-level `import:*` refusal before auth/spawn. This is portable contract parity, not provider-authenticated first-send/resume inference. |
| `bun run verify:session-fork-live-secondary` | Explicit authenticated Antigravity/Grok certificate. Uses four fresh synthetic cwds to prove each provider once as source and once as target through production routes, exact cutoff/history, parent digest, canonical adoption and second-send resume. It writes normal provider transcripts and must not run as an offline regression. |
| `bun run verify:session-fork-live-meta` | Budgeted live Muse certificate. Caller must supply an owner-only temporary `CORTEX_PROJECT_DIR`, `CORTEX_META_MODEL_API=1`, generation limit exactly 4 and output-token limit exactly 256. The proxy counts immediately before upstream `/v1/responses`, blocks request five and injects the output ceiling. Do not repeat `/v1/models` or retry 401/403/429/quota failures. |
| `bun run verify:session-fork-route` | Exercise ready-draft history, first-send capability and durable status readback routes. |
| `bun run verify:session-fork-stream` | Validate and consume one canonical nonterminal adoption event, reject conflicting adoption, and run an NDJSON first-send stream through the real renderer client result contract. |
| `bun run verify:session-fork-recovery` | Verify three-generation exact-once lineage, parent deletion, portable/native-event usage accounting, unresolved-dispatch no-resend, ENOSPC cleanup, corrupt-target fail-closed recovery, flag-off durable readback, staging/listener cleanup and a quick 20-cycle RSS bound. `:soak` applies the acceptance 60-second settle to each of the 20 measured cycles. Native modes remain disabled/N/A until their separate certificates exist. |
| `bun run verify:session-transcript-file-identity` | Verify exact 64-bit root/file IDs, numeric rounding collisions, cache/rotation isolation, malformed capability rejection and path/descriptor identity checks. |
| `bun run verify:session-transcript-worker-page` | Exercise raw worker protocol v6 `read_page`, including bounded persisted open-turn identities used only by host lifecycle reconciliation, and its bounded response shape. The bundled host verifier separately exercises `SessionTranscriptWorkerClient.readPage()` with a giant field below the complete worker-envelope cap. |
| `bun run verify:session-transcript-page-route` | Build the generated parser and exercise the dedicated page route end to end: bounded metadata-only rollout authority, request-to-worker abort propagation, worker-only read (no legacy full read), revision-bound parsed session/cwd, host title/lifecycle representation, stale plain-JSONL recovery/reread, JSONL inputs above the former 4 MiB default, native compressed rollout authority, forward/latest-first backward traversal across multi-entry pages, cursor direction/tampering/page-size/replacement rejection, provider isolation, 2 MiB response cap, and host-owned MCP UI cache materialization without exposing raw worker facts. |
| `bun run verify:session-reattach-live` | Mount the real runtime reattach hook, worker-observation policy and worker bridge in isolated Electron. Proves attached NDJSON turns issue no worker read; switching away does not stop work; reopening the exact Codex owner restores Stop/steer and automatically publishes hidden plus later persisted events within the one-second cadence; real-equivalent Stop clears control while idle worker observation survives wind-down; worker-first and runtime-first terminal orders each reconcile one final row; requests remain singleflight per session. The companion static policy matrix covers exact key/provider/navigation epoch, send preparation and Codex/Meta-only qualification. No provider request or release build. |
| `bun run verify:session-rendering` | Verify the active local-turn tail is isolated by conversation key, coalesces 1,000 adjacent publications into one scheduled frame, cancels a queued stale frame at terminal clear, flushes reveal immediately for hidden/reduced-motion paths, and that `createLocalTurnRenderer` has one canonical-chat write at terminal commit. This is a regression harness, not a substitute for the production Electron Profiler/typing/Stop matrix. |
| `bun run verify:session-interaction-performance` | Run the isolated Electron K05 workload for 3×120 seconds with two 20 event/s session streams, 240 production-composer input samples/run, receipt/input-to-paint timing, 10 ms event-loop samples, long-task counts, background non-rendering and stable-region Profiler assertions. It retains real HOME and uses scratch `userData`/`sessionData` plus a nonpersistent partition. This does not replace the real five-minute two-provider switch/reconnect smoke or server-delay measurement. |
| `bun run verify:session-reconnect-ownership` | Exercise the production renderer send lease plus the live-turn observer route: double-click/retry/navigation attempts yield zero duplicate POST leases; passive abort leaves the owner active; reconnect resumes by exact sequence; replay gaps return `409`; approval and steer state stay on A while B remains active; moved identities drop their obsolete lookup. This deterministic route matrix complements rather than replaces the real five-minute switch smoke. |
| `bun run verify:session-two-codex-live` | Explicit live-account certificate: starts a built Next server with real HOME/provider auth but scratch Cortex state/cwd, seeds two Codex sessions, holds two independent `sleep 310` turns, alternates snapshot/passive reconnect for five minutes, then stops only A and requires B to complete. Reports observer HTTP p95/p99 and Stop acknowledgement. It creates normal provider-owned transcripts and must not be used as a synthetic/offline verifier. |
| `bun run verify:session-transcript-renderer` | Bundle and mount the production bridge/hook, ChatShell, active tail, completed body/composer and fork UI in a sandboxed Electron renderer. The GUI child retains real `HOME`, owner-only temporary `userData`/`sessionData` paths set before ready and a nonpersistent partition. Checks include stable polling, last-good retention across repeated hot-source 409s while a cold unreadable source remains visible as an error, navigation/send abort, unavailable lifecycle readback, opaque cursor chronology, fragment completion, automatic top-scroll loading and prepend anchor drift ≤2 CSS px, 1,000 continuously accessible loaded messages with no history toolbar/page controls, automatic append without reader scroll jump, copy/export/source ordinals, inherited restrictions, theme/narrow and fork behavior, and active-tail Profiler isolation. This is a behavior regression suite, not a real-data startup/session-switch latency benchmark. |
| `bun run verify:session-transcript-incremental` | Compare full and incremental parser output across reasoning/tool/MCP/usage/lifecycle splits, then warm a 50 MiB worker rollout, append exactly 64 KiB, assert read bytes ≤Δ+256 KiB and compare its digest/counts with a fresh full-worker oracle. Same-size rewrite, truncation and inode rotation must report classified two-pass fallbacks. |
| `bun run verify:session-transcripts` | Verify worker protocol v6: retry-abort, queued cancellation, enqueue deadline, root/file replacement, invalid and duplicate response, close and metadata results; then run generated-parser cache/incremental checks. Cold and classified fallback parses use two checked descriptor passes, warm hits read zero bytes, and stable appends use one bounded tail pass. The suite also proves no transcript body in worker results, cancellation/rewrite guards, same-revision leader/follower coalescing, cache hits and revision invalidation. The separate renderer/resource commands own their heavier gates. |
| `bun run verify:session-transcript-worker-resource` | Build two frozen 68.16 MiB/800-message Codex JSONL targets and verify generated-parser digest/counts, two-target coalesced cache occupancy, raw/line/normalized/cache/queue/RSS/heap accounting, warm-cache 20-cycle plateau, rewrite and cancellation during each parser pass, crash/restart and rebuild. Run the bundled host with `CORTEX_SESSION_TRANSCRIPT_RESOURCE_TEST=1` for standalone or unpacked Electron resource proof. |
| `bun run verify:session-transcripts:standalone` | After `bun run build:standalone`, change into `.next/standalone` and run the Bun-built host-client artifact against the copied worker. The command fails if the bundled artifact is absent. |
| `bun run verify:session-transcripts:packaged` | After `bun run dist:dir`, run the bundled host client from packaged resources through Electron's executable in Node mode. macOS proof includes active cancellation, queued cancellation/deadline and ancestor-symlink replacement. Cross-platform discovery/soak remain qualification work. `CORTEX_UNPACKED_APP` selects an explicit bundle. |
| `bun run verify:appstore-lifecycle` | Validate optional cleanup/API range, old installed contract on removal/replacement, failure/retry with tree preservation, timeout, missing/linked script and repeat uninstall. Impeccable wrapper tests live in its sibling repo: `npm test`, `bun run verify`, `bun scripts/verify-appstore.ts --sessions`, and opt-in `bun run verify:registry`. |
| `bun run verify:appstore-engine` | Exercise manifest-engine transactions, materialized-data restore, Compose cleanup, and active-service shutdown barriers. It verifies that a `service_busy` update or uninstall keeps the old PID/current tree installed, while target cleanup occurs only after replacement begins. |
| `bun run verify:appstore-install-log` | Prove every App Store lifecycle writes `logs/install-<id>.log`. Drives the real engine and routes (success, failure, spawn failure, non-engine operations, recovery, pre-installer refusals, redaction, rotation), then audits the catalog: an unregistered script product, native product or `lib/**/*installer.ts` fails with what to do. Runs in `verify-shared-macos`. |
| `bun run verify:appstore-docker-autostart` | Single-flight Docker Desktop autostart plus Docker endpoint detection: with `/var/run/docker.sock` missing (relocated HOME), the Desktop socket `~/.docker/run/docker.sock`, the current `docker context` and `DOCKER_HOST` are honored; an explicit `DOCKER_HOST` is never overridden. |
| `bun run verify:appstore-adapter-error` | `summarizeCommandFailure` drops `npm warn` lines, prefers FAIL/ERROR/exit lines, keeps the END of long output within 400 characters and appends the install-log path, so a leading warning can no longer hide an adapter's real error. |
| `bun run verify:appstore-host-socket-path` | A host-bridge socket under a >140-byte data dir moves to a short stable `<tmp>/cx-<hash8>.sock`, really binds and accepts a connection there, is removed on uninstall, and fails with `socket_path_too_long` instead of `listen EINVAL` when nothing fits. |
| `bun run verify:appstore-legacy-uninstall-noop` | Uninstalling a never-installed Postiz/OpenBot (missing script cwd) is a successful no-op, not `spawn bash ENOENT`. |
| `bun run verify:appstore-registry-mcp` | Network-free self-test of the cold MCP probe (fake server with and without `_meta` support must be told apart, slow servers heard, `expectedTools` compared). With `CORTEX_E2E_BASE_URL` (+ `CORTEX_E2E_DATA_DIR`, optional `CORTEX_E2E_NODE`) it installs each registry app through the real routes, handshakes every `surfaces.mcp[]` server like Codex, uninstalls and asserts `absent`; flags `--apps a,b`, `--skip-heavy`, `--concurrency N`, `--json-out f`, `--require-none-declaration`. It installs real apps: use only an instance you own. |
| `bun run verify:appstore-on-demand` | Install an API 1.13 native launch app with a real supervised process. Verify that install records the service without starting or probing it, then explicit Open starts it and serves the launch response. |
| `bun run verify:appstore-routes` | Exercise App Store install, surface and Settings routes with an isolated process-supervised app. It verifies receipt-backed card reconciliation after a successful renderer lifecycle operation and active uninstall refusal → reconnect → Stop → retry removal. |
| `bun run verify:appstore-docker-start` | Verify the engine starts a stopped Docker Desktop itself (`lib/appstore/docker-start.ts`, used by `requireDockerRunning`) and continues the install: one launch for concurrent installs, timeout and launch-failure messages keep the `Docker is installed but not running` opening the Store card recognises, `CORTEX_APPSTORE_DOCKER_AUTOSTART=0` opts out. |
| `bun run verify:appstore-uv-runtime` | Verify the Cortex-managed `uv` (`lib/appstore/uv-runtime.ts`): pins for Apple Silicon, Intel Mac and Windows x64, checksum rejection, install layout; `-- --live` downloads the real pinned release once for three concurrent callers and runs it from the app PATH. |
| `bun run verify:appstore-ffmpeg-runtime` | Verify the Cortex-managed FFmpeg/ffprobe (`lib/appstore/ffmpeg-runtime.ts`): pins for Apple Silicon, Intel Mac and Windows x64, checksum rejection leaves nothing installed, GPL notice, qualification failure. `-- --live` downloads the real pinned build for this machine with three concurrent callers, runs a libx264/aac/loudnorm encode and an ffprobe, and checks a bare `ffmpeg` resolves from the app PATH. |
| `bun run verify:appstore-python-runtime` | Verify the Cortex-managed CPython (`lib/appstore/python-runtime.ts`): pins for Apple Silicon, Intel Mac and Windows x64, checksum rejection leaves nothing behind, unsupported-platform error. `-- --live` downloads the real pinned archive for this machine with three concurrent callers and asserts one download. |
| `bun run verify:archive-cleanup` | Offline, temp-root-only proof of download-archive retention: registry archive removed after a successful resolve and kept after a failed one, cache hit without the tarball or network, kept while another install holds the directory and removed by the last one out, sweeper removes only old content-addressed names, dry run deletes nothing, symlinked files/downloads dirs/app dirs are never followed, dead lease holders do not block, a CapForge-style clone survives deleting its source, and 8 installer + 2-3 sweeper real child processes never lose an archive mid-extraction. |
| `bun run verify:shared-libs` | Fixture trees for `lib/shared-libs`: duplicate dylibs across two fake venvs become one file identity (POSIX inode or exact NTFS File ID; store entry read-only, bytes saved exact), idempotent rerun, dry run changes nothing, different content with the same name/size is never merged, POSIX executable vs non-executable copies stay separate without imposing that bit contract on NTFS, weights merge only in `all` roots, `*.app` bundles and symlink escapes remain untouched, EXDEV (other volume) is skipped and reported with no temp left, and a Python process with the old file mmapped keeps reading the right bytes. POSIX atomically replaces the mapped path; Windows reports the locked path and a rerun converges after the handle closes. Four concurrent real processes still allow exactly one apply; SIGKILL between temp link and rename leaves every path with the right SHA and a rerun converges; a real platform-resolved Python venv and `pip install --force-reinstall` prove imports and that replacing one hardlinked venv does not mutate the other. |
| `bun run dedupe:shared-libs [--apply] [--json] [--root label=path]` | Dry run (default) prints the plan and bytes it would save; `--apply` hardlinks duplicates into `<data>/shared-libs/store`. Exit code 2 when another dedupe is running. `node scripts/audit-shared-libs.mjs` reports duplicates, bytes still wasted and bytes already saved by hardlinks. |
| `bun run verify:audit-shared-libs` | Fixture proof for the read-only audit, including hardlinked groups counted as saved (paths - 1 per inode). |
| `bun run verify:appstore-runtime-singleflight` | Verify `lib/appstore/runtime-singleflight.ts`: five parallel callers run the work once, a failure is shared then retryable, a dead holder's lock is taken over, and two processes sharing a lock run the work once. |
| `bun run verify:appstore-node-runtime` | Verify packaged App Store Node selection (and the bundled bun beside it: PATH resolution, `bun` preflight, pinned bun archive targets), Node/npm/npx pairing, PATH wiring, preflight use and tamper rejection. npm must not see `npm_config_nodedir` (npm 11 prints "Unknown env config"); node-gyp still gets the bundled headers through the `npm_config_node_gyp` shim. Packaged release smoke additionally checks the real resource. |
| `bun run verify:appstore-lifecycle-mcp` | Real stdio MCP→authorized HTTP route, strict schemas, Full-mode approval/denial, stopped-turn rejection, subscription failure, exact action/operation identity, duplicate/unknown handling, redacted output, and a temporary package-only app's real install→update→repair→uninstall with data preservation. Covers first-install-via-update rejection, receipt removal during approval, generic CapForge's post-uninstall schema, and malformed installer/native responses remaining unknown. Also tests shared native AI Trader dialogs, entitlement, rollback, concurrent mutation refusal and cleanup order. No user app, trading account or provider is mutated. Run with `verify:cortex-mcp`, `verify:cortex-skills`, `verify:appstore-routes`, typecheck and build; live native confirmation and packaged checks remain separate. |
| `bun run verify:appstore-lifecycle-mcp:electron` | Real Electron private HTTP bridge in temporary userData with no product side effects: missing/wrong/product-only authority and extra arguments are rejected; host-authorized status and cancellation reach the intended handler. This does not install or erase a real AI Trader account. |
| `bun run verify:appstore-registry` | Build a deterministic GitNexus fixture, verify signed registry/download/cache/provenance and reject forged signatures, wrong hashes, unapproved redirects, and linked archive entries, prove a signed `archive.authorization` entry sends its source token to the archive host and never to the redirect target and that a missing entitlement fails closed, then exercise generic install/status/uninstall through the real route with isolated engine bindings. |
| `bun run verify:whop-purchase-restore` | Native controller tests for missing/expired/partial cookies, Cortex/W3I target pinning, cookie events/polling, late reads/replacement/cancel/close/navigation/timeout, plus the existing hosted/license recovery fixtures. |
| `bun run verify:whop-purchase-restore:electron` | Actual Electron private cookie store, bridge, redirects, Stop and mounted React restore-hook callbacks/effect cleanup in temporary userData. Pages and license responses are fixtures; this does not claim an authenticated live Whop account or submit a purchase. |
| `bun run verify:appstore-purchase-restore` | Verify the exact Cortex/W3I Whop Software-app paths, product plans and hosted discriminators, checkout-receipt adoption, captured-license validation, wrong-product rejection without replacement, and owner-only atomic persistence. |
| `bun run sign:appstore-registry -- --input <unsigned.json> --output <registry.json> --private-key <chmod-600-ed25519.pem> --key-id <id>` | Offline registry signing utility. It validates the schema, signs the canonical payload, self-verifies with the derived public key, and never writes/prints private key material. |
| `bun run verify:windows` | Windows-hosted focused verifier aggregate, including the offline conversation/turn/realtime handoff gates, installed-App capability-index budget, transactional updater contract, and the signed-App-Store-only CapForge packaging boundary; authenticated `verify:realtime-relay` remains manual. |
| `bun run verify:windows-unpacked` | Bounded end-to-end smoke for a built unpacked Windows application. |
| `bun run verify:windows-local-release` | Local release entrypoint failure/restoration/publication fixtures and real archive mutation gates, without production publication. |
| `bun run build` | Production Next build. |
| `bun run start` | Start an already-built Next application. |
| `bun run electron` | Launch Electron against the expected app state. |
| `bun run clean` | Remove selected build output. |
| `bun run build:standalone` | Build standalone Next output, inject source-map debug IDs, and copy Electron assets. Voice copying requires the v5 model, worklet, and ordinary SIMD/threaded ORT loader and WASM pair; missing or changed assets fail packaging. Script copying excludes build/test/benchmark inputs, and the packaged tree must contain no externalized CapForge product source, MCP or fixtures. |
| `bun run dist:dir` | Build unpacked Electron output. |
| `bun run dist` | Build distributable Electron output. |
| `bun run verify:appstore-checkout-handoff` | Verify that checkout reveals Internal Browser and dismisses the App Store as soon as the URL is dispatched, does not wait for the remote page, keeps later load failures in the browser with receipt detection armed for Reload, and rolls back only a synchronous dispatch failure. |
| `bun run verify:appstore-billing-products` | Exercise local checkout/receipt/status routes and private-source authorization in separate Cortex and W3I processes, verifying fixed `productType`, owner-only license storage, and no fallback to another merchant on hosted errors. Uses hosted-response fixtures; live checkout still requires the selected merchant's hosted configuration. |
| `bun run verify:builder-appstore` | Verify the Builder add-on listing, source clone/dependency preparation, MCP install gating, fixed Electron development-run target and bounded automatic port selection, owner-only token/bridge-token handling, confirmation invariants, source-sync refusals, bundled release assets, and renderer wiring. Fully hermetic. |
| `bun run verify:builder-release-recovery` | Verify single-architecture release plans (build step, uploaded zips, embedded-version check, artifact validation, CallBot fallback), the `source-moved` retry block, retries keeping the failed job's signing and architecture, and the failure-excerpt line shown on a failed job. Fully hermetic. |
| `bun run verify:builder-release-driver` | Verify the generic split build/publish driver, target identity gates, declared artifacts, token isolation, prerelease metadata, and result markers against a temporary fixture. |
| `bun run verify:builder-product-channel` | Verify the explicit per-target own-build opt-in, owner/public/tag validation, CallBot token-free install redirect, and release-studio toggle wiring. |
| `bun run verify:callbot-release` | Verify CallBot's fixed official distribution policy, bundled token-free installer, exact manifest schema and negative cases, size/SHA/bundle/native-payload gates, quarantine removal ordering, prebuilt Builder artifact contract, safe uninstall ownership, packaged installer copy, and readiness repair guidance, plus the Windows manifest validator and Windows-capable release selection. This is hermetic contract proof; it does not download, install, or publish an app. |
| `bun run verify:cortex-builder-mcp` | Drive the `cortex_builder` MCP over stdio against a stub loopback bridge: tool surface including Electron development start/status/stop, bridge-token header, request bodies, job-log trimming, argument allowlisting, all-provider injection, and the push/run policy prompt. |
| `bun run verify:comp-crm` | Clone the pinned CRM commit, verify every overlay preimage/output/hash and the exact changed-file set, check receipt drift/tamper rejection, authenticated model pins, bounded inference/schema behavior, capability mint/reject/revoke, six setup plus 16 record tools, established-provider attach/cleanup anchors, serialized Antigravity/Grok restoration, CRM OAuth official-origin/output allowlists, fixed auto-create/External-testing consent plans, confirmation/one-shot wiring, DOM fixtures for filled-form submit, project-identity pinning and callback-to-Create advancement, native IPC, desktop-child lifecycle fail-closed behavior, and stdio/Electron syntax. `bun run verify:meta-engine` separately proves the Meta app-server bundle receives the scoped CRM bridge and generic selected App Store MCPs. Uses `COMP_CRM_VERIFY_SOURCE=/absolute/local/clone` for an offline source fixture. |
| `bun run verify:comp-crm-window` | Exercise the dedicated CRM host with mocked Electron windows/sessions and a real ephemeral IPv4-loopback lifecycle listener: sender binding, singleton/sandbox/no-preload policy, entitlement and saved-port rechecks, provider popup isolation, popup/COOP scoping, fixed OAuth setup and secret handoff, unsafe runtime and lifecycle-request rejection, lifecycle closure/barrier/idempotency, bounded orphan recovery, and absence of Internal Browser ownership. |
| `bun run verify:comp-crm:build` | Run the same checks, then frozen Bun install, upstream monorepo typecheck, and production builds for CRM Next, Nest, and Eve. This intentionally uses network/cache and can report database-unavailable diagnostics during Eve build without failing the produced artifact. |
| `bun run verify:cortex-builder-source-clean-live` | **Live, destructive only inside a generated temporary checkout.** Uses the saved App Store license to obtain the same short-lived `thisiscortex` source credential as Builder install, verifies request-before-confirm behavior, then fetches through `GIT_ASKPASS`, resets from `thisiscortex/Cortex-AI` `main`, reapplies the development app identity, commits the official source as one Cortex Builder commit on top of the kept private history, and installs its frozen Bun dependencies. |
| `bun run verify:cortex-builder-fullflow [preflight\|sync\|publish]` | **Live, not hermetic.** Drives the real add-on with a real `GH_TOKEN`: connect, select repository, optionally force-push the Develop checkout, preflight, then request-publish → confirm → build → GitHub release. `preflight` stops after the checks; note that it still creates the public distribution repository if it is missing. |
| `bun run verify:cortex-capability-context` | Start the read-only capability MCP against a temporary loopback fixture and verify its two-tool surface, per-surface allowlist including Cortex App Store development routing, arbitrary-path rejection, rendered guide read, packaged asset anchor, Codex spawn arguments, and the leased question path (no turn id in a leased spec; a call without Codex `_meta` is refused; `_meta.threadId` and turn id are forwarded). |
| `bun run verify:codex-session-leases` | Check `lib/codex-session-leases.ts`, `/api/codex-lease/resolve` and `/api/questions/request`: a lease is stable per thread and owned by processes (a replacement keeps it, the last exit ends it); it grants nothing without a running provider turn and is refused for another thread, an earlier or finished turn, an unknown, unbound or released lease; scoped leases read only their own credentials; app approval references follow the running turn; and the real CRM, Local Concierge and `cortex` MCP servers in lease mode send the running turn's credentials to a host fixture and refuse a stale `_meta` turn before any host call. |
| `bun run verify:claude-session-leases` | Check Claude session leases: one lease per session, authority only during a running turn, own-scope credentials, no mixing with Codex leases, questions and hook routing through the lease, and identical spawn inputs across consecutive turns with no turn id in CLI arguments or env. |
| `bun run verify:claude-held-sessions` | Check held Claude processes with a fixture CLI: reuse across turns (including a stable installed Chrome DevTools runtime lease), replacement on changed spawn inputs or transcript, one-shot when not requested or switched off, Stop, failures, death before and after the prompt, background follow-ups, idle activity, TTL, cap and release. |
| `bun run verify:skill-catalog-apps` | Install both package-only skill catalog add-ons from sibling/local checkouts and verify catalog counts, adapter validation, slash-picker routers, read-only MCP search/load/resource behavior, traversal rejection, and uninstall cleanup. |
| `bun run verify:approvals` | Verify canonical modes, atomic conversation-wide Approve all, downgrade prompting, strict legacy browser curl parsing, confidence thresholds, destructive one-step blocking, and exact two-step VI/EN voice phrases. |
| `bun run verify:browser-extensions` | Verify receiver-safe MV3 worker fetch, quiesced offscreen/worker/storage ownership before reload, paused workers resuming before runtime injection, auto-attached sessions being reused and detached sessions evicted, icon-only actions dispatching `chrome.action.onClicked`, and extension-created pages entering the Cortex tab model. |
| `bun run verify:cortex-mcp` | Start the action-only Cortex MCP against a temporary loopback fixture and verify all-provider injection, Builder exclusion, owner-only 60-second consume-before-serve handoff with no bearer in provider argv/config, grouped and manifest-backed browser payload mapping including element reads, ref/selector target xor, hover/select/drag, wait/settle and the 10-second cap, launch-signed capability validation/origin binding/non-disclosure, extension list/install/remove payloads plus Electron remove/toggle coverage, server-only exclusion, screenshot image output, active-call-only audio exposure, and the absence of model-originated microphone unmute. |
| `bun run verify:mcp-management` | Run the Phase-1 MCP-management domain/UI unit suite, unchanged neighbour snapshot, and real Cortex stdio MCP → authorized host-route E2E. Covers exact schemas, provider derivation, gating, rendered full-command/masked-env Allow/Deny/Reply-in-chat card, later-user-turn requirement, input replacement, expiry/foreign/one-shot state, protected/non-removable servers, `needs_auth`, redaction and voice exclusion without touching user CLI config. |
| `bun run verify:internal-browser-dom-targeting` | Verify Internal Browser live-viewport clamping, ephemeral ref format and bounds, redacted DOM-operation safety anchors, navigation invalidation, desktop type/press focus forwarding, validation-before-proxy ordering, the absence of the retired headless engine, explicit web-only `503`, and Electron JavaScript syntax. A real Electron fixture smoke test is still required for actual DOM/input behavior. |
| `bun run verify:internal-browser-page-window` | Verify renderer-only detach authority, bounded native pinch-to-zoom with no toolbar controls, same-`WebContentsView` detached continuity, redock preservation, and the immediate dock refresh contract. `bun run verify:internal-browser-native` additionally synthesizes a real Chromium pinch and proves ref click/type still work through its visual scale and pan offset. |
| `bun run verify:ios-simulator`, `bun run verify:ios-simulator-packaging`, `bun run verify:ios-simulator-packaged -- /path/to/Cortex.app arm64` | Verify simulator inventory minimization, main-window IPC binding, draft adoption/session deletion/device ownership, four-owner cap, launch/turn token authentication, expiry and aborting revocation, consume-before-serve capability handoff with no bearer in provider argv/config, human/agent action leases, seven base plus two approval-gated non-Plan build-job tools, host-enforced one-use build approval, bounded no-symlink Xcode discovery, credential-free child environment, temporary DerivedData cleanup, install/launch/readback event ordering, exact Claude transcript/tool-result deletion, Cortex-booted versus pre-existing device cleanup, JPEG/accessibility bounds, coordinate limits, stdin-only typed text, non-macOS behavior, exact MobileBuildMCP/AXe/framework pins, standalone copy, framework bundle reconstruction, architecture thinning and helper/framework/app signatures. A real macOS acceptance additionally requires Xcode with an iOS runtime: attach one shut-down device, drive real Claude and Codex MCP status/screenshot turns, approve and poll a disposable project build/run, detach/re-attach, then prove quit shuts down that Cortex-booted device without shutting down a device booted outside Cortex. Developer-signed directory proof does not replace Developer ID notarization/staple/Gatekeeper and physical packaged input. |
| `bun run verify:android-emulator` | Verify dormant startup and pane state, pane-close/deactivate, backend-suspend and detach ten-minute idle scheduling, reactivation cancellation, crash-safe exact-marker orphan recovery, graceful TERM/KILL exit proof with receipt retention on unproved shutdown, macOS/Windows-x64 SDK policy, Windows ARM64 fail-closed state, bounded AVD/adb parsing, external versus Cortex-owned lifecycle, detached-owner exclusion, two-owner cap, gRPC protobuf bounds/token discovery/per-call authorization/cancellation, authenticated launch arguments, newest-frame ACK/drop behavior, PNG/ADB fallback, coordinate/key schemas, stdin-only ASCII and clipboard-based Unicode typing, privacy-reduced UIAutomator projection, private MCP handoff, seven base plus two approved build tools, Gradle wrapper discovery, fixed Java invocation, temp build output, APK identity/install/launch/readback and one-use approval. Physical release proof additionally requires macOS and Windows x64 AVD boot/frame/input, WHPX preflight on Windows, provider turns, Gradle build/run, real idle expiry/reactivation, graceful quit cleanup and hard-crash/relaunch recovery. Cortex never downloads SDK/system images or accepts licenses automatically. |
| `node scripts/verify-internal-browser-recordings-ui.mjs` | Mount the production browser UI with scripted snapshots; verify Stop displays unsaved recordings in Actions, Save deduplicates Context and stored copies, removal clears both copies, and narrow light/dark EN/VI/FR rendering. The existing live native snapshot and Electron window remain separate runtime evidence. |
| `bun run verify:project-file-mentions` | Build temporary Git and non-Git projects under the user's home and verify home/symlink confinement, git and bounded-walk enumeration, ignore/Unicode/space/subdirectory behavior, partial/root permission handling where the OS enforces it, success/failure cache and single-flight behavior, mention detection/insertion, IME/race anchors, macOS usage descriptions, preload recovery wiring, and Electron syntax. |
| `bun run verify:skool-mcp` | Drive the installed Cortex-only Skool MCP against a loopback browser bridge fixture. Verifies credential-free spawn inputs, Builder exclusion, supplementary roster export/filtering and default-redacted CSV export, repeated/mostly-overlapping roster checkpoint protection, feed-engagement harvest pagination/resume/automatic completed-scan restart/explicit partial-scan refresh (authors, poll voters, likers, nested commenters, contributors, and hydration), source/completeness merging, the narrow Cortex download artifact link/path boundary, nested Skool response shapes, fixed login-page handoff, and the only allowed harvest write: exactly `POST /polls/:id/vote?idx=0` for an unanswered poll. It proves cancellation, vote changes, and post likes are not allowlisted. |
| `bun run verify:artifact-download` | Verify that a standard `sandbox:/absolute/path.csv` transcript link renders as a download control and that the attachment route accepts only a bounded regular CSV beneath the canonical user-home or temporary root. |
| `bun run verify:local-llm-agent` | Verify the shared runtime/model catalog (including Qwen3.5-27B and Hugging Face-backed Qwen3.8-27B alias resolution), runtime-specific model validation, the isolated tool-calling probe, and the scoped Local LLM agent route/skill anchors without downloading a model. |
| `bun run bot` | Start the optional WhatsApp worker directly. |
| `bun run subscriber` | Start the optional subscriber worker directly. |
| `bun run verify:openbot-ag-ui` | Exercise the OpenBot coworker handler directly with fake engines: authentication-before-body-read, content type and complete supported-shape rejection, byte/count/schema limits, chronological text and frontend-tool SSE, transport cancellation, and provider-error/diagnostic redaction. No Docker, provider login, or network request is used. |
| `bun run verify:openbot-appstore` | Run the full hermetic OpenBot App Store/dashboard/policy/MCP verifier, then the direct AG-UI contract verifier above. |
| `bun run verify:system-prompts` | Verify provider/system-prompt routing, including installed-app no-AI, AG-UI-first and explicit manual-key-fallback authoring contexts. |
| `bun run verify:sites-hosting` | Verify explicit Sites Hosting invocation, hidden-memory/Builder exclusion, real stdio MCP→guide handler, static schema/JSON/private-file rejection, committed-blob archive bytes and credential-safe source push. Git transport is a fixture; it does not publish a Site or prove hosted latency. Run with `verify:cortex-skills`, `verify:cortex-capability-context`, `verify:system-prompts`, typecheck and build/copy inspection. |
| `bun run verify:ponytail` | Verify default-off native Ponytail modes, Cortex precedence guardrails, typed/draft/realtime wiring, session persistence/adoption, and provider system-prompt routing without installing upstream hooks or plugins. |
| `bun run verify:codex-app-server-lifecycle` | Run a fake app-server through sequential token-varying durable turns and an exact writer-lock conflict. It proves dedicated process ownership, termination-before-settlement, one-attempt typed conflict mapping, and the post-`turn/start` settlement guard without touching a real rollout. It also covers held processes for background terminals (`lib/engines/codex-held-threads.ts`): a turn that leaves terminals keeps its process and writer, the next turn and goal/rename/compaction reuse that pid, incompatible spawn options terminate the holder first, failed/aborted/timed-out turns and failed or silent terminal lists never hold, the poll releases a holder once its terminals are gone, the LRU holder is evicted past four, and `disposeAppServerPool` ends all holders., an idle-hold turn keeps its process with no terminals and the next turn reuses it, opening the chat (touch) keeps it past the inactive TTL and inactivity then releases it, a turn without `idleHold` never holds idle, absent/inherited/generic-env `CODEX_HOME` is pinned to `CODEX_HOME_DIR`, and an explicit `codexHome` option is kept. |
| `bun run verify:local-concierge`, `bun run verify:local-concierge-renderer`, `bun run verify:local-concierge-mcp`, `bun run verify:local-concierge-native`, `bun run verify:local-concierge-call-audio` | Verify Local Concierge's domain/store/user-evidence/redaction, direct-number staging/recovery, deterministic English/Vietnamese/French/German/Spanish one-message automatic authority, unsupported/ambiguous prompt rejection without a staged review fallback, retained internal/no-store compatibility privacy, MCP capability/isolation, renderer-bridge loopback/owner/privacy boundary, Electron/native handoff, exact main-frame audio/output permission policy, the no-argument read-only BlackHole client-contention guard, one-use media start, an English-only fixed disclosure policy whose resolved BCP-47/explicit language applies to the whole spoken call, and isolated no-env/no-MCP/no-tool Realtime policy. The owner-route fixture holds native readiness open and proves a supported direct tool promptly returns one idempotent scheduled campaign, while unsupported input creates no campaign or scheduler/dial; a background-start rejection persists a sanitized recovery event. The live sidecar fixture separately holds a real maximum 25-second `wait_for_campaign` response and proves it fits inside the 35-second transport envelope. The Call Audio aggregate covers Cortex and closed dual-BlackHole development routing (with production rejecting BlackHole), exact browser device/no-fallback/mute-first behavior, normal and live bounded-observer/single-I/O-owner/SPSC/shared-clock/epoch driver contracts, temporary unsigned dev-package expansion, fixed-path/signature/receipt/hash production doctor, bounded exact CoreAudio evidence, credential-free Developer ID/notary/staple/Gatekeeper release-policy rejection, and optional packaged-resource/top-frame Installer IPC. It does not create/install a production package or prove dialing, Continuity, connection, physical audio, acoustic quality, consent, Installer/restart lifecycle, or a real GPT Realtime conversation. The host and CoreAudio process tests may require a normal local non-restricted environment. |
| `bun run verify:local-concierge-windows-phone-automation` | Verify the Windows fixed-selector Phone Link UIA runner, sealed-target adapter boundary, independent feature flag, Electron/preload diagnostic reduction, and MCP scheduling branch. It is hermetic and does not launch Phone Link, dial, hang up, or claim real call-state evidence. |
| Existing Local Concierge Windows tests and verifiers (no separate inbound script) | `electron/local-concierge-windows*.test.js`, `electron/local-concierge-host.test.js`, `electron/local-concierge-main.test.js`, `electron/main-media-permission-policy.test.js`, and `scripts/verify-local-concierge-business-realtime-isolation.ts` cover the incoming watcher/Answer predicate, shared interlock, host contract, exact hidden-renderer media permission, disclosure/output-energy capture gate, isolated result tool, note boundary, and cleanup ordering. These are deterministic integration checks; a controlled consenting call on the supported Phone Link build is still required to prove the real Answer surface and bidirectional acoustic route. |
| `bun run verify:local-concierge-windows-voicemeeter-engine` | Verify the fixed VoiceMeeter Banana engine API calls, VAIO/AUX-to-B1/B2 readback contract, communications-default route source policy, and development-only driver decision. It does not install vendor software or prove a physical audio round trip. |
| `bun run verify:call-assistant` | Verify the closed macOS/Windows dependency plans, transient Windows installer contract, shared platform grant list/appliers, launcher grant ordering, restart IPC boundary, generated privileged helper/script safety, immutable packaged grant/guard asset copy and post-pack assertions, packaged resolver fail-closed behavior, and no mutable-state guard-source fallback. It neither runs Homebrew/vendor installers, requests elevation, restarts Cortex, changes CoreAudio, opens Phone, nor proves a call. |
| `bun run build:local-concierge-call-audio-dev-package` | On macOS only, build the compile-gated live driver in a private temporary directory, ad-hoc sign it, and emit an unsigned `CortexCallAudioDevelopment.pkg` at `PKG_PATH` (or the driver's ignored local build directory). This is an operator action, not a verifier: it does not install/open the package, write the HAL directory, restart Core Audio, select Phone devices, or prove a call. |
| `bun run verify:local-concierge-call-audio-release` | Run the credential-free release-policy suite. It checks identity roles/Team ID, hardened runtime/timestamp requirements, script-free strict package policy, notarization/staple/Gatekeeper anchors, receipt schema, and no install/load mutation; it creates no signed artifact and accesses no release credential. |
| `bun run verify:local-concierge-call-audio-packaged` | Build twice and compare the universal read-only CoreAudio doctor, enforce its no-mutation/no-argument/exact-schema policy, then verify exact package/manifest/digest/doctor resource schema/version/Team/hash/real-file containment, before-signing copy, tamper/symlink rejection, absent-only Finder-launch flag defaults, packaged macOS-only registration, trusted-main-frame sender binding, exact-endpoint advisory ready status, stable states, and fixed package open. It does not run Installer or authorize Realtime from the advisory status. |
| `bun run verify:antigravity-readiness` | Verify an inconclusive `agy models` probe runs off the turn path while completed missing/signed-out failures still fail closed. |
| `bun run verify:voice-response-policy` | Browser regression for final-only local TTS on 100 varied English/Vietnamese streams, Stop/error, duplicate completion and narration timer cleanup; includes the production TTS request boundary. Requires installed Chrome/Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; physical mic/speaker acceptance remains manual. |
| `bun run verify:realtime-voice` | Verify local voice speech sanitization, multilingual Live voice routing and local-only compact microphone transcription, safe confidence-gated spoken approvals, balanced/session model policy, legacy Fast migration and disabled-model fallback, fresh-draft/adoption guards, audio-control audit anchors, repair/provisioning/packaging anchors, and persisted conversation permission-mode routing without recording audio or making real network requests. |
| `bun run verify:voice-passive-capability` | In a fresh isolated state root, exercise the real local capability GET and confirm passive composer discovery never starts Pocket. For extraction work also run `node --test electron/voice-main.*.test.js electron/voice-runtime-*.test.js`, then use exact STT/TTS archives with `scripts/verify-voice-runtime-installer.mjs` on a supported Mac to check hash, extraction, import, first PCM and idle cleanup. The browser fixture in `scripts/voice-composer-fixture.tsx` supports computer-use checks of missing-runtime dialog and progress without mic or provider traffic; its simulated installer is not a release proof. |
| `bun run verify:voice-tts-idle` | Against a protocol-compatible fake Pocket daemon in an isolated `voice-tts` root, validate bounded lease ingress, cross-origin rejection, real PCM frames, retention while active, idle child exit after release (and `.daemon.lock` release), delayed-request tombstone and cold restart. Test mode shortens the idle period; production uses 60 seconds. |
| `bun run verify:voice-model-gate` | VoiceModelGate without a model download: manifest/sha pins vs `tts_pocket.py` and `electron/voice-pocket-install.js`, Intel-Mac gate, consent, bad archive members / corrupt `.partial` / wrong sha refusal, `.partial`+Range resume, cancel-then-resume, archive deleted after install, readiness readback (model + runtime + clone state), capability `codex_not_signed_in`/`localVoice`, model-route security, `needs_voice_model` 409 vs hosted 204, and prompt structure (<=300-line files, reused Codex card, token-only CSS, en/vi/fr parity). |
| `bun run verify:voice-single-instance` | Real OS processes using the shared cross-platform Python resolver: 6 callers -> one fake-Pocket daemon and one owner pid; SIGKILL of the owner -> no orphan, stale lock recovered; recycled pid is stale where the OS exposes process start time (Windows proves its documented live-pid fallback); 12 racers -> one lock winner; 5 downloaders -> one transfer, archive deleted, no staging leftovers; killed downloader resumed by Range; one prompt for 25 triggers/2 hosts. The lock poll timer remains referenced while waiting so Bun/Windows non-owners resume after release. Proves process/lock/transfer behaviour, not audio quality. |
| `bun run verify:uninstall` | Hermetic macOS uninstall proof under a temporary HOME and Applications dir: the `install.sh` footprint writer rewrites identity and merges records across runs (mode 0600); `uninstall.sh --dry-run` changes nothing; no terminal and no `--yes` refuses; `--keep-data` removes the app, Cortex's Claude Desktop hook (through the real `uninstallHook()`), installer-made links and marker-owned Codex/Claude skills (Obsidian, MCP Creator) while user hooks/links/skills, data and preferences survive; a full run removes app/data/.env/userData, the bundle ID's Preferences plist and Caches and, with `--remove-runtimes`, the downloaded Bun, but keeps shared skills while another product's data dir exists; footprints naming `/`, `/tmp` or a foreign config are refused before any deletion. Without a footprint, a non-default pinned data dir or one with no `settings.json` is refused (those cases run with `--dry-run`, because the default app would be the real `/Applications` bundle), and a copy staged in `TMPDIR/cortex-uninstall-*` removes itself after a real run. Never run `uninstall.sh` by hand on a scratch HOME without a footprint pointing at a fixture app: `/Applications` is shared with the real install. `uninstall.ps1`/`install.ps1` are parse-checked only where `pwsh` exists; the Settings → Apps entry and Windows removal need a Windows host. For a packaged proof, build a renamed `CortexE2E` (set `build.productName`/`build.appId` in a clone's `package.json`, not `products/cortex/profile.json`), install it with `CORTEX_LOCAL_DIR` on a temporary `HOME` plus `CFFIXED_USER_HOME`, and set `CLAUDE_BIN`/`CODEX_BIN`/`AGY_BIN`/`GROK_BIN` to stubs: `install.sh` rebuilds `PATH` with system directories first, so PATH shims alone do not stop it from updating the real npm-global CLIs or opening the app through the real `open`. cfprefsd still writes `~/Library/Preferences/<bundle id>.plist` in the real home. |
| `bun run verify:app-uninstall` | Settings → Uninstall without a real app: packaged identity only from a `.app/Contents/MacOS/<same name>` or Windows `.exe` `CORTEX_NODE_BIN` (dev, foreign and relative paths rejected); `not-packaged`, `unsupported-platform` and `script-missing`; installed App Store apps listed from settings; a stand-in `uninstall.sh` started detached from a temp copy outside the data dir with `--yes --product Cortex [--keep-data]`, the minimal PATH and no inherited `CLAUDE_CODE_*`, its output in the log; the route answers 403 without the intent header or cross-origin, 400 without a boolean `keepData`, 409 on a development server; App Store removal maps catalog products to native (AI Trader), none (`flag`) or server, polls a server uninstall to success, stops on an error state or 409, skips a product the server runs no lifecycle for, and honours a cancelled AI Trader confirmation. Clicking the real button needs a packaged build — use the renamed `CortexE2E` recipe in the `verify:uninstall` row. |
| `bun run verify:voice-migration` | The legacy-voice cleanup on a temp tree: dry run changes nothing, apply removes only Qwen leftovers + the sha256-identical duplicate Pocket weights + the stale `voice-tts` ledger claim, a shared HF-cache copy and a lone copy are kept, second run is a no-op, and server startup owns the route-independent retry anchor. `bun run migrate:legacy-voice` prints the dry run against the real home (`--apply` performs it). `bun run verify:support-bundle` additionally executes the generated Node updater runtime, checks its exact keep/remove matrix and idempotent marker, and asserts macOS/Windows installer ordering before relaunch. |
|
| `bun run verify:voice-live-release` | On Apple Silicon macOS 26 with the MLX model already cached, fetch the pinned public STT/TTS v0.1.1 archives and separate Pocket model through the production installers into a fresh temporary root. Require exact download progress, integrity checks, offline model/profile qualification, STT PCM/idle cleanup and TTS PCM; remove the temporary runtime afterward. This is a live network/platform gate, not ordinary CI. |
| `bun run verify:voice-conversion-protocol` | Run the model-free stage-01 voice-conversion protocol bench against the fake pass-through daemon. Covers versioned framing, bounded PCM, stream ordering, generation reset, and clean shutdown; it does not qualify a backend or enable voice conversion. |
| `bun run verify:voice-conversion` | Verify the policy snapshot, additive setting, exhaustive resolution copy, manifest/status fail-closed behavior, and unavailable conversion service. Real-model and acoustic gates remain opt-in. |
| `bun run verify:realtime-draft-adoption` | Verify that a persisted native Codex draft emits exactly one canonical adoption event, remains pending without a rollout slug, and is idempotent on repeated completion edges. |
| `bun run verify:realtime-voice:packaged` | Inspect an unpacked `dist:dir` Cortex app and confirm the standalone MLX/Whisper STT daemon, release/update managed fallback provisioner, the bundled Pocket daemon script, 17 MB cloned-voice state (sha256-pinned) and model YAML, and the absence of the 219 MB Pocket `model.safetensors`/`tokenizer.model`, pitch-preserving SoundTouch AudioWorklet, and the four selected VAD/ONNX route assets under `standalone/voice-assets/`. Set `CORTEX_VERIFY_VOICE_DAEMON=1` after local STT setup to start the packaged daemon through the production resolver and require `ready`; it defaults to Cortex's macOS `userData` runtime, or accepts `CORTEX_STT_RUNTIME_DIR` for an isolated runtime. |
| `bun run verify:codex-realtime-voice` | Live authenticated compatibility smoke test for Codex's experimental `thread/realtime/*` app-server surface. It enables the feature only for the spawned child, verifies voice discovery plus the current `v3` WebRTC start request, and requires `codex login`; do not run it in ordinary CI. The companion `verify:realtime-relay` discovers an advertised provider model for its own threads, so a non-runnable user-configured UI alias cannot invalidate the protocol probe; it never changes user model configuration. |
| `bun run verify:read-aloud` | Deterministic Read Aloud/recovery contract check: WebRTC protocol policy, speech sanitization/chunk bounds, same-origin action route, isolated app-server lifecycle, final-answer-only UI, Live voice exclusion, Sentry handled-error boundaries, Read Aloud feature incidents, and MCP manager Diagnose/Self-fix wiring. It makes no provider request and plays no audio. |
| `CORTEX_READ_ALOUD_ORIGIN=http://127.0.0.1:<port> bun run verify:read-aloud:live` | Launch a hidden Electron renderer against an already-running Cortex development server, negotiate the real output-only Codex WebRTC route with a generated zero-gain input track, invoke `appendSpeech`, require a remote audio track plus at least 2 KiB of inbound RTP, then stop and reap the session. Requires `codex login` and real network access; audio is not sent to speakers. |
| `bun run verify:realtime-relay` | Live authenticated A/B/B1/B2/B3/C/D/FINAL probe for an ephemeral Codex speech thread: multilingual one-tool handoff, write-canary confinement, read-request/no-leak and environment scrub, WebRTC SDP, intentional `thread/resume` guard, bounded teardown, and child-process reaping. Requires file-based `codex login`; keep it out of ordinary CI. |

For permission/browser acceptance, test both development and packaged Electron:
Default prompts, action-scoped Always allow, conversation-scoped Approve all
through restart, isolated Full access, a 50-action browser mix with zero generic
approval cards, and an unrelated shell/network request that still follows the
selected mode. Repeat Realtime with local STT available/unavailable, VI/EN
two-step Approve all, destructive one-step rejection, Full transition restart
now/next-call behavior, and macOS microphone permission denied/allowed.
| `bun run verify:cinematic-filter` | Bundle the production native-node voice graph into a hidden Electron `OfflineAudioContext`, require a non-silent dry path below 10 ms, prove exact dry bypass plus an obvious latency/level-aligned robot character and room tail on a speech-like fixture, verify muted-first raw handoff anchors, report the compressor's measured share, and check live AudioContext fallback cleanup anchors. No microphone or network request is used. |
| `bun run verify:realtime-chat-ui` | Deterministically exercise realtime bubble/work reduction, mirrored SSE/WebRTC dedupe, replay, barge-in, relay aliases/noise filtering, typed-row isolation, terminal state, and partial provider-poll ordering. No microphone or network request is used. |
| `bun scripts/verify-session-transcript-renderer.mjs --composer-toolbar-only` | Mount the production composer in an isolated Electron profile and verify its +/voice/model/reasoning ordering, pinned dictation/Send, visible quota footer, grouped action/records callbacks, grouped menu and model-popup bounds, native-view occlusion, callbacks and retained state, draft-preserving manager actions, and dictation hidden through a voice error until manual Stop. Covers both themes, three font scales and 360/600/900px columns; microphone permission is a denied fixture and no provider/network request runs. Full/popup checks also run the narrow-column smoke matrix. |
| `bun scripts/verify-session-transcript-renderer.mjs --composer-voice-stop-only` | Use the real mounted composer with a test-only realtime transport to prove manual Stop and the host's terminal closed event restore dictation and remove ghost Stop; executor completion, connection errors and late events from an old call cannot unhide dictation in a still-selected/new call. No microphone, provider or network is used. |
| `bun run verify:voice-executor` | Offline checks for bilingual safe-speech construction, secret/path/argument exclusion, no generic acknowledgements or timed/repeated busy speech, factual discovery and changed activity in both realtime and local narration, shared request-restatement policy across prompts/personality updates, delegated-task playback gating (first-chunk ordering, fast result during preamble, host sentence completion, stale/replayed cues, barge-in and mirrored transcript suppression), manual Deaf/phone-media isolation, changed live Builder phases, the token-free Builder progress snapshot injected on voice handoff/steer, rolling speech budget and overlap suppression, structured durable Stop/status/steer plus direct End-call/Mute/Deaf tool policy with no keyword classifier, and guards around the serialized speech/queue/prewarm paths. No login, microphone, or network request is used. |
| `bun run verify:jarvis-context` | Aggregate hermetic Jarvis context gate: canonical cross-call identity/isolation and draft adoption, exact finalized-transcript relay handoff, query-aware bounded read-only current-session history without provider resume, typed/voice Memory parity, provider-session recall, executor policy and browser/runtime context. It uses disposable state and no microphone, provider login or network. |
| `bun run verify:voice-relay-handoff` | Verify transcript-first/tool-first correlation, call-id handoff precedence, stale small-talk invalidation, bounded fallback, consumption, abort/clear cleanup and hidden untrusted relay interpretation without logging transcript text. |
| `bun run verify:jarvis-memory-parity` | Write one constraint into a disposable project Memory store and prove typed and realtime voice inject the same bounded hidden block while an unrelated project receives none. |
| `bun run verify:jarvis-session-read:live -- <codex-session-id>` | Live authenticated semantic proof for text-to-voice context: read the real target session without resuming it, require the real relay model to call `read_session` exactly once with no session selector, return the bounded query-aware packet, and assert the final answer contains precommitted session facts. It reads but never mutates the target session and requires `codex login`. |
| `bun run verify:realtime-browser-context` | Verify realtime browser context origin safety, Cortex/Jarvis personality normalization and prompt boundaries, compact durable guidance, spoken browser-intent routing (including native handoff classification), Builder/Cortex browser isolation, and non-browser executor routing without making a network request. |
| `bun run verify:session-export` | Verify full-session and selected-turn export chronology, timestamp selection, long histories beyond the UI window, Antigravity/Grok/Kimi full-read routing, source-message counts, hidden runtime/reasoning/media omission, credential redaction, partial-turn handling, UI/route anchors, and invalid selectors without touching provider transcripts. |
| `bun run verify:subagent-transcripts` | Use redacted Codex/Claude parent and child fixtures to check coordination rendering, completed child discovery, inherited-context trimming, nested parent binding, unsafe IDs, catalog hiding, bounded child paging/search, export sections, and URL punctuation. |
| `bun run verify:subagent-open-performance` | Verify process-global revision cache invalidation, caller-isolated registry rows, route `Server-Timing`, and representative plain/zstd children with large hidden payloads but only ten visible messages. It records five warmups plus 30 content-free timing samples and asserts warm opens add no normalization/decoder work. Renderer debounce, deferred nested discovery and nonblank SWR reopen run in `verify:chat-markdown:surfaces`. |
| `node scripts/bench/ui-request-render-bench.mjs --scenario subagent-open --label <label> [...]` | Against an owned production standalone or explicit owned `--url` plus an empty dedicated `cortex-ui-bench-fixture-*` root under OS temp, create a disposable 2 MiB Codex parent/child fixture and record 5 warmups plus 30 renderer-reload and 30 warm-reopen drawer samples: click-to-first-row/settled paint, requests, `Server-Timing`, duplicate/byte/DOM/React counts, source hashes and environment. It writes no transcript content. |
| `bun run verify:muse-code-subscription` | Hermetic Muse turns, native/legacy sub-agent lifecycle, projection repair and login checks; also verifies shared-host per-workspace routing, quota polling that never starts or pins a host, incremental parent discovery and parent-bound child paging. |
| `bun run repair:muse-code-projections --all` or `bun run repair:muse-code-projections <slug> <sessionId>` | Explicit one-off rebuild of Cortex's Muse projections from MSP history. Set `CORTEX_PROJECT_DIR` to the intended state root. Active/locked, incomplete, truncated or mismatched reads preserve the old projection; this command never edits provider logs. |
| `bun run verify:realtime-continuity` | Verify canonical realtime speech continuity across different ephemeral relay thread IDs; product/provider/home/session/cwd isolation; one-time draft adoption with conflict fail-close; duplicate suppression, failed-start cleanup, copy isolation and bounded per-conversation/global storage. |
| `bun run verify:session-settings` | Verify the process-global per-session settings cache observes external file replacement/mtime changes, keeps legacy Ponytail state off, persists/adopts explicit Ponytail choices, migrates the former Off filter default to Jarvis robot DSP once, migrates legacy realtime personas to Cortex, preserves later explicit choices, and does not expose its internal marker. It also proves provider/home/session-scoped fork child rows do not copy or remove a legacy parent, the same ID has isolated Codex/Claude settings, and ambiguous legacy fallback fails closed. |
| `bun run verify:session-turn-gate` | Verify typed turns, relay/native realtime executor work, and context compaction cannot overlap on one provider-owned session while different providers/sessions remain independent; also covers provider-wide CLI-update visibility, native startup/handoff leases, non-empty matching completion proof, typed Codex turns between handoffs, collision/pending-handoff fail-close behavior, Stop's late-tool guard, relay approval/environment isolation, active-reader idle protection, bounded executor replay payloads, process-group termination proof, and the Windows `taskkill /T` child-disappeared race without weakening access-denied or live-leader fail-closed behavior. |
| `bun run verify:meta-engine` | Hermetically verify Meta's host-owned model-selection guard, explicit 1,000,000-token app-server context metadata, isolated home/MCP manager context, namespaced rollout claims, skill installation/discovery, dynamic automation ownership, shared Codex-harness capability attachment, current Muse pricing and isolated-rollout usage parsing, plus the loopback credential proxy's path/model/JSON allowlist, concurrency/rate/byte limits, hostile upstream-error redaction, Cortex-only trust gates for catalogs/Council/session/context/error-fix/realtime routes, streaming relay, filesystem modes, and no-secret forwarding invariant. It requires loopback binding. |
| `bun run verify:next-output-isolation` | Verify each `next dev` port uses its own `.next-dev/<port>/` tree and derived tsconfig, production/packaging keeps `.next/`, Windows development disables multi-GiB webpack cache packs without changing macOS/Linux, and generated development paths cannot rewrite root TypeScript configuration. |
| `bun run verify:turn-models` | Verify effective model results, goal/done semantics, normalization, and transcript attribution. |
| `bun run verify:external-codex-live` | Verify progressive Codex rollout reads, lifecycle/freshness state, reasoning de-duplication, commentary, tools, and revision invalidation. |
| `bun run verify:conversation-project` | Verify conversation-project behavior. |
| `bun run verify:steering` | Verify mid-turn steering. |
| `bun run verify:git-review` | Verify immutable Git artifacts, durable latest-finalized selection that ignores running/legacy records, zero-file/stopped/undone mapping, provider-query preservation, survival after Git GC, idempotent finalization, draft identity adoption, nested untracked files, conflict-safe Undo and repeated-Undo rejection using a disposable repository state root; then prove live change cards survive canonical transcript reconciliation without moving old history onto a newer turn. |
| `bun run verify:git-review:layout` | Mount the production Split diff and global CSS in Chromium, measure real `clientWidth`/`scrollWidth` at 1000/700/520/360 px, and verify full long-token text, unequal delete/add pairing, meta/hunk structure, side-by-side alignment and narrow Before/After stacking. Requires Chrome/Chromium and loopback binding. |
| `bun run verify:git-review:last-turn` | Mount the production durable `Last turn changes` card and global CSS in Chromium; verify reload hydration, newest-running fallback, transcript dedupe, finalized refresh, exact Review target, Undo refresh, transient-failure retention, zero-file stopped state, legacy exclusion, provider-query retention and no horizontal overflow at 1000/520/360 px. Requires Chrome/Chromium and loopback binding. |
| `bun run verify:context-compaction` | Verify the per-session compression lock, Codex app-server resume-before-compact ordering plus terminal-notification completion, and credential-free Grok/Kimi native compression fixtures. |
| `bun run verify:session-system-notifications` | Verify bounded task/approval/question metadata, request-final completion, shared question approval/answer validation/Stop-to-null behavior, actual broker/route goal continuation, caller exclusions, draft adoption, native consent/revocation/version policy, focused preference matrix, private custom-sound protocol, exact-owner activation, silent native delivery, one-shot sound, and cleanup. |
| `bun run verify:sidebar-folders-and-notifications` | Verify cached display-name validation/scoping/pruning/corrupt recovery, Claude native title append/reset, Codex/Meta reset refusal plus cached active guard and title fallback, total provider policies, folder deletion plus best-effort mutation reconciliation, notification save/i18n anchors, generated sound assets, safe labeled toast payloads, per-event failure consumption, focused surface routing, batch permission reads, main-owned schema-v2 custom-sound lifecycle, and a focused mounted renderer pass for outside-release volume gestures. |
| `bun run verify:notification-permission-electron` | Compile the macOS adapter when applicable and load it in isolated Electron; prove a passive Chromium read does not grant consent and native status can be queried without requesting permission or showing a notification. Does not prove signed OS Allow/deny/delivery/click behavior. |
| `bun run verify:windows-notification-registration` | Real Windows Electron Shell/WinRT proof using only its own temporary identity: reproduce missing `Setting`, repair the shortcut, require explicit Allow for the silent suppressed first toast, verify its removal and subsequent passive readback. Does not change OS blocking preferences or prove user-visible delivery/click behavior. |
| `bun run verify:session-sidebar-activity` | Verify the active session-turn-gate projection, bounded no-store activity route, provider-safe working keys, and mounted virtualized sidebar transitions. |
| `bun run verify:session-transcript-renderer --chat-popup-only` | Focused Electron renderer matrix: peer lifecycle/replay/Stop, cross-window inline approvals, popup controls and file-only sends, and Open with hover/click across themes and font scales. Uses intercepted routes and an isolated profile; no provider message or real app launch. |
| `node --test electron/project-open-with.test.js` | Installed-app discovery, launch-time rechecks, workspace/top-frame binding, canonical directory validation, fixed argv and file-manager failures. |
| `bun run verify:chat-popup` | Verify popup URL bounds and fake-Electron controller sender/ready, one-per-identity reuse, independent windows, constrained navigation, close, and disposal, plus the shared live-turn broker. |
| `bun run verify:cli-updates` | Verify CLI update parsing, CSRF/API validation, Codex/Local active-turn protection, override safety, Kimi official-bootstrap/missing-`uv` behavior, and installer policy anchors. |
| `bun run verify:agent-model-discovery` | Compare reverse JSONL model hints with the legacy reader, including Unicode/large/partial records; verify recent-tail read volume, configured/disabled-model fallback and coalesced local CLI discovery. The mounted renderer suite covers discovery ordering after history, drafts/setup/errors and rapid provider navigation. |
| `bun run verify:fast-mode` | Verify global provider preference normalization/PATCH validation, chat-only Claude/Codex capability discovery, final-model route derivation, provider isolation, Claude's single settings JSON, Codex's turn-only exact tier/default sentinel, and static main/popup save/rollback guards. It must also prove unsupported models and excluded/headless surfaces receive no Fast activation and that Cortex never retries a rejected/fallback turn. This command is a required implementation gate; run the mounted `--composer-toolbar-only` and `--chat-popup-only` renderer checks beside it for behavioral UI proof. Restricted sandboxes can block required loopback/Electron regressions with `listen EPERM` or renderer exit `134`; retain that first result and rerun in the approved outside-sandbox context. Hermetic success still does not replace real development/packaged Electron Claude/Codex turns and benign Computer Use readback. |
| `bun run verify:app-update` | Verify the macOS self-update validates latest-release redirects, stages release assets before quitting, relaunches immediately after the app/support swap, and keeps the exit failsafe and progress labels. Normal updates pass `CORTEX_INSTALL_LOCAL_VOICE=0`; only the explicit repair passes `1`. Provider CLI updates use their separate guarded installer path. |
| `bun run verify:trading-safety` | Passive MCP startup/list/health tests; offline migration absence/upgrade/drift/retry/failure and unsafe paths; 18 Claude-runner turns with a fixture CLI, 144 seven-engine adapter calls, auxiliary app-server defaults and process cleanup. Runs before every standalone build. The fixtures do not open Desktop, use accounts or claim physical provider proof. |
| `bun run verify:dopamine-appstore` | Verify the complete Cortex-bundled trading source, address/API-wallet validation, owner-only credential persistence, safe runtime defaults, TradingView MCP readiness plus usable-chart-target/indicator-label patches, secret/monitor-token containment, and curated catalog reconciliation in isolated state. |
| `bun run verify:w3i-hedge-fund-appstore` | Verify pinned provenance/`.env` exclusion, removal of legacy secret/key/cross-chain surfaces, exact-amount and official-SDK signing vectors, W3I branding/CSP, complete static runtime, exact standalone copy policy with missing/extra/symlink/hardlink/tamper rejection, curated native-app listing, read-only MCP live self-test and all-provider registration, subscription-gated IPC, sandbox/no-preload boundary, dedicated partition, external-popup policy, and uninstall-time profile erasure. |
| `bun run verify:w3i-auction` | Verify the independent API 1.4 bundled package (v0.3 or newer), Robinhood testnet and mainnet network/factory/code-hash pins, fee-aware action/withdrawal rules, factory-created-auction write restriction, MetaMask-only write wrapper, seven-tool MCP/self-test with no signing or submission path in the product domain, the declared `auction-metamask` skill and its approval workflow reaching a session's capability list, Web3 shelf registration, entitlement-resolved surface delegation, loopback-only wallet-backed window, popup sender isolation, and scratch install/uninstall. Set `CORTEX_APP_SOURCE_W3I_AUCTION` when the checkout is not the default sibling. |
| `bun run verify:w3i-one-tap-sell` | Verify the independent API 1.4 bundled package and link-free standalone runtime, manifest-declared nested Next runtime dependency staging, fixed upstream provenance, blank credential examples, exact MetaMask/Phantom/Slush/UniSat store identities, EVM/Solana/Sui/Bitcoin provider adapters, Sui gRPC/Cetus and Relay/Jupiter execution anchors, 60-second SHA-256 Sell/BuyBack review binding, stop-on-first-failure execution, six-tool read-only MCP/self-test with no executable transaction output, Web3 shelf/artwork registration, entitlement-resolved loopback window, sender-isolated wallet setup/popups, and scratch install/uninstall. Run `pnpm verify` in the sibling product checkout first; set `CORTEX_APP_SOURCE_W3I_ONE_TAP_SELL` when it is elsewhere. Production release additionally requires credential rotation, license authorization, signed hosted registry/listing deployment, and real mainnet wallet approval/readback checks. |
| `bun run verify:sweet-wallet-dashboard` | Verify the Web3Intelligence Earning Dashboard W3I core sidebar/onboarding entry, four top-level app tabs, signed-out relay app binding, signed-in refresh/validation app switch, RPC-only Configuration UI/API, schema-v1-to-split-state migration, hidden managed Alchemy defaults, one-time Google relay launch, numeric callback-port/fixed-loopback boundary, per-attempt RSA/state/nonce and authenticated encrypted completion, absence of Desktop credentials/code exchange, explicit Apple relay prerequisite, mobile-dashboard GraphQL/provider API inventory, read-only/credential boundary, owner-only redacted configuration/auth state, fixed-view routes, six-tool active-app MCP self-test, all-seven-provider registration and Codex pool identity, sandboxed native lifecycle, sender checks, no subscription gate, and reset cleanup. The verifier performs hermetic relay-encryption and app-switch round trips but does not use a real Google account, Sweet token, RPC, provider account, or funded wallet. |
| `bun run verify:report-web` | Verify the Web3 Accountant curated listing, reviewed-commit provenance receipt, sender/subscription-gated fixed-origin native window, isolated cleanup, exact three-tool read-only MCP surface, public-address/network/date/output bounds, hermetic EVM/Solana fixture calls, and all-seven-provider attachment. The hosted deployment remains a separate mutable trust boundary. |
| `bun run verify:crucix-appstore` | Verify Crucix path/origin/live-data/browser guards, Live News plus direct Telegram/WHO OSINT filtering, cross-list baseline/replay dedup, visible bounded title/link fields, same-sweep indexes/crypto/commodities/rates/VIX context, raw-memory fencing, and first-news conversation creation/reuse in isolated state. |
| External CapForge app | In sibling `cortex-app-capforge`, run `npm run verify`, `node scripts/verify-mcp-package.mjs <bundled-server>`, and `node scripts/verify-mcp-runtime.mjs <bundled-server>`. Core has no `verify:capforge-*` commands. Signed-registry install/Open/provider-MCP/uninstall/reinstall proof remains a separate isolated run. |
| `bun run verify:web-conversations` | Verify Gemini/Grok.com list/read/send parsing, fixed transport allowlists, canonical reconciliation, locking, credential containment, and desktop boundary. |
| `python3 scripts/test_codex_send_stream.py` | Replay live-observed ChatGPT initial assistant snapshots and append/patch envelopes with fake auth/transport; prove new-chat and streamed replies preserve the first token and keep citation spans hidden. Pair with `verify:chat-markdown` for ChatGPT-sidechat box rendering/scope/copy/theme checks, then test new reply and reopened history in the real sidechat. |
| `bun run verify:web-artifacts` | Verify remote popup HTML extraction, bounded process-memory snapshots, same-origin registration, CSP sandbox serving, local-cwd isolation and Internal Browser routing. |
| `bun run verify:web-conversation-popups` | Against `CORTEX_E2E_URL` (default `http://127.0.0.1:3101`), exercise the shared side-chat launcher plus Antigravity/Gemini and Grok/Grok.com popup flows in Chromium, including cross-provider side-chat selection, with intercepted provider routes only; no real account is read or changed. |
| `bun run verify:heuristic-extraction` | Verify the offline Local-parser extractor: domain-agnostic concepts from prose (so a non-software conversation is not reduced to its project path), rejection of sentence-opening capitals and emphasis words, retention of the technology dictionary and code-shaped signals, and source-code docs staying free of prose concepts. |
| `bun run verify:conversation-graph-cache` | Verify the per-conversation knowledge graph cache and incremental sync: cache hits on an unchanged transcript, invalidation by new messages or an extractor change, non-blocking stale opens, mid-turn deferral, forced rebuilds, per-conversation write serialization, extraction limited to newly added messages, merged entity counts, full re-extraction after a rewritten history, and a chunk-capped backlog draining without dropping messages. |
| `bun run verify:native-automations` | Verify recurrence calculation, relaunch catch-up, interrupted-run recovery, and native task creation without provider credentials. |
| `bun run verify:codex-app-automations` | Verify Codex app-server dynamic-tool registration/callback and persisted fresh-session task creation. |
| `bun run verify:ai-trader` | Verify the app-owned AI Trader payload, native install marker, exact 49-message utility-engine policy, preserved Start/Ask-AI/order controls, private screenshot store/no-folder-permission patch, file-private monitor snapshots that preserve a shared parent (including state-root symlink and target-symlink rejection), required current-symbol plus BTC screenshot flow, dedicated TradingView tab reuse, symbol/timeframe-to-MCP capture mapping, indicator-label-preserving captures, collision-proof rendered captures with MIME preservation, bounded capture/inference diagnostics, native Hyperliquid credential normalization plus standard/unified snapshot path plus reviewed-scheduler order preflight/readback/failure persistence and the native redacted order-failure log, dual API-key/CLI settings transport, first-run legacy CLI capability-test budget, TradingView transport, authenticated bridges, and prepare/execute order-readback contract. |
| `bun run verify:ai-trader-inference` | Run credential-free reviewed-UI CLI and retained-dashboard fixtures, exact trade/quality/selection schemas, prompt/token isolation, automatic unpinned-CLI capability fixture routing, internal loopback auth, source/settings normalization, and deterministic native plan/risk checks. |
| `bun run verify:accountant` | Verify the top-level Accountant window opens/focuses once, rejects non-workspace IPC senders, uses the existing bot/QR/config/group-refresh routes, and cannot start another worker. |
| `node --test electron/html-preview-main.test.js` and `bun test components/format.test.js` | Verify the conditional `window.miniAppCli` preview bridge (preload only for CLI pages, top-frame/origin gate, read-only scratch run), any-location HTML stable-file/extension/symlink guards, cwd-scoped Archmap discovery, sender binding, preload-free product-protocol snapshots, same-folder asset capture and traversal 404, same-source reuse/reload, navigation confinement, HTTP(S) external-link routing, and both inline-code and absolute Markdown-link Open affordances. |
| `bun run verify:installed-apps` | Isolated seven-provider provenance fixtures with a disposable Home (Windows TEMP may be inside the real Home); download/authored classification including the real Codex `exec` + escaped `tools.apply_patch(patch)` wrapper captured by Computer Use; legacy hash preservation plus recursive CSS import/URL, ESM import, Worker and asset graph persistence/protocol traversal refusal; portable storage relaunch persistence, revision conflicts, JSON/key/size/operation bounds, tamper/symlink refusal, app-scoped removal and callback/batch preload transactions; captured-v2-HTML multi-window name reuse, shared partition/identity, main focus, child close/list, three-child limit and path/name refusal; restricted-preload hidden background start/reuse/status/stop, path refusal and final-visible-window cleanup; HTML/local-asset bounds and symlink refusal; content hash/grant reset; direct-key-only refusal plus AG-UI-first manual fallback; downloaded level-3 refusal; external executable-asset vendoring; shared App AG-UI miniapp gateway and legacy-provider migration; uninstall cleanup; level-3 CSP; grant-shaped preload; shortcut allowlist; product deep links/partitions; native syntax and singleton routing. No real provider turn, launcher registration, OS notification, process execution or Windows proof. |
| `bun run verify:miniapp-foundation` | Hermetic simple-first project detection: manifest-free HTML fallback, nearest web package, monorepo app/workspace roots, exact Electron/Tauri markers, ambiguous/malformed fail-safe, sources outside the session root, exact-field/path-safe runtime manifest, distinct non-mutating Cortex-suggestion versus explicit message-bound user-request decisions, hosted multi-window/background capability routing, and Mini App bar candidate continuity after secondary-HTML turns. It starts no runtime, persists no decision and proves no native build. |
| `bun run verify:builder-miniapp-package` | Hermetic mini app packaging: the kit's files and electron-builder config, the staged Git source (secrets, dependencies and symlinks excluded, lockfile committed, idempotent), the release target/plan on the shared driver, the clean tagged clone and artifact validation, and a Tauri project's own managed files (`scripts/cortex-tauri-dist.cjs`, `dist-tauri/` target, no Electron files, incomplete-layout refusal). `bun` is a stand-in; GitHub is never contacted. |
| `bun run verify:builder-miniapp-store` | macOS only, hermetic: a sync's `appstore/` source, the store assets built from a real ad-hoc bundle, the Store preflight (pass, taken id, missing or altered asset, edited source), the submission payload and the studio-click gate. GitHub, the signed registry and thisiscortex are stubs. `bun run review:miniapp-store -- --release-url … --package-sha256 … --manifest-sha256 …` is the team's re-check of a real submission; it prints the registry entry and listing. |
| `bun run verify:miniapp-project-source` | Hermetic Electron native-source manifest/preflight: deterministic byte/path hash, generated/dependency/cache and `.env*`/registry-credential exclusion stability, root `index.html`, exact `bun@1.3.14`, only `bun.lock`, required `cortex:build`/`cortex:run`, exact Electron 45.x.y plus `electron/main.cjs`, downloaded refusal, mixed npm/pnpm/Yarn/legacy-Bun lock refusal, symlink and 100 MiB file bounds. It executes no source and creates no workspace/receipt. |
| `bun run verify:miniapp-workspace` | Hermetic native trust/managed copy: exact manifest files only, owner-only receipts, excluded secret/generated/dependency absence, zero lifecycle execution, exact-revision reuse, changed-source staleness, source-race no-promotion, symlinked app-root refusal, and renderer-ID-only/default-Cancel Electron confirmation ownership. It installs no dependency and starts no native process. |
| `bun run verify:miniapp-dependencies` | Hermetic exact-lock Electron dependency gate derived from the real UI flow: fixed `bun install --frozen-lockfile --ignore-scripts`, isolated workspace-owned env allowlist, forbidden credential/proxy/options absence, same-revision coalescing, lifecycle non-execution, `0600` redacted receipt reuse, failure/no-promotion and retry, tamper/symlink refusal, plus renderer-ID-only/default-Cancel Electron confirmation ownership. The command runner is injected; this verifier performs no network install, build or native launch. |
| `bun run verify:miniapp-dev-runtime` | Hermetic mirror of the real Electron Start/Restart/Stop/Debug flow: fixed official installer plus checksum/version/binary readback, Bun-only `run cortex:run` launch plan, isolated credential-free environment, `0600` runtime/consent/debug-log state, binary tamper refusal, renderer ID-only/default-Cancel authority, exact-run reuse, run receipt/PID/exit diagnostics, live redacted stdout/stderr, PID-replacing restart, process-tree stop and bounded log tails. The runtime/process runners are injected; real macOS Computer Use proof is recorded separately in the unified-flow verification plan. |
| `bun run verify:miniapp-local-artifact` | Fixed local Electron `.app` packager: renderer ID-only/default-Cancel ownership, exact source/runtime plan bounds, managed `bun run cortex:build`, bounded regular `dist/index.html`, directory-form `default_app.asar`, fixed bootstrap/portable-storage/runtime descriptor injection with packaged-main rewrite, derived bundle/helper identity, architecture and ad-hoc signature readback, owner-only receipt, atomic promotion and last-known-good rollback. It creates no DMG, publication or Builder path. Real macOS build/launch evidence is recorded separately in the unified-flow verification plan. |
| `bun run verify:miniapp-native-install` | Hermetic mirror of the real Electron/Tauri Install/Open/Update/rollback/uninstall flow: renderer ID-only/default-Cancel ownership, exact identity/architecture/tree verification, app-ID-owned atomic swap, required LaunchServices registration, non-fatal Spotlight status/readback, bundle launch with bounded explicit environment, two-phase receipt/runtime-record commit, launch/registration/record failure rollback, verified self-repairing Open and exact-owner process-stop/unregister/removal. It uses injected launch/process/readback runners and creates no DMG or Builder job; real macOS Spotlight/Dock evidence is recorded separately in the unified-flow verification plan. |
| `bun run verify:miniapp-native-bridge` | Hermetic installed Electron bridge: fixed packaged bootstrap, UUID-owned `userData`/`sessionData`, local-first shared portable storage, stale/dead-writer lock recovery and same-title isolation; short owner-only socket/named pipe plus memory-only exact-build capability for LLM/Cortex actions; unsafe endpoint refusal, top-frame IPC allowlist, optimistic transactions, pending-install storage, renderer Node/raw-call absence and offline `host_unavailable` only for host actions. |
| `bun run verify:miniapp-native-storage:live` | Explicit macOS live gate. Builds and signs a disposable Electron `.app`, seeds its hosted UUID store at 7, installs/registers it, cold-launches twice with no broker and requires 8 then 9 from the same portable store plus a UUID-owned native profile. It unregisters and removes the bundle, receipt, profile, portable store and temporary source afterward. |
| `bun run verify:miniapp-tauri-source` | Hermetic Tauri v2 source/trust/dependency gate: shared Bun/package/script contract, exact `../dist` frontend boundary, CLI/Cargo/frontend locks, config/capability/plugin/sidecar inventory, runtime-bound workspace copy, fixed script-disabled Bun install plus locked Cargo fetch, pinned cargo/rustc 1.92.0, isolated environment, owner-only redacted receipt/coalescing, and downloaded/missing-lock/v1/malformed/escape/toolchain refusal. It runs no compile, Rust build script, binary, sidecar, installer or Builder action. |
| `bun run verify:miniapp-tauri-local` | Hermetic mirror of the Computer Use Tauri compile/install/debug flow: managed `bun run cortex:build`, bounded `dist/index.html` snapshot, Tauri-hook suppression, adapter icon and conditional default window, app-only/no-sign pinned build plan, identity/architecture/hash/ad-hoc-signature receipt, failed rebuild preservation, generic atomic native install rollback, and Tauri-labelled Bun `cortex:run` process ownership. It creates no DMG and invokes no Builder or publication path. |
| `bun run verify:miniapp-cli-sdk` | Hermetic standalone SDK proof for Codex, Claude, Muse Code, Antigravity, Grok and Kimi (Local LLM excluded): prompts stay off argv via stdin/NDJSON or private prompt files, each JSON stream and argv/sandbox policy is fixed, persistent first-turn/same-ID resume/rehydration are provider-native, unsupported ephemeral/write modes and conflicting persistence options fail closed, environment and errors are bounded/redacted, raw tool command text is omitted, cancel reaps the process group, browser rejects native fields, and the stdio sidecar fixes provider/cwd/sandbox/session outside renderer requests. It also packs/imports the tarball and validates the human/agent `docs.html` JSON contract. `build:isolated-test` additionally proves the package publish allowlist is present under packaged standalone for project-local vendoring. |
| `node scripts/bump-miniapp-cli-sdk.mjs vX.Y.Z` | Moves the pinned `@cortex/miniapp-cli-sdk` git tag: checks the tag exists remotely, installs it with bun, updates `package-lock.json` with the commit, and runs `verify:miniapp-cli-sdk` plus the Builder Mini App package proof. The SDK itself is changed and tagged only in its own repository (`thisiscortex/cortex-miniapp-sdk`); published tags are immutable. |
| `bun run verify:miniapp-cli-sdk:live` | Explicit paid/provider probe through the real installed CLI and its own login. The default command exercises Codex; set `MINIAPP_CLI_SDK_LIVE_PROVIDERS` to any comma-separated subset of `codex,claude,meta,antigravity,grok,kimi`. Providers with native ephemeral mode run one read-only turn; Antigravity/Grok/Kimi automatically run the persistent two-turn context proof. This is separate from ordinary CI, and an unavailable CLI login/model is reported rather than replaced by a fixture. |
| `bun run verify:miniapp-cli-sdk:session-live` | Real persistent-session proof for the selected provider: creates a provider transcript/session, resumes the same ID, and checks retained conversational context. Codex/Claude additionally verify that the exact ID is visible through Cortex's provider catalog. Its temporary cwd is removed after the run so stale-temp filters hide the fixture; Computer Use visibility in a real project remains the separate product proof. |
| `bun run verify:system-prompts` | Among the broader prompt-routing matrix, verifies generic native/desktop expansion becomes managed runtime `auto`, existing HTML/AI/database behavior is preserved, Electron is the default for HTML/JavaScript + Node/SQLite/direct CLI, SwiftUI/Hosted-only completion is rejected, and native conversational database AI automatically receives direct CLI persistent-session guidance. |
| `bun run verify:system-prompts` AI SDK priority | Verifies every generic AI/LLM app defaults to managed native + bundled `@cortex/miniapp-cli-sdk`, while an explicit Cortex App SDK/AG-UI request is the host-AI exception and neither path leaks both transports into one app. |
| `bun run verify:installed-apps:electron` | macOS Electron smoke with disposable state: registers the partition protocol, loads `cortex-installed-app://<id>/`, reads expected DOM, generates a cleanly named launcher plus real ICNS in a temporary root, validates removal, then deletes the fixture. Packaged-host signing and cold process identity remain the separate physical check below. |
| `bun run verify:installed-apps:windows` | Windows-only real Electron native shortcut round trip: writes and rereads `.lnk` target/args/AUMID/icon, covers Unicode/metacharacter paths, Windows title restrictions, development entry vs packaged args, reconciliation, native-write failure and removal. Cleans its private Chromium profile after the child exits. Skips other platforms; this does not substitute for physical launcher/cold-open/grant/revoke/uninstall proof. |
| `bun run probe:ai-trader-inference` | Print installed Claude/Codex/Antigravity/Grok CLI versions only; it performs no inference and accepts no exchange credential. |
| `bun run verify:error-fix` | Run fixable-error end-to-end verification against a served Cortex UI (provider mocked). |
| `bun run verify:self-debug` | Isolated pre-fix session identity rejection with request/stage correlation, privacy/retention/native Response checks, real error-fix/interrupt route and read-only permission assertions, plus App Install/MCP async failures (including API 1.19 content-free app-MCP fatal evidence), v2 capture/diagnosis, Browser Use route/isolated native bridge scope/privacy/no-replay checks and mounted session/feature/Docker renderer success/error/auth/EOF/Stop/narrow-theme checks. No user sessions or paid provider turns; the diagnostic provider is mocked. A real configured-provider diagnosis and physical Windows reproduction remain separate runtime checks. |
| `bun run verify:appstore-mcp-reporting-runtime` | Bundle the host-bridge fixture, execute it under Cortex's Node runtime, bind a real Unix socket/Windows named pipe, reject a free-form canary report, accept the fixed MCP code/provider envelope and read back the app-bound self-debug record. This is separate from Bun-driven engine fixtures because Bun 1.3.14 cannot listen on Windows named pipes. |
| `bun run verify:chat-hud` | Verify the chat-HUD event reducer/fixtures, the live-turn broker (spine/body eviction, cursor modes, multi-observer), and the Electron chat-hud controller/URL/cursor/attached-view-coordinator modules (fake-Electron `node --test`). Behind `CORTEX_CHAT_HUD`; see plans/cortex-chat-hud/README.md for what is and is not yet verified beyond this script. |
| `bun run verify:pets` | Verify the bundled v2 Cortex Orbit atlas dimensions/alpha/populated cells and clear frame perimeters, activity and 16-direction frame mapping, isolated renderer/preload and package-copy anchors, sender-bound pet workspace recovery, native Close Pet persistence/re-enable and menu dismissal, single-flight hidden/minimized/closed workspace restoration, multi-display geometry/snap helpers, plus failure-safe capture/click arbitration. It does not prove native all-spaces, click-through, press/drag behavior, or real capture on a physical display. |
| `bun run verify:macro-hud` | Smoke-test macro recording/HUD in development. Without `CORTEX_APP_URL`, it owns a temporary state root, recordings directory, random-port native bridge, and Next server; `CORTEX_APP_URL` is an intentional external/manual mode. |
| `bun run verify:macro-hud:packaged` | Test macro HUD in a packaged build. |
| `bun run verify:node-pty` | Smoke-test the packaged/native PTY dependency. |
| `bun run verify:cua-driver-installer` | Hermetically verify the Stage A descriptor, size/hash/redirect download policy, bounded archive/symlink policy, authenticated receipt and installed-state transitions, single-flight mutation lock, provider-neutral startup/turn provision policy, explicit Uninstall/Cancel opt-out, Electron/session-route wiring, and explicit fixture-listener teardown so the verifier exits without a retained HTTP handle. It performs no live driver download. |
| `bun run verify:cua-driver-live` | Networked current-platform acceptance: download and verify the pinned native artifact into an isolated temporary state root, run install/doctor/atomic repair/uninstall, and remove that root. Use for release qualification, not ordinary hermetic CI. |
| `bun run verify:cua-driver-packaging` | Verify standalone packaging includes exactly the reviewed cua-driver descriptor/license metadata, rejects symlinks and byte/graph drift, and bundles no driver runtime. |
| `bun run verify:cua-driver-mcp` | Hermetically verify Stage B MCP capability gating from a signed fixture receipt/pin, its exact read-only action allowlist, mutation rejection, and fail-closed no-service behavior. |
| `bun run verify:cua-driver-zip` | Hermetically verify the win32 zip extraction lane against hand-built hostile archives: unsafe member names, symlink/special/encrypted members, unsupported compression, duplicate and case-folding collisions, member and expansion-size limits, CRC-32 corruption, and artifact tampering — each rejected with nothing written to the destination. |
| `bun run verify:cua-driver-windows-e2e` | Windows-only live acceptance: real controller against the real installed driver, proving capture, click, type (verified by reading the text back out of the window's UIA tree), plain keys in both delivery modes, and modifier combos. Creates and destroys its own target window; skips off Windows or with no verified install. Set `CORTEX_CUA_EVIDENCE_DIR` to retain the disposable target's PNG and AX JSON as private local evidence. |
| `bun run verify:cua-driver-service` | Hermetic Electron-service proof for the authenticated `/cua/*` bridge, utility-process crash recovery, semantic element-token delivery, exact-window focus-before-cursor/action ordering with fail-closed focus errors, the narrowly accepted Chrome auxiliary-window partial with exact AX/front-process evidence, stable opaque synthetic-cursor identity/theme/motion initialization, live-sequence visibility, and teardown, plus Chat HUD arbitration. Against a fake `EmbeddedCuaDriverHost` it also verifies the daemon starts once per launch under Cortex's own bundle id, that the host's reported MCP invocation (not a hand-built CLI line) reaches the utility process, that a `session-policy.json` switches the daemon into bounded mode with a policy minted against live pids, and that the native host handle is destroyed on disposal. |
| `node scripts/verify-cua-driver-tools.mjs` | Live contract check against a real installed driver: launches the daemon with its production-default cursor overlay enabled and diffs every action plus cursor-lifecycle tool name/argument key produced by Cortex against the actual `tools/list` schema. Re-run whenever the pinned driver version moves. |
| `node scripts/verify-cua-driver-embedded-live.mjs` | Live end-to-end check: drives the real `createCuaDriverController` against the real installed driver through the real `EmbeddedCuaDriverHost` (only Electron's `utilityProcess` is faked), covering status, `list_windows`, both capture modes, and the mutation gate. Skips cleanly when no verified install is present. |
| `bun run verify:computer-use-contract` | Against a fake HTTP `/cua/*` bridge (no Electron, no real driver), verify `computer_use` fails closed with no network call when bridge wiring is absent, refuses image modes for text-only models before calling the bridge, shapes status/wait/list/AX/image responses, enforces the 64KB AX-text / 200-element / 1.5MB-image caps, invokes the HUD capture guard only for pixel-bearing modes, and surfaces rejected authentication. Mutation (`click`/`type`/`key`/`scroll`/`drag`) is refused unless the host enables it, advertises foreground-only target delivery, hard-blocks destructive shortcuts/text, binds semantic click/type/key/scroll to the latest pid/window snapshot token, forwards the full drag path, preserves confirmed/unverifiable/suspected-noop driver evidence, and proves unverified delivery cannot masquerade as completion. It also verifies stop-sentinel isolation: stopping session A cannot block or be cleared by session B. |
| `bun run verify:computer-use-preview` | Verify exact Codex/Claude computer-use identities, native and bounded flattened Codex CallToolResult shapes, PNG/JPEG/WebP validation, cache TTL/LRU/byte and entry caps, reference-only result projection, reducer/tool-ID attachment, latest-frame retention through mutations, same-origin route bytes/headers, shared `ActiveTurnRow` ownership, metadata-only self-debug evidence/Plan prompt, compact Diagnose wiring, and filtered Sentry code/no-content projection. It performs no capture; packaged release qualification still needs a real provider-observed frame and display. |

On 2026-10-19, an unpackaged macOS Electron run with
`CORTEX_COMPUTER_USE_PREVIEW=1` and the receipt-verified embedded driver 0.19.3
proved the physical path against System Settings' ordinary Accessibility
window: Cortex's TCC probe reported Accessibility and Screen Recording granted,
Codex received a real 1280px PNG, the active turn rendered that same frame with
the Vision/status overlay through an eight-second read-only wait, and the frame
disappeared when the turn completed. Broker replay held only a 317,774-byte
opaque preview reference and contained no PNG base64; the same-origin route
returned those bytes with `private, no-store` and `same-origin`. This is macOS
development evidence, not packaged or Windows/Linux qualification.

`bun run lint` currently delegates to `next lint`. Next 15 does not provide a reliable repository lint baseline through that command, so do not report it as a passing quality gate unless the lint configuration/script is repaired. Use TypeScript, build, focused scripts, and manual checks appropriate to the change.

`bun run verify:antigravity-quota` checks native zero-turn quota groups,
missing/exhausted measurements, bounded CLI execution, concurrent-read
coalescing, stale recovery, secret-free errors and mounted Burn bars in both
themes, all font scales and EN/VI/FR at a narrow window. Real acceptance uses
`agy -p /usage --output-format json` and `/api/usage/quota?provider=antigravity`
to compare group percentages/resets, then opens Burn in Electron.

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

## Verification by change area

App API 1.4 AG-UI/readiness changes require both new shared verifiers, existing
App Store core/engine/host-bridge/SDK checks, OpenBot AG-UI, system-prompts,
steering, typecheck and build. The Vibe-Trading app repository owns its real
install/archive/registry/uninstall ladder and live inference checks. See
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md). App-owned payloads and
release archives remain outside Cortex's standalone asset packager.

In the Vibe sibling repo, `CORTEX_VIBE_TEST_PYTHON=/absolute/python npm run
verify:hyperliquid -- --upstream /absolute/pinned-checkout` applies the exact
overlay to a fresh source archive and runs offline connector tests. Also run
its frontend tests and production build. Add `--mainnet-read --llm-probe --review`
to its real App Store ladder for public mainnet discovery, real Cortex inference
and Settings/account UI inspection. `--upstream-mirror` is an explicit local
Git transport fallback, recorded in the report; it does not prove GitHub access.

At minimum, run `bunx tsc --noEmit` and `git diff --check` for TypeScript or documentation work. Then add focused checks:

| Changed area | Required focused verification |
|---|---|
| cua-driver descriptor, installer, doctor, route, MCP, paths, or packaging | `bun run verify:cua-driver-installer`; `bun run verify:cua-driver-zip`; `bun run verify:cua-driver-packaging`; `bun run verify:cua-driver-mcp`; `bunx tsc --noEmit`; `git diff --check`. On Windows additionally `bun run verify:cua-driver-tools` and `bun run verify:cua-driver-windows-e2e` against a real install. For an active release target, additionally download the immutable artifact, independently check bytes/SHA-256, run the real install/doctor/uninstall lifecycle in packaged Electron, and on macOS confirm the declared bundle/team signing identity plus Gatekeeper/TCC behavior. Stage B must advertise only the receipt-gated read-only tool and must not launch a driver from MCP. |
| HTML preview window, transcript Open affordance, Mini App composer bar, or composer Archmap chip | `node --test electron/html-preview-main.test.js`; `bun run verify:miniapp-foundation`; `bun test components/format.test.js`; `node --check electron/html-preview-main.js`; in Electron use a real provider chat to create an HTML artifact, verify the inspect-gated bar selects the newest assistant artifact, then have the agent return only a secondary HTML page and confirm the bar retains the valid entry. Exercise Run/Reload/UI/Code/Debug/Install, interact with the preview, confirm detached DevTools targets only the sandboxed preview, and verify absent `window.claudeSessions` inside it. Also verify missing/present/just-generated `.archmap/map.html`. |
| Install as app detector/snapshot/store/routes, portable storage, hosted windows/background, transcript action, grant bridge, custom-protocol window, launcher or privileged action | `bun run verify:installed-apps`; `bun run verify:installed-apps:electron`; `bun run verify:visualize`; `bun run verify:file-preview`; Markdown tests; typecheck; Electron syntax; `git diff --check`; isolated build. In real Electron first use an ordinary provider chat to create and install a multi-file CSS-import + ESM + Worker + local-asset app, interact with it, update the same app ID and confirm all recursive files remain live. Add `window.cortexApp.storage`, write via callback transaction, close/reopen, then update the source/snapshot and verify the exact value/revision survives. Add a captured secondary HTML page, open it through `window.cortexApp.windows`, verify shared portable state and `app.info().windowName`, focus `main`, reuse the same child name without duplication and close only the child. Add a captured hidden page, verify heartbeat advances only while running, stop freezes it, final visible close auto-stops it, relaunch reports stopped and portable ticks survive. Then install authored/downloaded artifacts, call LLM, cold-open the cleanly named launcher with Cortex stopped, verify a distinct bundle/process/userData/Next port and Dock/taskbar icon, update and observe level-1 reset, exercise/revoke levels 2–3, inspect audit, then uninstall. macOS launcher must pass `codesign --deep --strict`; Windows still needs physical x64 shortcut/AUMID/process-cleanup proof before release. |
| Provider engine, model, prompt routing, or turn attribution | `bun run verify:system-prompts`; `bun run verify:turn-models`; for Antigravity readiness changes also run `bun run verify:antigravity-readiness`; start/continue one affected-provider session and reread its transcript. |
| Native Ponytail guidance or selector | `bun run verify:ponytail`; `bunx tsc --noEmit`; `git diff --check`; `bun run build`; in Electron create a fresh supported-provider draft, verify Off/Lite/Full/Ultra persistence and new-session adoption, then confirm Off/active rendering in both themes and at the 680px composer container breakpoint. |
| Local Business or Direct-number Call Concierge domain, renderer surface, state, Places adapter, MCP, route, Electron host, native protocol, or Call Audio development/release contract | Run `bun run verify:local-concierge`, `bun run verify:local-concierge-renderer`, `bun run verify:local-concierge-business-realtime`, `bun run verify:local-concierge-mcp`, `bun run verify:local-concierge-native`, `bun run verify:local-concierge-call-audio`, `bunx tsc --noEmit`, and `git diff --check`. The Call Audio aggregate must retain normal-driver refusal; live PCM/bounded-observer/single-I/O-owner/shared-clock/epoch/concurrency; Cortex and development-only dual-BlackHole routing with production rejection; Stop revocation; exact-device/no-fallback; isolated Realtime; temporary unsigned package; fixed-path/signature/receipt/hash/CoreAudio doctor; release signing/notary/staple/Gatekeeper policy; and packaged-resource/Installer-IPC proofs. Exercise ordinary changes with local fake/loopback fixtures and synthetic targets; routine hermetic tests must never drive Phone or change system audio defaults. The explicitly authorized macOS MVP physical smoke is the narrow exception: it exercises the gated Phone accessibility adapter, temporary exact system-default BlackHole routing plus restoration, Phone **Use System Setting** proof, exact target verification, connected observation, background muted-first Realtime, and Stop/cleanup against one consenting test recipient. Never use a production business, unapproved personal number, Contacts data, Callbot/OpenMontage, or a generic UI-automation surface. A staged target, visible Phone app, enumerated device, release-policy pass, synthetic PCM pass, signed-identity check, or unsigned package is not proof that production Realtime call audio is safe to ship. |
| Meta Model API engine, model routing, pricing/usage, proxy, or isolated MCP/skill home | `bun run verify:meta-engine`; `bun run verify:session-turn-gate`; `bun run verify:native-automations`; `bunx tsc --noEmit`; then, only with an authorized test key and `CORTEX_META_MODEL_API=1`, run one new/resumed turn plus a CapForge/CRM-enabled turn, confirm the persisted picker selection matches the rollout's `turn_context.model`, and inspect the isolated rollout for secret absence. |
| External Codex transcript following | `bun run verify:external-codex-live`; open one active desktop/IDE Codex task in Cortex and verify live rows, read-only controls, completion, and conditional `304` behavior. |
| Steering or turn registries | `bun run verify:steering`; manually steer and interrupt a streamed turn. |
| Context usage or compression | `bun run verify:context-compaction`; run `bunx tsc --noEmit`, then manually open one Claude/Codex/Local/Grok/Kimi session and use the Context compression control while no turn is active; verify Antigravity exposes usage without an unsupported button. |
| Provider CLI lifecycle/update | `bun run verify:cli-updates`; `bash -n install.sh`; check manual confirmation, same-origin request headers, Codex/Local active-turn rejection, external `*_BIN` protection, Kimi install from a GUI-style PATH with no `uv`, and a managed old-version upgrade on macOS and Windows. On Windows, exercise the legacy Codex migration prompt from an ordinary PowerShell window. |
| Dopamine App Store add-on | `bun run verify:dopamine-appstore`; run the add-on's `npm run check` and `npm test`; install once from the bundled `addons/dopamine-trading` source; verify the pinned TradingView MCP checkout completes its installer-run MCP handshake/tool-list/health-call smoke test, usable target patch, indicator-label preservation patch, and provider registration, Repair rollback/cache refresh, safe defaults, public-address/API-wallet-key validation, owner-only execution-env permissions, credential retention on ordinary saves, credential removal, a real explicit supervised-service start/status/configure/restart/stop (including crash restart and no LLM/Cortex parent dependency), a real explicit monitor start/status/stop, the fixed command-line Get TradingView download plus automatic installer launch/retry, and internal-browser navigation of the authenticated loopback page. After upgrading a disposable old install, verify startup automatically patches known caches without Repair and ordinary new/resumed chats, health/discovery, compaction and voice keep a closed Desktop closed. Then explicitly request chart work and exercise on-demand CDP recovery in all three states: healthy port reuses the current TradingView PID, a closed app launches without a kill, and a running app without CDP receives one coordinated restart; start two recovery helpers together to confirm the owner-only lock prevents a restart race. Confirm installation starts neither service nor monitor, TradingView recovery never starts the service, Repair restores only a previously desired-running worker, normal GET/readiness/log output contains neither signing key nor token URL, and `build:standalone` contains the full add-on source without generated runtime/dependency directories. |
| W3I Hedge Fund App Store app | `bun run verify:w3i-hedge-fund-appstore`; `node --check electron/w3i-hedge-fund-main.js`; typecheck; build; inspect the unpacked package for the byte-complete runtime at `Resources/standalone/electron/app-plugins/w3i-hedge-fund/runtime`. In Electron accept/cancel Install, verify the real-funds disclosure, Open/refocus the local bundled page, connect only an unfunded test wallet, verify HLP detail/account reads and strict invalid/minimum/balance cases, and confirm the page has no preload/IPC or permission access. Confirm the installed MCP appears non-removable, can list/validate/assess/read/compare public state, and has no exchange/signing tool. Confirm external links leave the product window, top-frame navigation is denied, and Uninstall erases only `persist:w3i-hedge-fund` plus its receipt. Never approve a funded deposit or vault action during routine smoke tests. |
| W3I Auction App Store app/MCP | `bun run verify:appstore-mcp-runtime`; `bun run verify:w3i-auction`; in the product checkout run `bun run verify` and `bun run release:package`; typecheck and build W3I. Verify all seven tools appear only while installed across Claude/Codex/Meta/Local/Antigravity/Grok/Kimi, and that the `auction-metamask` skill is contributed by `w3i-auction` in the same state. Against fixtures and live read-only Robinhood state on both networks, cover pinned factory/chain failure, pagination, details, seller rating, bid history, withdrawal credits, fee-aware bid/buy rules, and all ten action assessments. Check prepared calldata against the contract ABI for every write shape, and confirm preparation refuses an ineligible action, a delivery with no content, an unassessed argument, and a write whose simulation reverts. Confirm undeclared service ports, MCP tokens, wallet/IPC methods, private keys, and transaction submission never enter tool output; prepared calldata is the one thing that may, and only as unsigned bytes. Every real create/bid/buy/end/delivery/rating/withdraw/admin write still requires a MetaMask approval the user gives; routine MCP verification must not approve or broadcast one, and a prepared transaction is never evidence of a submitted one. |
| W3I One Tap Sell App Store app/MCP | `bun run verify:appstore-mcp-runtime`; `bun run verify:w3i-one-tap-sell`; in the product checkout run `pnpm release:package`; typecheck and build W3I. Verify all six tools appear only while installed across Claude/Codex/Meta/Local/Antigravity/Grok/Kimi. Exercise token rejection before body parsing, public-wallet validation for all four families, bounded asset lists/scans, Sell and BuyBack summaries, and pending/success/failure transaction readback using fixtures plus read-only live providers. Confirm the child receives only product directories and its declared control port, and that plan ids, executable Relay/Sui/Solana/EVM/Bitcoin payloads, calldata, instructions, signatures, browser cookie, credentials, and wallet/IPC methods never enter MCP output. Routine verification must not sign, approve, or broadcast; real actions stay in the app behind the 60-second typed review. |
| Web3Intelligence Earning Dashboard W3I core feature | `bun run verify:sweet-wallet-dashboard`; `node --check electron/sweet-wallet-dashboard-main.js`; typecheck; build. In Electron exercise sidebar open/refocus and confirmed reset without an App Store install or subscription gate. Deploy the Sweet HTTPS relay, configure its existing Web OAuth client's authorized JavaScript origin to the relay origin, and override `CORTEX_SWEET_GOOGLE_RELAY_URL` only when the relay is not derived from the Sweet GraphQL origin. Exercise successful, cancelled, mismatched-state, expired-ticket, malformed/tampered/expired encrypted envelope, nonce or Google-token rejection, Sweet-login rejection, `me` rejection/rollback, sign-out, and second-account paths in the OS browser. Before sign-in, select each Sweet/Donut/Dopamine/Make top tab and confirm the relay receives that exact app. After sign-in, switch across all four without another Google prompt; confirm target-app data replaces the prior view, old in-flight results do not flash back, failures retain the previous app, refresh continues with the active app, and MCP status/reads follow that app without switch authority. Open Invite Friend after the summary loads; verify the text link and QR decode to the same mobile share URL with the current `referralCode`, copy works, and the control is unavailable without a code. Confirm Google identity tokens and plaintext Sweet tokens never enter callback URLs, renderer/MCP output, or provider transcripts, and the transient private key is deleted after completion. For Apple, select Sweet before sign-in and verify the deployed `/auth/cortex/apple` relay, registered HTTPS callback, and fixed local `/auth/callback/apple` completion. Cover provider-ticket/callback mixups, legacy Google records, Apple cancel, hidden-email rejection, missing identity, and retry after expiry using `scripts/verify-sweet-wallet-dashboard-auth.ts` (included in the focused verifier). Exercise a stale/near-expiry launch, a ticket replaced by another request, and a slow OS-browser handoff before `/start` consumes the same ticket; polling must offer a fresh retry only after replacement rather than get stuck or abort early. Check the extracted `SweetSignInCard` and `useSweetAuthSync` in the real renderer: both providers open in the system browser, pending labels follow the provider, closing the auth tab and returning focus pauses the spinner for both providers, Cancel returns fresh links, and a valid callback after merely returning focus still succeeds. Test cancellation during `me`, stale cancellation after a newer attempt/success, request-origin rejection, and expiry without credential persistence; delayed idle/focus responses must not overwrite a newer click, cancellation, app switch, or successful callback. Auth requests allow 60 seconds during Next development compilation and 15 seconds in production; and other tabs explain the Sweet-only Apple entry point. A live relay cancellation probe proves redirect wiring/key readability, not successful Apple authentication; real success additionally requires matching Services ID/key grouping and user interaction. Open Configuration in a short window, scroll through the RPC-only form, verify endpoint/app/token/address/account controls are absent, blank both overrides to use managed Alchemy, and confirm the config response/source contains neither managed URLs nor its key. Test one valid custom Solana/EVM override, invalid HTTP/non-loopback URLs, reset, and sign-out persistence. With an authorized test account cover expired/refreshed credentials; every period/network/page; active/all account scope; empty/data/partial/error for Relay, ParaSwap, Jupiter, deBridge, and Hyperliquid; and every known Hyperliquid referral stage. Confirm every W3I local provider receives the eleven dashboard tools without an install flag, and Cortex receives none. Use fixtures—not the live account—to prove ad list filtering, acknowledgement rejection, active-app add/edit, final-category validation, unknown-id/field/HTTP-URL rejection, and absence of delete/reorder/app-switch/profit-wallet/claim/sign/transaction tools. Confirm deBridge candidates retain their disclosure, no secret appears in renderer/MCP output, and reset removes only the dashboard partition and owner-only dashboard directory. Never mutate live ads during routine verification or import a wallet key or submit/approve a claim. |
| Chrome DevTools MCP App Store add-on / W3I Browser target | `bun run verify:chrome-devtools-mcp`; `npm run verify:internal-browser-devtools`; `bun run verify:cortex-mcp`; `bun run verify:approvals`; `bunx tsc --noEmit`; `git diff --check`; `bun run build`. For the live install smoke, use a temporary `CORTEX_DATA_DIR`, verify staged activation, `list_pages`, normal exit, deferred uninstall while leased, and stale-lease cleanup. Check both targets across all seven local providers: isolated Chrome has the reviewed 29 tools and Lighthouse; W3I Browser exposes only first-party DevTools tools for the visible signed-in tab and prompts once for evaluation, upload, emulation, dialogs, traces, and heaps even in Full mode. Confirm no Electron remote-debugging port, profile transfer, raw CDP, cookie/storage API, or caller-supplied browser authority exists. |
| Crucix App Store add-on | `bun run verify:crucix-appstore`; install/start in Electron, wait for a real sweep, open/refocus the dedicated dashboard, create a skill and subscription, test-fire once, and confirm one isolated conversation is created and reused. Verify restart persistence and that ordinary status/config reads reveal no source or skill credentials. |
| Comp AI CRM thin integration | Run `bun run verify:comp-crm`, `bun run verify:comp-crm-window`, `bun run verify:comp-crm:build`, `bun run verify:ai-trader-inference`, `bun run verify:voice-executor`, Internal Browser/Postiz/extension regressions, typecheck, `git diff --check`, `bun run build`, and packaged asset verification. On macOS exercise missing Bun/Git, unavailable package registry, unsupported embedded-Postgres binary, and occupied-port failures; clean install without Docker; configure both product login providers and all four automatic/capture-existing setup flows; contact/deal MCP read/write with approval allow/deny on the six established engines plus the Meta app-server harness; Claude/Codex/Grok Eve tool round-trips; Cortex exit/restart persistence; Deactivate/reinstall native data-directory retention; and exact-confirm Purge. Confirm both CRM partitions remain separate from Internal Browser, Antigravity/Grok configs are byte-for-byte restored, Kimi sessions are isolated, secrets stay redacted, closing only the dedicated CRM window keeps runtime alive, lifecycle mutations close product/setup windows, restart reopens only when previously open, and the package contains only the overlay/MCP/Postgres bootstrap assets—not upstream source, native binaries, or database data. |
| CapForge manifest app or release | Work in sibling `cortex-app-capforge`. Run its `npm run verify`; use its guarded bump/package/publish pipeline; never move an immutable tag. A Core change is needed only for generic App Store contracts. |
| CapForge Core compatibility toggle | Run `bun run verify:appstore-session-mcp`, `bun run verify:appstore-registry-mcp`, `bun run verify:appstore-lifecycle-mcp`, typecheck and build. Confirm every provider receives the app only through `appMcps`, a missing selected MCP aborts the turn, on-demand service startup is selected-only, and no `addons/capforge`, `lib/capforge`, `electron/capforge-*` or `/api/capforge` path returns. |
| Cortex Builder add-on | Run `bun run verify:builder-appstore`, `bun run verify:builder-gh`, `bun run verify:builder-release-driver`, `bun run verify:builder-release-recovery`, `bun run verify:builder-product-channel`, `bun run verify:cortex-builder-mcp`, and typecheck. On Apple Silicon open the overlay and switch between Cortex and CallBot; verify each workspace card, repository/candidate state, capability-gated release controls, and project handoff follow the selected target. In a Builder-enabled conversation start/status/stop each target's declared development command and confirm their port ranges do not collide. Publish only to a throwaway test distribution repository: verify target/repo/tag/commit pinning, split-child token isolation, Stop/Retry/Reveal log, and later text/voice confirmation. For CallBot, explicitly enable then disable “Install CallBot from my own build” and verify App Store installation uses the public pinned release only while enabled. |
| CallBot prebuilt App Store release | Run `bun run verify:callbot-release`, `bun run verify:builder-product-channel`, typecheck, `bash -n callbot-install.sh`, and packaged-asset verification. In the CallBot source repository run its native build and `npm run verify-prebuilt-macos-release`; the credential-free lane must then prove prebuilt manifest qualification, fixed repository/tag/app identity, exact size/SHA, arm64 app/helper/driver payload, immutable publication, quarantine removal after verification, and clean-machine Cortex Install → readiness → Open → Repair/Uninstall. A development-qualified Builder artifact is valid only for the explicit own-build channel and is not official release evidence. |

### Physical call ingress diagnostics

For an authorized real macOS call used to diagnose missing callee speech,
inspect the content-free `business-call-media` entries in
`logs/install-voice-realtime.log`. They distinguish sealed capture-track state,
outbound WebRTC audio, capture energy, and renderer/device/peer lifecycle. The
diagnostic path neither parses nor logs `oai-events` payloads. It also records
bounded `remote-track-attached`, `output-unmuted`, and opening-request
success/failure stages so a live test can distinguish native connection from
renderer audio setup. A
`business-call-session-closed` entry
distinguishes a host decision from an isolated speech-session close; an
unexpected close must take the normal fail-closed hangup path. These facts do
not prove connection quality by themselves and must never be used to infer,
create, or end a call. The Windows Stop path presses the reviewed Phone Link
End control immediately after aborting active dial input; its long-running
monitor observer is drained asynchronously and cannot delay native hangup.

The Dopamine installer always uses the self-contained
`addons/dopamine-trading` directory beside the running Cortex server. It contains
the engine/service, monitor source, `hl_bot`, validated TradingView Pine
strategies, backtest code, tests, provider
marketplace manifests, plugins, and skills. `electron/copy-assets.mjs` copies it
into standalone builds; `CORTEX_DOPAMINE_SOURCE_DIR` exists only for focused
verification. No separate Dopamine developer checkout is required on the user's
machine. Installation does fetch the installer-pinned TradingView MCP revision
from its public upstream repository and installs that checkout's locked Node
dependencies. Before activation it starts the MCP over stdio, lists tools, and
invokes the health tool; the health tool may report that TradingView is not yet
running, but protocol or required-tool failures abort installation. It does not
start the trading service or monitor. An explicit later start initializes mutable
policy/rules under the sibling managed data directory and launches a detached
supervisor; coin/timeframe/direction/strategy-whitelist changes require an
explicit restart and never change the independent live gates.
`bun run verify:dopamine-appstore` also exercises both provider launchers with an
isolated fixture MCP server: repeated startup/list/health requests must never
spawn Desktop recovery, explicit tools remain callable, child exit codes propagate,
and signing-secret environment variables stay filtered. The test does not open
TradingView or use a trading account. For an existing installation, update the
host app, run Dopamine Trading **Repair**, and start new provider sessions so
cached launchers are replaced. In the affected user's runtime, close TradingView
and start ordinary chats in both installed providers; it must stay closed. Then
request chart work or use AI Trader **Open charts** and verify on-demand recovery.
| Conversation project/import | `bun run verify:conversation-project`; inspect generated archive/context/report and test partial assets plus unsafe/non-empty targets. |
| Gemini/Grok.com web conversations | `bun run verify:web-conversations`; for side-chat UI changes also start a dedicated dev server (`PORT=3101 bun run dev`) and run `bun run verify:web-conversation-popups` so the shared launcher path and one cross-provider selection are covered. In full Electron mode test logged-out recovery and one signed-in list/read path for each source. A live send requires an explicitly approved destination and exact test message. |
| Web-conversation HTML previews | `bun run verify:web-artifacts`; `bun run verify:chat-markdown`; `bunx tsc --noEmit`; in Electron open a real signed-in web conversation whose assistant emitted a complete HTML code fence, confirm no false local-file controls, expand/collapse and interact with the bounded inline sandbox, then open the same snapshot in the active session's Internal Browser. |
| ChatGPT attached inline HTML | `bun test lib/web-artifacts/chatgpt-widgets.test.ts`; `CORTEX_WEB_ARTIFACT_RUNTIME=1 bun scripts/markdown/run-renderer.mjs scripts/markdown/chatgpt-widget-harness.tsx`; run the same command with `scripts/markdown/chatgpt-carousel-harness.tsx`; use Computer Use in a real signed-in sidechat to compare the same conversation with Chrome, exercise multiple widgets/carousel/filters, drag the top-left corner larger/smaller across an iframe, verify retained widget state and double-click reset, open the six-option picker immediately after dragging, select every slide and check its start is visible, verify copy contains no internal widget token, reopen history and confirm local CLI stays literal. Provider ability to generate a new widget is a separate gate from rendering attached metadata. |
| Fixable errors | `bun run verify:error-fix`. |
| Macro recording/HUD | `bun run verify:macro-hud`; its default self-hosted mode must use its own launch-allocated bridge rather than a fixed listener. Packaged changes also require `verify:macro-hud:packaged`. |
| Chat HUD (`CORTEX_CHAT_HUD`, plans/cortex-chat-hud) | `bun run verify:chat-hud`; `bun run verify:steering`; `bun run verify:system-prompts`; `bunx tsc --noEmit`; `bun run build`. The screen-capture-exclusion and click-through gates require a real display and are not covered by this script — see plans/cortex-chat-hud/README.md's status line before treating the feature as verified end-to-end. |
| Desktop pet / global floating overlays | `bun run verify:pets`; `bunx tsc --noEmit`; `bun run build`. In unpackaged and packaged Electron, test enable/disable/relaunch, right-click and macOS Control-click → Close Pet, re-enable from View/Settings, menu dismissal during capture/movement, three sizes, press-to-restore after an app update/relaunch and after a macOS workspace close, hidden Chat HUD, or minimized Macro HUD, drag/snap/reset without opening the workspace, disconnected-display recovery, pointer following, activity/completion/Stop/failure, macOS all spaces/full-screen plus Dock integrity, Windows/Linux close-to-quit, and real capture/click arbitration with both pet and Chat HUD visible. |
| Keep computer awake | `bun run verify:keep-awake`; `node --check electron/main.js electron/preload.js`; `bunx tsc --noEmit`. In Electron, toggle the Settings → Desktop switch, confirm `keep-awake-preferences.json`, and with `pmset -g assertions` (macOS) see an Electron `NoIdleSleepAssertion` only while a turn runs and none when idle or switched off. |
| Terminal or Electron native dependencies | `bun run verify:node-pty`; create, resize, and close a terminal. |
| Native scheduled turns | `bun run verify:native-automations`; `bun run verify:codex-app-automations`; in Electron create/pause/resume/edit/delete a task, test wake/relaunch recovery, confirm a manually attached prompt lands in the intended existing session, and confirm each conversational Codex cron fire creates a fresh session. |
| Interactive task/attention notifications | `bun run verify:sidebar-folders-and-notifications`; `bun scripts/verify-cortex-capability-context.ts`; `bunx tsc --noEmit`; syntax-check `electron/task-notification-main.js`, `electron/task-notification-permission-main.js`, `electron/task-notification-preferences-main.js`, `electron/main.js`, and `electron/preload.js`; then in a packaged app verify clean-install/update onboarding, vi/fr controls and in-app copy, Allow/Not now/denied settings recovery, a continuous 0→100% volume drag, focused workspace/popup/HUD behavior for all three modes and both presentation styles, completion, command/file/tool/plan approval, a Claude and Codex `cortex_context.ask_user_question` turn (including a five-minute wait and Stop), exact-target suppression, sidebar unread dot/excerpt and clear-on-open for ordinary/pinned rows, `/goal`, Stop/error, one sound per delivery, three distinguishable built-ins, custom replacement/removal/restart/missing-file fallback, scheduled task, and Cortex Reflex. Signed packaged macOS and packaged Windows/Linux desktop-environment checks remain the release proof for OS permission/delivery/click. |
| Sidebar folder/session rename and delete | `bun run verify:sidebar-folders-and-notifications`; `bun run verify:cortex-core-tools`; `bun run verify:session-catalog-adapters`; `bun run verify:session-delete-idempotency`; `bun scripts/verify-codex-history-segments.ts`; `bunx tsc --noEmit`; `bun run build`. In Electron verify hyphenated Claude cwd labels, folder rename/reset, writable Grok/Kimi/Antigravity context-menu and double-click rename, read-only Antigravity and Auto-reply absence, open-header update, provider/reload/restart persistence, active-turn refusal, a name-only Cortex MCP rename applied after the current turn, native Claude/Codex/Meta visibility, Codex/Meta empty-name refusal, fallback-provider aliases, a same-provider fork alone in another project retaining its explicit name without a flash after reload/restart, already-missing provider cleanup, Codex child-agent cascade deletion, deletion pruning, forced catalog-refresh failure without false mutation failure, partial folder-delete reconciliation, and unchanged cwd highlight/Builder/Openbot badges. |
| Session sidebar working indicator | `bun run verify:session-sidebar-activity`; `bun run verify:session-turn-gate`; `bun run verify:session-catalog-page`; `bunx tsc --noEmit`; `bun run build`. In a live workspace start a long task, switch rows/providers, then confirm the original row alone shows **Working** and clears after completion/Stop without catalog refresh, remount, reordering, or a loss of click/context-menu/hover-title behavior. Repeat for a context operation and reduced-motion dark/light/narrow/font-scale matrix. |
| Project sidebar paging and project pins | `bun run verify:project-pins`; `bun run verify:session-catalog-page`; `bun run verify:session-catalog-route`; `bun run verify:session-catalog-etag`; `bun run verify:session-catalog-watch`; `bun run verify:session-catalog-client`; `bun run verify:session-catalog-conditional`; `bun run verify:session-pins`; `bun run verify:pending-session-rows`; `bun run verify:ui-sidebar-hygiene`; `bun run verify:session-sidebar-activity`; `bun run verify:folder-delete`; `bun scripts/verify-post-mutation-reconciliation.ts`; `bun run verify:sidebar-folders-and-notifications`; `bun run verify:chat-lock`; `bun run verify:observability`; `bunx tsc --noEmit`; `bun run build`; `bun run verify:session-catalog-relaunch`; `bun run verify:session-catalog-electron-mount`; `bun run verify:session-ux-electron`. In standalone Electron use a project with at least 12 sessions and prove 5 → 10 → 12 with zero eager project-page requests, target-only error/retry, older session-pin resolution, pinned-project persistence/reorder, pending/working overlays, and the existing mounted-row bound. |
| Chat popup | `bun run verify:chat-popup`; `bun run verify:chat-hud`; `bun run verify:steering`; `bun run verify:session-transcript-renderer`; `bun run verify:session-reconnect-ownership`; `bunx tsc --noEmit`; Electron syntax checks; `bun run build`. In Electron open one session twice (one popup), a second session (two popups), direct send, peer observation, Stop/approval, close-during-turn, main-close/last-window lifecycle, and reduced-motion/theme/font/large-transcript checks. Packaged platform smoke remains release qualification. |
| Native browser/extension/wallet | Full Electron mode; exercise the changed command, restart Electron, and verify persisted state. For AI Trader run both `bun run verify:ai-trader-inference` and `bun run verify:ai-trader` in an isolated profile. Accept/cancel installation, confirm `ai-trader-native-install.json` is the install owner, and verify AI Trader is absent from extension loading/listing and produces no extension permission warning. Open/refocus the separate reviewed UI; verify the original Start Trading, Ask AI, place/close/cancel/TP-SL, scheduler, wallet, logout, and settings controls remain. Switch between API-key and Cortex-CLI sources without starting/stopping the scheduler; provider/model loading must settle within the 90-second page budget. Verify finite login errors/timeouts and logout/settings state. With TradingView Desktop absent, verify Open charts offers the fixed official installer action. With Desktop installed, verify selected pairs open or reuse dedicated single-pane tabs, configured/requested timeframes are applied before capture, indicator labels remain visible in captured charts, and screenshots use `tab_switch` instead of changing one active tab's symbol when matching tabs exist. In the mocked utility-engine harness, verify Start does not open a directory picker, captured images are created under the private `ai-trader-screenshots` store, history can read/delete them, and cleanup removes them. Exercise Start/Ask-AI/trade mutation only against that harness or an explicitly unfunded test account; routine smoke tests must not start live scheduling or submit/close/cancel a real order. Separately exercise the authenticated MCP status/coin/chart/prepare path and prove prepare has no side effect. Mainnet for the retained dashboard/MCP path must stay unavailable unless `AI_TRADER_CORTEX_MAINNET=1` is intentionally set. |
| WhatsApp Accountant window | `bun run verify:accountant`; run Electron, open from the WhatsApp sidebar and installed Store card, switch back to Cortex and open again to confirm focus instead of a duplicate window, start/stop only against an authorized test account, scan QR when required, fetch groups from Settings, configure a non-production group, and confirm closing the window leaves the single bot process running. |
| Knowledge Graph | Bootstrap/build, query search and graph endpoints, then verify Markdown vault output. |
| Theme/UI | Check dark and light themes, font scale, narrow layout, and native overlays. |
| Settings/persistence | Reload the route, restart the app, and verify older/missing fields still load. |
| Renderer `localStorage` state | Reload, clear site data, and verify safe defaults plus hydration; test View-menu synchronization where relevant. |
| Account discovery/hosted registration | Test logged-in and logged-out Claude/Codex independently, inspect exact destination/body, and prove network failure cannot block startup. |
| HTTP/stream protocol | Test success, failure, cancellation, and malformed input; update `INTERFACES.md`. |
| Packaging/update | `bun run verify:app-update`; `node scripts/verify-auto-updater.cjs` for default/preserved preferences and the real Electron banner, polling, cross-window About synchronization, retry and cleanup path; `bash -n install.sh`; `bun run dist:dir`; `node scripts/verify-git-review-packaged.mjs <unpacked-app> --expected-commit <full-sha>`; launch the unpacked app, then exercise an in-app update and verify the old renderer remains open through asset preparation, the new renderer returns immediately after the app/support swap, background progress resumes, and a forced post-swap setup failure still relaunches the installed app. `afterPack` rejects renderer output missing the provider-query Git toggle, reconciled end-turn card, or durable `Last turn changes` card, while both release drivers require the embedded revision to equal the release commit. On signed macOS, inspect the packaged `NSAppBundlesUsageDescription`; exercise a self-update with App Management denied and allowed, confirming the denied run is recoverable in Privacy & Security and the allowed run completes. |
| Documentation only | `git diff --check`, local Markdown-link validation, and spot-check every referenced path. |

Use `bun run build` for cross-cutting renderer/server changes or before a release. A provider feature cannot be considered verified solely because a mock or another provider passes.

## Manual smoke path

For broad changes, use this compact end-to-end path:

1. Start `bun run electron:dev`.
2. Open Settings and confirm the affected provider/runtime status.
3. Create a session, receive streamed text, and continue it.
4. Exercise approval, interrupt, goal, or steering behavior if touched.
5. Reload the app and confirm sessions/settings persisted.
6. Open the affected auxiliary view: Browser, Usage, Knowledge Graph, Git, Terminal, or Store.
7. Check the same UI in dark and light themes if markup or CSS changed.

## Change discipline

- Keep API routes thin; put reusable domain work in `lib/`.
- Preserve the provider-neutral engine/event contract. Provider quirks belong in their adapter or runner.
- Validate paths, URLs, IPC arguments, and native-browser commands at trust boundaries.
- Use atomic writes and tolerant readers for user-owned JSON/Markdown state.
- Never log or commit cookies, tokens, credentials, wallet secrets, or complete sensitive transcripts.
- Avoid unrelated cleanup in `SessionsApp.tsx`, `globals.css`, or `internal-browser-main.js`; all three are large integration surfaces.
- Treat Electron preload additions as security-sensitive public APIs.
- Preserve unrelated dirty-worktree changes.

## Documentation workflow

Documentation is part of the implementation:

1. Use the matrix in `CONTRIBUTING.md` to identify affected docs.
2. Update the doc in the same patch as behavior, protocol, state, or theme changes.
3. Update `AGENTS.md` when a feature moves or a new subsystem needs a task route.
4. Prefer links to the authoritative doc over copying facts into several files.
5. Check local links and paths before handoff.

A change is incomplete when code and docs disagree, even if the code builds.

## Debugging boundaries

When diagnosing a failure, identify the layer first:

```text
renderer -> Next route -> domain module -> provider/native sidecar -> persisted/external system
```

- Browser UI works but actions fail: inspect `/api/internal-browser`, its loopback URL/port, then Electron browser logs.
- Terminal UI opens but has no PTY: check Electron IPC, `node-pty`, and packaged native assets.
- Session list is wrong: identify the selected source before editing provider discovery.
- Stream ends incorrectly: compare runner events with the NDJSON contract in `INTERFACES.md`.
- Settings revert: inspect `lib/paths.ts`, settings normalization, write atomicity, and environment overrides.
- Theme mismatch: find the semantic token, then component literal and light-theme override.

## Release notes

Direct Cortex and W3I releases are built on the owner's machines with
`release-macos-local.sh` and `release-windows-local.ps1` and staged through a
shared draft release candidate (`scripts/release-candidate.mjs`). The operator
runbook — pre-flight, Sentry token, commands, build-only vs full, traps, W3I and
recovery — is [RELEASE.md](RELEASE.md); do not duplicate it here. The
tag-triggered `.github/workflows/release.yml` is not the release path while
Actions has no credits. Packaged verification must still cover native-browser
startup, terminal PTY, provider process discovery, and the updater/version tag
path. On `w3i-main`, releases use `w3i-vX.Y.Z` tags, publish to
the private distribution repository in the W3I profile and package the `W3I` / `com.appfactory123.w3i`
identity (RELEASE.md §14); run `bun scripts/verify-w3i-release.ts` and the W3I
App Store verifier before tagging.

Facts the Builder flow below relies on: a direct invocation rejects
`CORTEX_SOURCE_DIR` pointing anywhere other than the checkout containing the
driver and logs its resolved source path and commit before building. A direct
Cortex release requires the canonical `com.local.cortex` / `Cortex.app` identity
(W3I: its product profile) and fails before packaging if the checkout was
customized as `Cortex Development`;
the Builder child (`CORTEX_BUILDER_RELEASE=1`) instead requires
`com.local.cortex.development` / `Cortex Development.app`, publishes a GitHub
prerelease, requires only macOS, and skips the Sentry gate. `SIGNED=0` builds
unsigned. The final `CORTEX_BUILDER_RESULT` line is the machine-readable
Builder handoff; its `published` and `waitingFor` fields say whether the
release candidate was published or is waiting for another platform.

For the guided flow, work in
[`thisiscortex/cortex-builder-app`](https://github.com/thisiscortex/cortex-builder-app).
There, `bun run dev` launches Builder and `bun run dist` builds a direct
unpacked `.app` with no DMG. The packaged Builder includes the canonical `release-macos-local.sh`,
`install.sh`, `build-installer.sh`, Swift installer source, and logo as
application resources. At runtime it executes that release
driver against the app-owned clone via `CORTEX_SOURCE_DIR`; it does not execute
a potentially stale publishing script from the selected fork. Verify these
resources exist in `Cortex Builder.app/Contents/Resources/` when changing
packaging. Also smoke-test launching Builder from a development Cortex process:
the release child must force `NODE_ENV=production`, clear host product/browser
identity and state-directory overrides, and must not inherit
`NEXT_*`, `__NEXT_*`, Electron IPC, editor, or npm lifecycle variables.

To exercise local Builder changes through the real Cortex App Store install
path without pushing them, launch Cortex development with:

```bash
CORTEX_BUILDER_SOURCE_DIR=/absolute/path/to/cortex-builder-app bun run electron:dev
```

Then use Install or Reinstall on the Cortex Builder card. The development
server validates and builds that checkout directly, including uncommitted
files. Production does not honor the override.

The Cortex App Store installer clones or updates that fixed public repository
in managed writable state, runs its canonical `bun run dist` entry point (which
installs/rebuilds Builder dependencies and materializes the ignored Lucide/Xterm
renderer bundles before invoking the pinned Electron Builder), installs
to `~/Applications`, and opens the app. Cortex packages no Builder source.
Builder needs no GitHub App: users sign in with their own GitHub CLI login
(`gh auth login`, run hidden by Builder) and the `repo` scope allows
`POST /user/repos` for the account-owned public `cortex-ai-sessions-dist`
destination; `workflow` is needed only to sync release workflows. Run
`bun run verify:builder-gh` for the hermetic fake-`gh` sign-in checks. Before
distribution run `bun run verify` and `bun run dist` in the Builder repository,
then run `bun run verify:builder-appstore` here,
and smoke-test one public and one private source repository. Confirm login
creates or reuses the public distribution repo and excludes it from the source
picker. Test both the normal three-asset release and the optional four-asset
DMG release from each source visibility; mount the DMG and confirm its embedded
command resolves the distribution repo's latest release at install time, even
when the DMG was built for an older tag. For the signed-DMG
case, install the Developer ID Application certificate in Keychain and select a
folder containing `notary.env` plus `AuthKey.p8`. Confirm preflight rejects a
missing folder, strict `codesign` passes without Finder/resource xattrs,
`spctl --assess --type execute` reports an accepted notarized Developer ID
source, and `stapler validate` succeeds for both the installer app and DMG.
Never add that signing folder to Builder resources or a release artifact.

The macOS `install.sh` attached to the latest public release is the canonical
clean-install and in-app-update bootstrap. Using
`releases/latest/download/install.sh?download=1` keeps it aligned with the
matching app and support artifacts while forcing GitHub's asset-download
response. The macOS graphical installer rewrites an embedded release-specific
`install.sh` URL to the configured distribution repository's
`releases/latest/download/install.sh` path and does not pass its build tag as
`CORTEX_VERSION`. Raw development URLs remain unchanged; explicit command-line
installer version pins remain supported. The public raw `install.sh`
compatibility copy and Windows
`install.ps1` remain production assets, not merely release attachments.
`sync-install.yml` reads those raw files back after pushing to the dist repo,
and release workflows gate on exact raw-source parity. If a release gate reports
a stale installer, run **Sync installers to dist repo** and wait for the raw
readback check rather than publishing a release asset alone.

## App API 1.5 and Fincept verification

Run `bun run verify:appstore-approvals`, the host-bridge/AG-UI/MCP-services and
App Store core/engine verifiers, typecheck and build for shared confirmation
changes. The approval verifier bundles its TypeScript harness and executes it
on Node, matching desktop Next: Bun 1.3.14's node:http shim does not reliably
propagate Unix-socket disconnects in this test. It checks real Node socket
cancellation, permission/identity/argument binding, replay/expiry, native prompt
defaults and actual installer/service child environment filtering. Generated
verifier files are removed on completion.

Fincept's sibling repository owns native source/payload provenance, synthetic
credential/approval/job tests, the real native/provider/dialog/Stop verifier and
the checkout/archive/fixture-signed-registry/uninstall ladder. The release also
requires the full corresponding-source archive and its build-manifest receipt.
A successful native/dialog fixture is not a funded broker execution test or
proof of production GitHub App installation access. See `APPSTORE_FINANCE_APPS.md`.

### Web3Intelligence Earning Dashboard sign-in latency gate

`bun run verify:sweet-wallet-dashboard` covers bounded idle polling, focus
supersession, stale replies, timeout recovery, cancellation, and native focus
after verified callbacks. To exercise the real React dashboard and both auth
hooks, run `bun scripts/verify-sweet-auth-renderer.mjs`, open the printed
loopback URL, and read `/results`. The isolated fixture holds provider-data
requests indefinitely and delays config by 250 ms: the sign-in panel must still
disappear within 2.5 seconds of an external callback (without a page click or
focus), or within one second when focus supersedes a stalled status read.
It covers Google and Apple, verifies no stale reply restores sign-in, and uses
no real session or external service. Stop the fixture server after verification.
For a negative control, set `SWEET_AUTH_FIXTURE_BASELINE_REF=52dae375` and
`SWEET_AUTH_FIXTURE_PORT=39075` before launching the same fixture. Its old hook
must fail the external-callback latency gate. These controlled timings do not
measure Apple's/Google's external login latency
or a cold development compile; native callback focus still needs the real app.

### Meta setup regression checks

For changes to Meta onboarding, run `verify:cli-updates`,
`verify:muse-code-subscription`, typecheck, and a production build. Verify both
product profiles in the UI. A fresh isolated HOME must expose **Install Muse
Code**, run the real official installer, and transition to sign-in without a
terminal or restart. Keep the existing user's CLI/auth state intact. The Muse
subscription verifier covers a tool that starts before the answer but completes
after it (including object arguments); also run a real Meta tool turn, reopen
its transcript, and inspect the collapsed/expanded work disclosure.

The About CLI list must also survive its empty → checked transition: translation
hooks stay at component scope, not inside the per-provider summary helper.

### Messenger extraction verification

Set `CORTEX_MESSENGER_SOURCE_ROOT` to the sibling
`cortex-messenger-runtime` owner checkout. Build both local platform artifacts
with its `scripts/build-release.mjs`, then run `bun run verify:messenger-runtime`,
`verify:telegram-autoreply`, `verify:sidecar-lifecycle`, `verify:accountant`,
`verify:appstore-engine`, `verify:appstore-api-version`, `verify:support-bundle`,
`verify:dependency-locks`, and typecheck. These checks use isolated synthetic
login/state; do not start/restart the user’s existing dev app or send real
messages. Owner archives must contain no user state. Core support inventory
ships `bot/` with whatsapp-web.js and qrcode-terminal for free WhatsApp auto-reply,
with whatsapp-web.js pinned to upstream commit `064a3d5` by tarball URL until a
release carries its fix for WhatsApp Web renaming message-id `_serialized` to `$1`
(without it group lookups and media downloads fail with an opaque "r"),
and must contain neither Telegram source nor teleproto.
A registry release and real-account QR/2FA/DM/Accountant qualification are
separate evidence; no simulated client proves them.

### Antigravity MCP composer verification

`bun run verify:antigravity-mcp-menu` checks command routing, the bundled creator
metadata/hidden guide, credential-free config projection and mounted ChatShell/
Composer/manager behavior in Chromium. It verifies My MCPs rerender stability,
creator selection/send, unchanged Grok/Kimi/web gates, both themes, narrow
windows, font scales and reduced motion. Set `CORTEX_TEST_CHROME` if Chrome is
not in a default location. The native config view is read-only; these checks
do not claim an upstream MCP connection or native configuration mutation.
Store checks cover search, installed matching, safe links, unavailable Desktop,
refresh and bounded isolated TLS transport (temporary OpenSSL certificate).
For live catalog proof, open Antigravity Desktop on macOS and call
`listAntigravityMcpCatalog` or open `/mcp` → Store; compare its names/order and a
search result with Desktop's Add MCP Servers. No account/config mutation is
needed. The browser fixture uses catalog responses; live Electron/native-overlay
behavior remains a separate smoke check.
The verifier also checks agy user-MCP add/remove/readback and shared lock
exclusion with an isolated CLI fixture, plus mounted My MCPs registration that
submits `provider:antigravity` and shows the agy label without Gemini. These tests
do not write the user's provider config or claim a real agy installation round-trip.

### AI Trader payload extraction

Set `CORTEX_AI_TRADER_SOURCE_ROOT` to the sibling `cortex-app-ai-trader` checkout
for Core verifiers. In the owner checkout run `node scripts/verify.mjs`,
`node scripts/build-release.mjs`, then
`CORTEX_CORE_DIR=/path/to/Cortex-AI bun scripts/verify-appstore.ts`. The harness
uses scratch state, the real signature/archive/install engine, corrupted-file
repair/rollback checks, private-route guards, and a separate Electron utility
process/native page with no account keys or exchange actions. No existing user
app is restarted or stopped. Run Core typecheck, `verify:ai-trader`,
`verify:ai-trader-inference`, `verify:appstore-lifecycle-mcp`, App API ledger and
`node --test electron/ai-trader-engine.test.js electron/ai-trader-lifecycle.test.js`.
The 13 MiB payload must be absent from Core packaging; only host bridges remain.
A production signed-registry download/native readback is a separate opt-in
qualification after website publication. No funded account or real order is
permitted in routine smoke tests.

Claude in-app login compatibility checks:

- `bun run verify:claude-cli-login` checks the existing scoped OAuth
  response-header policy.
- `bun run verify:claude-cli-login:ui` mounts the production setup card against
  fake login responses and the production host-selection policy. It first exercises
  the real login route with fake CLI processes for both browser modes, including
  snapshot/input/completion/cancellation/error contracts without provider state.
  Windows x64/ARM64,
  Apple Silicon, Apple Silicon under Rosetta and Linux use internal launch,
  automatic callbacks and popup recovery. Intel Macs and failed x64 Mac hardware
  probes use external launch, reopen, pasted-code submission and CLI completion
  without internal-browser reads or closure. Both Mac architectures deliberately
  report the same `MacIntel` renderer label. These are routing fixtures, not real
  Mac hardware or account qualification. Set
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if Chrome/Edge is not at a detected path.
- `bun run verify:internal-browser-native` opens a temporary Electron fixture
  window with a scratch profile and a local HTTP page. Native Windows mouse input
  requires a visible view. It checks navigation/history/tabs, refs, typing/clicks,
  redacted reads, recording Stop/Save/remove and host-authorized script injection
  across navigation. It does not use the running app's profile or any account.
- `bun run verify:claude-cli-login:native` runs the real native browser controller
  in a scratch profile with intercepted fixture origins. It verifies the
  original Electron identity on requests/DOM, unchanged partition/application
  fallback, popup partition/cookies and opener postMessage/close, plus
  popup sandbox state matching the opener, ElevenLabs same-origin handler
  in-tab session-storage retention, no inherited preload and no automatic debugger.
  Passing `--google` to this verifier instead checks Google's
  public sign-in form in a real federated popup. `--google-lookup` additionally
  submits the fixed reserved address `cortex-auth-check@example.invalid` and
  requires account-not-found rather than insecure-browser rejection. These
  online probes never enter a real account, password or authorization code.
  The Node wrapper owns the scratch Electron process tree and closes it after
  a short shutdown grace if native Windows teardown stalls. Its success marker
  is emitted only after all assertions and controller/server cleanup complete;
  forced fixture exit does not qualify native application shutdown behavior.

On Windows/Electron 42.4.1, an isolated comparison on 2026-10-05 reached the
public form with either identity. After the same reserved identifier was
submitted, the stock-Chrome-shaped rewrite reached `/v3/signin/rejected`, while
Electron's original identity reached account-not-found. Form-only success had
missed this regression. The native controller now preserves the original
identity; Claude CLI login uses the internal browser on Windows, Apple Silicon
macOS and Linux, while Intel Macs use the external browser. Google does not document its detection
rule, so these results do not establish universal embedded-browser acceptance.

A public form or fixture success does not prove account authorization. The
real authentication smoke remains Sign in to Claude, Continue with Google,
user approval, automatic CLI completion and provider auth-status readback.

The manually dispatched `verify-intel-voice.yml` qualifies Whisper packages,
model and daemon readiness on macos-15-intel/Python 3.12 without rebuilding
Next/Electron. App-install smoke remains distinct from speech proof.

Run `bun run verify:trading-skill-activation` for Claude's per-turn named-skill
gate. It covers fresh/resumed turns, Default/Plan/Full modes, hidden runtime
memory, native AI Trader MCP attachment and activation/deactivation without
changing provider settings. Pair with `verify:dopamine-appstore`,
`verify:system-prompts`, typecheck and a real desktop install/chat check.

Run `bun run verify:ai-trader-native-login` with
`CORTEX_AI_TRADER_SOURCE_ROOT` pointing at the reviewed app package/owner checkout.
This real Electron renderer test uses isolated empty storage and a main-process
watchdog to catch native login MutationObserver loops without user credentials.

`verify:trading-skill-activation` additionally runs the seven-engine adapter
matrix (144 calls): new/resume, Default/Plan/Full, hidden context, named activation
and return to ordinary chat. Auth/model transports are fixtures; this does not
claim live access to a provider. A real Codex `plugin/list` app-server RPC verifies
the effective runtime disable, since CLI installation listing is not proof of
the app-server's active policy. Antigravity/Grok legacy config bytes must be
restored after every case. Live Desktop proof remains a separate runtime check.

For physical TradingView proof, install the official signed Desktop app, leave
it closed through MCP discovery/health and ordinary new/resumed chats, then use
one explicit named chart request to launch/connect and read chart state. Close
the QA-owned app and resume ordinary chat to test that activation is not sticky.
Dopamine 0.1.3's Claude `.mcp.json` explicitly forwards the product runtime-root
environment variable; parent-only inheritance is not sufficient for stdio SDKs.

`bun run verify:ui-shared-reads` checks shared subscriber cadence/manual refresh, Cortex Reflex busy/reload, and opening resource invalidation.

`bun run verify:ui-sidebar-hygiene` mounts subscriber status and the project row boundary to prove idle dispatch/render suppression plus optimistic repair, notifications, selection/open/delete callbacks, stable read-only predicates, and delete fencing for late pin/custom-folder resolver responses. `bun run verify:session-catalog-client` additionally covers deletion during in-flight project-page and required-session reads plus expanded-tail replacement across a new catalog generation.

### TradingView startup regression release gate

`build:standalone` first runs `verify:trading-safety`. The macOS and Windows
release workflows additionally run `node scripts/verify-trading-safety-packaged.mjs
<unpacked-app>` against the copied payload before publication. A stale
launcher fails even when the checkout source is correct. Physically qualify a
disposable old installation through Update/relaunch with TradingView closed:
ordinary fresh/resumed chats and auxiliary clients leave it closed, while one
explicit named live-chart request can still connect. Code-only migration does
not restart trading services or rewrite credentials/provider registry versions.

### Whop restore login qualification

Run both `verify:whop-purchase-restore` and `verify:whop-purchase-restore:electron`,
Browser action/bridge regressions, typecheck and production build. In a packaged
app with an empty Cortex Browser Whop session, Restore must open the normal
Whop sign-in page; the user completes their own login, then the same page
automatically returns to the active-product Software app and existing hosted
license verification. Repeat with an existing session, expired cookies,
Cortex/W3I profiles, tab close, Browser hide/Stop and retry. Cookie readiness
and local protocol fixtures are not proof of live Whop membership.

`node scripts/verify-whop-restore-electron.cjs --live-login` verifies that a fresh
real Electron partition opens Whop's public email sign-in form without entering
credentials. `--packaged-app <unpacked-app>` loads the controller from the
actual ASAR and verifies its source identity before the native fixture matrix.
Neither replaces a user-completed live Whop login/membership qualification.

`bun run verify:callbot-updates` uses the host platform's installed-app layout and checks platform-aware release selection, manifest/channel rejection, disk-only cache reads, update status readback, already-current completion, and lifecycle subscription gating. On POSIX hosts it also exercises macOS app/driver rollback against disposable folders; Windows explicitly skips that shell-only fixture. It does not install into Applications or certify a physical Windows upgrade.

Windows runtime qualification (2026-10-13): the current checkout's Electron
development app on Windows Arm64 upgraded the official x64 CallBot from 1.3.17
to 1.3.18 through the App Store **Update** button. The real release manifest,
byte count and SHA-256 passed; the existing VB-CABLE device was reused; NSIS
completed and lifecycle readback reported `success`, `Updated`, and 100%.
A fresh release check returned both versions as 1.3.18 with
`updateAvailable: false`, and the Updates tab showed **You're up to date**.
Opening CallBot from My apps launched its Home view with voice agent, PC and
messaging account ready; History still rendered six saved calls and their
existing transcripts. Ten existing configuration/session/log files retained
their SHA-256 hashes, and all 425 inventoried authentication/client/debug files
remained present. This qualifies the development App Store upgrade and reopen
path on this machine; it does not qualify a packaged Cortex release, a clean
install, driver installation, rollback, or a new physical call/audio test.

## CLI-Anything verification

Run `bun run verify:cli-anything` for deterministic catalog projection,
request-boundary, containment, receipt, shim and no-shell checks. Run
`bun run verify:cli-anything:live` only when network access is intentional; it
installs the pinned Mermaid harness into a disposable Cortex root, verifies the
real package/version/help/shim path, uninstalls it and removes the temporary
state. The live verifier never writes the normal Cortex profile or a global
Python environment.

Any trust-manifest change additionally requires source/license review, a clean
isolated package install, expected entrypoint readback and the target harness's
real backend test profile. `bunx tsc --noEmit`, `bun run verify:cortex-skills`,
`bun run verify:cortex-mcp`, `bun run verify:ponytail` and `bun run build` cover
the shared UI/guide/MCP/system-prompt boundaries.

For sidebar MCP changes run `bun scripts/verify-sidebar-agent.ts`,
`bun scripts/verify-cortex-core-tools.ts`, `bun run verify:cortex-mcp`,
`node --test electron/session-open-main.test.js`, `bunx tsc --noEmit`, and
`bun scripts/verify-session-transcript-renderer.mjs --composer-toolbar-only`.
The sidebar verifier uses a disposable directory and simulated renderer IPC;
the mounted Electron suite checks the actual React subscriptions and draft
provider transition. Neither is proof of a packaged provider-driven MCP turn.

`bun run verify:product-platform` also runs the product-navigation fixture. It
pins the two W3I feature-card declarations, their non-placeholder store-style
icons, descriptions/accents and renderer CSS contract, while proving Cortex has
no product navigation entries.

Run `bun scripts/verify-sidebar-e2e.mjs` for the sidebar/MCP development E2E.
It starts a separate Next dev port (and therefore separate `.next-dev/<port>`),
a temporary Cortex state root, disposable Codex rollout catalog and Electron
profile. It loads the full app with the production preload and real sidebar and
session-open controllers, then uses the real MCP stdio client/server and
`/api/cortex-tools` route. The test-only Node preload seeds an authorizing turn
inside that isolated Next process; it is never loaded by normal app launches.
The scenario covers folder creation/listing, a blank draft with a folder target,
session move and original transcript readback, Cmd+N last-active cwd, rename,
reload persistence, UI drag home, right-click New session, the three working
folder options/default selection, Cmd+Shift+N, group removal and rejected
unauthenticated calls. The folder-picker IPC returns a deterministic disposable
path; the native OS dialog and a live paid provider turn are outside this test.
Provider transcript bytes must remain unchanged throughout. The command prints
the retained temporary evidence directory (`result.json`, `sidebar.png`, Next
and Electron logs), and stops its own child process groups. Set
`CORTEX_SIDEBAR_E2E_PORT` to reuse a free test port/cache. This does not cover a
packaged build or the entire production main-process startup graph.
The runner records recoverable desktop-development hydration warnings separately
from the feature assertions. A passing sidebar scenario is not a claim of a
warning-free startup console; inspect the retained Electron log and screenshot.

## Integrated macOS toolbar smoke

Run `bun run verify:integrated-titlebar` on a
macOS display. The isolated fixture uses production window options, preload,
appearance script and CSS with representative toolbar markup; it checks native
button position, launch marker, both themes, three font scales, two widths,
native button input, hidden-sidebar safe area and non-workspace route inset.
It neither opens provider sessions nor qualifies the complete packaged workspace.
Optional `CORTEX_TITLEBAR_SCREENSHOT=/absolute/path.png` captures the web content
(native traffic lights are outside Electron's `capturePage` image).

Set `CORTEX_TITLEBAR_ORIGIN=http://127.0.0.1:<dev-port>` on macOS to verify the
hydrated Next workspace against an existing local server instead of the static
fixture. This uses an isolated Electron browser profile, checks the marker after
hydration/reload, 12 toolbar overlap states and the real sidebar hide button.
It does not send provider turns. The static fixture cannot catch root-hydration
marker loss; use the live mode for changes to the appearance initialization.

## File viewer verification

`bun run verify:file-viewer` runs native read/sender/picker/window regressions,
file-target and syntax fixtures, then mounts the production File viewer inside
an isolated Electron window. The mounted proof reads synthetic local text/code,
Markdown, HTML, image and PDF through the actual native controller; checks HTML
source-first UI/Code switching, opaque sandboxing, preview-local storage,
gesture zoom and the separate-window handoff; checks visible
syntax colors in both themes, paging/context, missing-file recovery, picker
grants, process/system-temp roots, nested document/project path resolution,
unique bare-basename recovery, duplicate/incomplete fail-closed behavior,
native project-root containment and sanitized missing-path errors,
native Copy path/Copy page/context-menu copy, late-response rejection and file
context menus. It creates temporary
userData/sessionData before Electron ready, retains real HOME and never uses a
user conversation as a fixture. The window is visible by default for PDF display inspection;
`CORTEX_FILE_VIEWER_VISIBLE=0` is only a nonvisual test mode. Artifacts are printed on completion.

Also run `verify:chat-markdown`, `verify:chat-markdown:surfaces`,
`verify:file-preview`, `verify:session-transcript-renderer`, typecheck and the
normal application build. Native macOS Finder behavior and physical Windows
Explorer/package behavior remain distinct from synthetic IPC assertions.
Baseline/replay instructions are in `plans/file-viewer/baseline-2026-10-27/`.

When invoking checks from a packaged Cortex session, remove inherited
`__NEXT_PRIVATE_STANDALONE_CONFIG` for a source build: it is serialized runtime
configuration, not a complete source-build config. The normal source build used
for File viewer verification is
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG NODE_OPTIONS=--max-old-space-size=8192 bun run build`.
The transcript renderer's Profiler assertions require
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG NODE_ENV=development bun run verify:session-transcript-renderer`
when the calling host inherited `NODE_ENV=production`. The full renderer suite
also invokes its existing catalog-delete race/generation-tail checks before
comparing the strict expected assertion list.

## Brain MCP verification

`bun run verify:brain-mcp` runs isolated strict-contract, build/media lifecycle,
preference migration, domain/revision and authenticated-route checks.
`bun run verify:brain-mcp:ui` mounts the real preference hook in disposable hidden
Electron and verifies delayed-read/mutation ordering plus shared-job discovery,
queue/cancel, reload recovery, phase/error display state and selection boundaries.
`bun run verify:brain-mcp:live`
is opt-in: it runs real Codex compilation and public YouTube ingestion through the
authenticated MCP route, using temporary Brain/preferences state that it removes.
It needs working Codex authentication and network access. Keep physical packaged
UI, actual transcription and canonical provider-session selection proof separate.

If the Cortex host exports `TURBOPACK=1`, run the standard source build with
`env -u TURBOPACK -u IS_TURBOPACK_TEST NODE_ENV=production bun run build`.
The inherited selector can mix a webpack source build with Turbopack runtime
behavior; the Brain MCP verification observed a `/404` default-document prerender
failure until these host selectors were removed. This command is a source check,
not a distribution or release workflow.

`verify:brain-mcp` also captures the actual compiler inference prompt and checks
that valid 200–499 character transcripts are retained, including a short first
source followed by longer sources, while enforcing the 180,000 character budget.

## YouTube Brain input baseline

Before the approved progressive video-input change, run
`node scripts/run-brain-youtube-baseline.cjs --out plans/brain-youtube-video-input/baseline-2026-11-16`
once. Each unit group runs in an isolated Bun process; the mounted Manager unit
group uses disposable hidden Electron and forbids network. The runner records
JUnit, per-case UI results, stdout/stderr and source/test hashes, and refuses an
existing snapshot directory. A known UI twenty-video guard failure is retained
as a real baseline failure. After implementation use a fresh output directory,
compare stable case IDs/hashes, and document intentional limitation-test edits;
never overwrite the original baseline. See that plan for the affected scope.

After implementing Option2, run the same YouTube baseline runner into a new
`after-implementation-*` directory. It now includes the video API/MCP unit suite
and hashes the resolver/pane/state helper. Preserve the original baseline folder.
The previously pending cases are executable assertions; the UI cap20 test now
requires the twenty-first unchecked candidate to remain disabled.

## Brain Editor planning baseline

`node scripts/run-brain-editor-baseline.cjs --out plans/brain-editor/baseline-2026-11-16`
captures the pre-editor clone/store, API/MCP, retrieval and mounted Manager cases
plus existing source-build/session/default/history regression groups once.
It refuses existing output, isolates module mocks by process and records hashes
and raw failures/TODOs. Preserve that directory; after implementation use a new
output directory and compare case IDs. See `plans/brain-editor/README.md` and
`TEST-MATRIX.md`; the original checkpoint did not ship an editor.

Brain Editor implementation uses the same runner with a fresh after-implementation
directory. Existing FAIL/TODO case IDs are retained as real assertions. New route,
source-revision migration, rebuild and mounted editor cases supplement that
comparison. Use separate processes for Bun module mocks; never overwrite the
original125-pass/2-fail/18-TODO snapshot. The compiler verifier also confirms that
all selected text reaches inference when the aggregate fits180,000 characters.

The local ad-hoc signer resolves entitlements from `electron-builder.config.cjs`,
matching the packager. Product profiles describe identity and permissions copy;
they do not expose an entitlements path. Re-signing an already packaged local
app does not require repeating the Next build.

## Windows Installed Apps verification — 2026-11-30

On Windows 11 x64, the source Cortex Development profile at `ccd98b94` plus
the Windows launcher/Markdown changes passed `verify:installed-apps` (15 native
tests), the Windows Electron shortcut round trip, `verify:visualize`,
`verify:file-preview`, typecheck and a production Next build. The mounted
Markdown benchmark passed its unchanged 8 ms p95 threshold at 6.5 ms. A separate
product-platform run retained an unrelated macOS signing-source assertion
failure (39/40 native tests); neither the signing script nor its test was edited.

Physical Computer Use with a disposable downloaded HTML app proved update
v1→v2, level-1 preload isolation, level-2 bridge after a human-approved grant
and reopen, downloaded level-3 refusal, same-process reopen state, native
shortcut launch/relaunch, singleton reuse, uninstall cancellation and standalone
process exit. This is partial source-runtime evidence, not release qualification:

- Opening the same app from the workspace and its shortcut showed different
  localStorage counters (3 vs 0). Their Chromium profiles are distinct.
- A standalone counter changed to 1 returned to 0 after full process exit and
  relaunch, including a repeat with over 30 seconds before normal Alt+F4 close.
  The persistence cause remains unresolved.
- The launcher currently creates Start Menu entries, not Desktop shortcuts.
- Human-operated revoke/denial and actual uninstall cleanup remain pending;
  cancellation is not proof of successful uninstall. Provider-authored physical
  installation was blocked by the provider's file-write policy. Packaged
  cold-open, authenticated inference and physical macOS were not tested.

Local evidence is under `%TEMP%/installed-apps-windows-qa-20261130-be3b8d1a/`:
`UI-RETEST-20261130.txt`, raw command logs and Computer Use screenshots 11–30.
In particular, screenshots 21/22 compare entrypoints and 27/28 show the
standalone persistence failure. Keep these failures visible when continuing QA;
passing fixture verifiers does not close the physical gates.

## Windows Mini App fixes — 2026-12-04

On Windows 11 Pro 10.0.26300 x64, `main` at `abfca5d2466734c59cee784f863cf49d7f950c96`
plus the uncommitted Mini App fixes passed typecheck and the complete standalone
production build with Node 22.23.4/Bun 1.3.14 (345.6 seconds). No distribution,
tag or publication was performed. All Mini App hermetic gates, Installed Apps
Electron/Windows, Builder miniapp-package, dependency lock parity, Visualize,
file-preview, chat-markdown, approvals and system-prompts passed. The full Builder
develop-run lifecycle gate and normal/fast Electron development smoke also passed.
Real Codex CLI
SDK one-shot and persisted/resumed sessions also passed; that is separate from
inference inside a native app window.

Normal-entry Cortex Development with an isolated profile and disposable project
provided physical Computer Use proof of PowerShell-authored HTML installation,
separate hosted Counter execution/reopen and full-host cold-open with Count=1
preserved, approved uninstall with an empty installed index/snapshots/portable
data/shortcut readback, immediate
active-chat approval visibility, and mounted Web→Electron toolbar updates while
preserving the HTML bytes. A fresh natural-language AI request containing
“without asking me for an API key” selected Electron and the bundled direct CLI
SDK without an API-key input or `llm.invoke` fallback. Its static file-map /
`GetFullPath` write exposed an additional live provenance failure, then passed
the same Install dialog with “Made by the agent” and all 12 source checks after
the bounded decoder fix. Regression fixtures were added after that live proof;
dynamic expressions/paths, read/download results and altered mapper code remain
untrusted.

The initial broader run exposed stale relay, tooltip/focus and usage-wait
assertions. The follow-up below records their fixes and subsequent regression
results; the product poller/usage implementation and deadline were not changed.
Physical native Electron /
Tauri build, install and app inference remain unqualified on Windows: the local
native artifact/install policy is macOS-only and this machine has no Rust/Cargo.
No system toolchain was installed to hide that blocker.

Evidence and per-command exit/timing logs are under
`%TEMP%/cortex-miniapp-fix-20261204-1a7813db/QA-REPORT.md`. Actual Computer Use
screenshots 07, 14, 19, 20, 21/22, 25 and 27 respectively show provenance, mounted
kind, inline approval, AI routing, the additional red/green, full-host cold-open
and completed uninstall.
The report records final smoke/cleanup receipts separately. These results do not
qualify a packaged release, physical macOS behavior or a native Windows binary.

## Windows regression verifier follow-up — 2026-12-04

On the same `main` SHA and Windows/Node/Bun toolchain, the complete mounted
transcript renderer passed (66.1 seconds). A normal-entry Cortex QA session was
first opened through Computer Use: Shift+Tab from quota focused Context and
visibly revealed the token tooltip. The QA app was then closed. Hidden mounted
tests now use offscreen rendering plus browser focus emulation before starting
the fixture, with a visible/focused precondition. This exercises actual CSS and
attention-aware polling without altering product attention policy. The context
assertion uses the browser's number formatting. Approval retains its 1500 ms
deadline; parked quota waits retain their badge/Stop owner while responding is
false, then transition through retry and completion at the existing cadence.
The runner awaits exit before retrying temporary-directory removal on Windows.

Additional stale fixtures discovered by the complete run were corrected:
sidebar absence checks tolerate a removed folder and restore a retired source
row before the independent pin-reorder case; fork history uses the authoritative
backward-page envelope/cursor; popup controls read `/api/status` and cover both
available and unavailable CapForge. Relay and browser setup assertions follow
the current silence/host-progress and product-only desktop contracts. Updater
assertions check backup-before-copy and failure rollback rather than destructive
replacement. The separate Windows installer rollback verifier passed.

Product-platform and session-fork verifiers also passed: the signing assertion
follows configured entitlements and bundle-derived helper names, and fork
fixtures use one host-canonical cwd for snapshots and first-send capabilities.
No signing script, installer or application runtime was changed in this
follow-up. Earlier Mini App implementation changes remain intact. Physical
macOS execution was unavailable; source-level profile/signing checks are not
physical signing proof. The previous standalone production build/smokes apply
to the unchanged application code; this test-only follow-up did not rebuild it.

`verify:windows` passed its first 23 checks, including the repaired relay/voice,
updater and Builder release-driver checks, then stopped at AI Trader's missing
owner checkout (`CORTEX_AI_TRADER_SOURCE_ROOT/runtime/manifest.json`). That is
an environment blocker, not an aggregate PASS. All six checks after AI Trader
passed separately (CUA installer/service, CRM source/window, cinematic cleanup,
macro HUD). A checksum-verified portable jq was used only through the verifier
process PATH; no system installation or PATH change was made. No skip was added
for the absent AI Trader payload.

Final focused runtime polling, typecheck and touched JavaScript syntax checks
passed. No task-owned app/build process remained. Two failed diagnostic renderer
scratch directories (about 48 MiB total) remain outside source because automatic
command review rejected their deletion; subsequent verifier scratch cleanup
completed normally.

Logs, red/green results, scope comparison and the real tooltip screenshot are
under `%TEMP%/cortex-regression-fix-20261204-48e8ecf6/QA-REPORT.md`.

### Windows local Electron packaging check — 2026-12-07 (acceptance pending)

The Windows x64 native Mini App path now packages an `.exe` and runtime tree;
macOS retains its existing `.app`/ad-hoc-signing path. External Windows disk
operations use Electron's `original-fs`, while bundled host bridge/bootstrap
reads remain ASAR-aware. This is required in production packages: a real
Electron-main probe reproduced `Invalid package ...default_app.asar` with the
virtual filesystem on a long external runtime path, then copied all 110835
archive bytes and the 10804-byte bundled bridge using the separated filesystems.
The runtime manifest recognizes `original-fs` as an Electron builtin, retaining
all other package/dynamic-import review gates. No QA-only runtime branch exists.

Two standalone builds/typechecks passed. The unmodified production Cortex
profile (`Cortex`, `com.local.cortex`, userData `Cortex`) and the isolated QA
profile both passed Windows unpacked smoke, transcript-worker and bundle-budget
checks. The production-profile packaging config changes only its output folder;
both packages are unsigned local verification outputs, not published releases.
The existing Mac packager/build-output/setup fixtures passed 10/10; physical
macOS execution has not been performed on this Windows machine.

Computer Use confirmed the Copy log repair and frozen dependencies/official
Windows runtime preparation. The user manually reproduced the archive failure
on a real provider-authored disposable Counter, then installed/opened it after
the repair. Computer Use observed its separate native window, clicked +1 to
reach Count=1 and closed it; its process exited. This does not establish the
complete native install/update/uninstall matrix or an NSIS installation PASS.
Existing runtime/dependency/Mac process-reader fixtures still need their Windows
alias/platform expectations updated after acceptance. Bare `verify:installed-apps`
currently needs PNG/WebP/SVG file loaders (the unchanged assertions pass with
them); `verify:windows` stops at missing jq in the Builder release-driver test.
Neither is an aggregate PASS. Evidence and exact logs are under
`%LOCALAPPDATA%/CortexQA/Builder-20261207/windows-native-fix/QA-REPORT.md`.

### Builder Mini App host-platform verification — 2026-12-07

On Windows x64, `main` at `6ff6b38c3a3e5ac7aa16bc99a1b6dbc2778f3598`
plus the uncommitted fixes, Mini App Builder now selects the server-owned host
platform. Windows uses the local `dist:win` recipe, x64 EXE and PowerShell
installer; macOS keeps its DMG architectures, signing/notarization and optional
Windows cloud build. Windows rejects Mac signing/store options. The platform
is available before source selection, avoiding an initial Mac-only description.
This is shared production code, with no QA-only packaging behavior.

Acceptance preceded fixture changes. Computer Use opened the installed Builder
inside a normally launched, unsigned production-profile Cortex package with an
isolated home/state directory. Both New mini app and the disposable Counter
showed Windows copy; release controls showed local EXE and no Mac controls.
All 17 real preflight checks passed. A real Codex turn called Mini App get/check
and confirmed the Windows target without publishing. The actual managed NSIS
recipe and trusted split Bash build driver completed, then the Windows app
passed package/PE and launch/content smoke inside an Electron utility process.
The external-ASAR raw filesystem and Windows profile cleanup fixes were checked
in that packaged context. The generated EXE is unsigned; its installer was not
executed. Builder Pass was inactive, so upload/publication remains untested.

The final standalone production build/typecheck and Windows unpacked,
transcript-worker and bundle-budget gates passed. Builder Mini App packaging,
release recovery, MCP, actions/usage, develop-run and branded dev verifiers
passed. Twelve Mac recipe combinations matched HEAD exactly, and all ten
existing Mac packager/build-output/setup tests passed; physical macOS execution
was unavailable. Physical Tauri packaging remains blocked by absent Rust/Cargo.
At that checkpoint, broader Builder fixtures failed on Windows: App Store
backing evidence, Windows/macOS cloud asset-copy fixtures, POSIX submission
permissions, and branding URL-to-path conversion. The fixture-portability
follow-up below repairs those five gates; actual publication remains untested.

jq 1.8.1 was checksum-verified and installed under the user's release-tools
directory, with only user PATH updated; machine PATH was preserved. The QA app
was closed after testing. Source branch/HEAD and existing unrelated edits were
preserved; no commit, tag, release or publication was performed. Logs, command
receipts, red/green screenshots and limitations are recorded in
`%LOCALAPPDATA%/CortexQA/Builder-20261207/builder-platform-fix/QA-REPORT.md`.

### Builder regression fixture portability — 2026-12-07

The five remaining Builder verifier failures were reproduced and corrected in
the verifiers, without changing runtime code. App Store fixtures now initialize
a real Git checkout instead of an empty `.git`, and follow the repository
picker's extracted empty-state owner. Secret/submission assertions use the
private-state validator: exact POSIX `0600` on macOS, effective user/SYSTEM-only
ACL readback on Windows. The independent private-state ACL verifier also passed.

Windows cloud fixtures now put a native `curl.exe` stand-in on a semicolon-
separated PATH. They exercise the same config-only token, download/upload,
retry, cancellation and asset-selection assertions as the existing macOS shell
fixtures; the latter remain unchanged. Branding uses `fileURLToPath`, portable
SHA256 and a valid Windows PNG fixture. Its assertions retain macOS resampling
to 1024 and ICNS regeneration, while explicitly checking Windows preserves PNG
bytes and the existing Mac icon. Route denial and identity checks still run.

Before fixture edits, Computer Use reopened the existing production-profile
isolated package through its normal entry and the installed App Store Builder.
The new-app Windows description, Counter release controls/repository picker
and all 17 physical preflight checks passed. The app was closed afterward.
No runtime rebuild was needed for test-only edits; the preceding production
build/package checks remain applicable to identical runtime bytes. Physical
macOS execution and actual cloud publication remain separate, unperformed
proof; inactive Builder Pass still prevents publication in this QA profile.
Evidence, red/green commands, final matrix and source preservation hashes are
under `%LOCALAPPDATA%/CortexQA/Builder-20261207/builder-regression-followup/`.
All eleven focused Builder/dev gates, typecheck, the private-state verifier,
ten Mac contract tests and twelve recipe comparisons passed. Final diff check
was clean, with no task-owned app/worker or QA listener remaining.

Before pushing, latest main's SDK externalization, preview and entry-authorship
updates merged without conflicts. The new inline-writer fixture normalizes
host path separators before comparing portable relative names; all detection
assertions remain intact. Installed Apps and Mac contract tests are also run
against an exported Git index. Builder packaging's historical `git show`
fixture needs checkout history, so its integration rerun uses the real checkout
with identical committed source rather than the Git-less export.

### Windows managed Rust setup verification (2026-12-07)

At main `c80c72fb`, Rust/Cargo were absent while the Visual Studio 2022 x64 C++
tools and Windows SDK were present. Windows Rust provisioning is implemented
in the shared production host path, rather than a QA-only installer override.
Using the normal Electron development entry and an isolated profile, Computer
Use reached Builder with the owner's authorized existing credentials. The
confirmed Rust setup downloaded and installed the real pinned compiler; cargo
and rustc both reported 1.92.0. The bootstrap installer was removed, system/user
PATH stayed unchanged, and the private compiler was recognized after relaunch.
A real Codex-authored Rust QA Counter passed all 19 source checks and installed
as a hosted app. Its frozen dependency step first reproduced Bun's Windows
`ENAMETOOLONG` on the long managed source path. Sharing Electron's verified
temporary execution-junction helper fixed that production path; the UI retry
completed Bun 1.3.14 plus locked Cargo fetch successfully. Receipts remain in
the original trusted revision and the temporary junction is removed. macOS
retains its original dependency execution path.

Only after live acceptance were Windows authoring/exact-pin and execution-path
regressions encoded. Evidence and individual verifier logs are under
`C:/Users/example/AppData/Local/CortexQA/Tauri-20261207/`, including
`rust-ready.png`, `rust-install-verification.json`,
`tauri-dependency-enametoolong.png` and `tauri-dependency-short-path-result.png`.
The first Cancel click raced completion, so installer cancellation is unproven.
Local Tauri artifact compilation still has its existing macOS-only gate;
Windows native EXE build/lifecycle and production packaged acceptance are not
established by this dependency-install proof. This is not a full-flow PASS.

### Saved voice regression checks

`bun run verify:voice-history-navigation` covers A→B→A, delayed stale responses,
current-call suppression, protected lock/unlock and renderer remount.
`bun run verify:voice-session-opening` includes private archive durability,
paging, wrong-project denial, provider-home isolation and transcript ordinals.
`bun run verify:chat-lock` includes encrypted speech capture, readonly append,
write-window crash recovery, reseal and Remove Lock restoration. Run typecheck.
Native acceptance must also reopen a real disposable provider chat and reload
the renderer, inspect saved speech and speaker badges, and prove another chat
does not display those rows. A badge indicates voice provenance, not an
acoustic success assertion.

Isolated snapshot exclusion `/voice-history/` is root-anchored: it must omit
private runtime data while retaining `components/voice-history/` UI source.
`verify:build-isolated-test` exercises actual rsync for that boundary.
