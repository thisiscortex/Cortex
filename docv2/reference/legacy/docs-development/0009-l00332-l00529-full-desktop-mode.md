### Full desktop mode

Session catalog loading gives the first development page up to 60 seconds for
Next's on-demand compilation; each cursor page keeps a 12-second deadline.
Check server compilation/CPU diagnostics before interpreting a first-load list
timeout as provider-history corruption. `bun run verify:session-catalog-client`
exercises deadlines/recovery without real provider reads; repeat with
`NODE_ENV=production bun scripts/verify-session-transcript-renderer.mjs --catalog-ui-only`
to check production's 12-second first-page deadline (this is a renderer test,
not a release build).

The Electron dev launcher starts Next through Node with the local
Node runtime required by `package.json` (22.x, at least 22.12). It now fails
before launching on an unsupported runtime; use `nvm use 22` or an explicit
installed Node 22 executable for this command rather than changing a global
default. Next is launched with that same Node executable and the local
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

