# W3I architecture (legacy omnibus)

> Use [`../docv2/architecture/README.md`](../docv2/architecture/README.md) for
> maintained, bounded architecture contracts.

## Error reporting ownership

Electron owns Sentry consent, the filtered durable queue and private Next reporting
bridge. Separate main/preload/browser/Next capture owners share one event policy;
API/IPC/handled logging/worker boundaries cover failures that global exception
handlers cannot see. Process-health observation does not enable native dumps.
See [OBSERVABILITY.md](OBSERVABILITY.md) for the runtime call path, safeguards and
qualification gaps.
## macOS target architecture

Cortex/W3I use separate arm64 and x64 applications, not a universal bundle.
CI builds natively on `macos-15` and `macos-15-intel`; publication depends on
both builds, the architecture-independent support bundle and Intel installer
smoke. Releases stay drafts during upload and initially publish as prereleases;
promote only after the physical Intel acceptance in
`plans/intel-mac-support/TESTER_GUIDE.md`.

Mini App Builder selects its local release recipe from the server platform:
`dist:win` and an x64 NSIS EXE on Windows, `dist:mac` and the selected DMGs on
macOS. The Mac signing/notarization and optional Windows Actions flow stay on
the Mac path. Windows cannot run the DMG toolchain locally; a Mac/macOS runner
is required. Both use the trusted split driver and declared-artifact validation,
then inspect and launch the built app with disposable state before publishing.
The renderer cannot override the host or provide publisher commands/paths.

Local/Builder packaging builds Next once with Turbopack by default on macOS and
Windows, installs the original frozen Bun graph
without lifecycle scripts into `.next/target-modules/<arch>`, then packages each
architecture against its own modules. Missing native prebuilds trigger a
source rebuild with the installed Electron version in staging, never in dev
node_modules; required node-pty/uiohook addons must then pass target inspection. `electron/native-arch-policy.js` drops
foreign macOS packages/prebuilds and wrong-architecture `build/` natives so the
loaders use target prebuilds. Stale optional ws natives absent from the locked
target graph are dropped so ws uses its existing JavaScript fallback. `afterPack` replaces traced host sharp packages
with the target packages, checks required natives and excludes arm64 Call Audio
release assets from x64. Every application then passes the complete Mach-O,
bundle-content and executable native/startup checks; bundle sizes are reported without hard limits. An Intel host reports
arm64 as static-only. The dev dependency tree is never replaced by staging. After dependencies and
app-owned assets are materialized, only the packaged `.next/server/**/*.nft.json`
deployment traces are removed; source build traces remain available and runtime
server manifests stay intact. Next's `.next/cache` is rejected
at trace pruning, standalone-copy and afterPack boundaries. Builder strips host
product/browser/state environment overrides so the selected fork owns its
Develop identity; the driver checks the actual packaged CFBundleIdentifier
against its compiled identity gate before upload.

Intel release qualification and W3I branch integration remain rollout evidence,
not implied by a passing typecheck or a Rosetta launch. Packaged smoke opts
into `CORTEX_MACOS_RELEASE_SMOKE_DIR` only for a marked, live-owner directory
under the OS temporary root; it isolates appData before product userData and
singleton initialization without stopping an existing user app.

## Installed response styles

Manifest API 1.6 add-ons can declare one `surfaces.responseStyles` entry. Cortex
reads its bounded body only from a successfully installed package and resolves
the current default plus a per-session override at each ordinary typed Claude or
Codex provider run. Voice, Chat HUD, Builder, web sources, and unsupported local
providers do not receive this prompt layer.

Style-body reads canonicalize the installed root (so an intentionally linked
Cortex state root remains supported) but reject symlinked package ancestors or
final files, non-regular files, and bodies above the 16 KiB ceiling.

## Brains

Ordinary typed Claude and Codex sessions can select one Cortex-owned
Brain: a source-grounded Markdown reasoning model, distinct from response
formatting and voice personality. The renderer opens its picker from the
provider avatar, while Next routes own public YouTube/manual-source ingestion,
tool-disabled compilation, bounded owner-state persistence and exact
provider/home/session selection. Each provider turn resolves the current
artifact afresh through the native system/developer channel; Normal supplies an
explicit withdrawal marker. Source transcripts remain untrusted data and never
enter that channel directly. The app also ships 68 immutable default
Brains under `public/default-perspectives/`: the full sanitized Markdown
corpora are bundled as untrusted reference data. Runtime prompt resolution reads
the bounded profile plus at most four BM25-selected passages for the current
request. Those passages retain source IDs/URLs, are size-bounded, reject
instruction-override patterns and stay inside an explicit untrusted-evidence
wrapper below host instructions; they never gain tool, permission or instruction
authority. User-created Brains use the same bounded retrieval contract over
their owner-state `sources.json` and normalized transcript files. The per-process
LRU holds at most eight parsed default or custom indexes and invalidates a custom
entry when its source/transcript metadata changes.

## System shape

W3I is a local-first desktop application composed of four cooperating
runtime layers:

1. A React renderer (`components/`) hosted by Next.js App Router (`app/`).
2. Node.js route handlers (`app/api/`) that own validation, provider
   orchestration, local filesystem access, and HTTP/NDJSON contracts.
3. An Electron main process (`electron/`) that owns desktop windows, native
   browser views, PTYs, IPC, OS permissions, and local native bridges.
4. External processes and services: provider CLIs, Python helpers, MCP servers,
   WhatsApp/subscriber sidecars, Obsidian, local model servers, and remote web
   APIs.

```mermaid
flowchart LR
  User["User"] --> Renderer["React renderer\nSessionsApp + feature views"]
  Renderer -->|"HTTP / NDJSON"| Next["Next.js route handlers"]
  Renderer -->|"preload IPC"| Electron["Electron main process"]
  Next --> Engines["Engine adapters"]
  Engines --> CLIs["Claude / Codex / Muse Code / agy / Grok CLIs"]
  Engines --> MetaProxy["host-only Meta loopback credential proxy"]
  MetaProxy --> MetaApi["api.meta.ai Responses API"]
  Engines --> Local["Local LLM adapter + local API"]
  Next --> Web["Claude.ai / ChatGPT private APIs"]
  Next -->|"token-authenticated fixed list/read/send"| Bridge
  Electron --> WebHistory["Gemini / Grok.com private web APIs"]
  Next --> State["Local transcripts and Cortex state"]
  Electron --> Native["WebContentsView browser / PTY / OS control"]
  Electron --> Bridge["Loopback browser + computer bridges"]
  Sidecars["WhatsApp bot / resume subscriber"] --> CLIs
  Sidecars -->|"Local API for Local provider"| Next
```

Meta API-key mode reaches Meta's Responses API through the isolated Codex
app-server and host-owned key proxy. Its separate Muse Code subscription mode
starts the official `muse serve` child and speaks MSP over stdio; that child
owns the Meta login, agent loop, and retained session. Cortex projects only
Cortex-started Muse Code chats into its isolated Meta transcript tree for
readback. A process-wide pool shares one Muse host per executable across
workspace-specific sessions, with per-session notification/approval routing.
The parent projection owns the child transcript allowlist; opening a child
performs a bounded read-only MSP request. Abnormal-turn repair replaces only
Cortex's derived projection, guarded against concurrent writers; successful
turns keep the append path. The selected mode never transfers a key or retained provider log
between the two runtimes. See `PROVIDERS.md` for their capability differences.

Local Claude/Codex API-key overrides use a separate Cortex-owned credential
boundary. The renderer submits an input-only key to the loopback, same-origin
`/api/provider-auth/:provider` route; the server atomically writes an owner-only
record below `CORTEX_DATA_DIR/provider-auth/` and returns redacted status only.
Claude CLI processes receive only a fixed `apiKeyHelper` command that reads the
record. Codex app-server processes receive the key after initialization over
JSON-RPC and force `cli_auth_credentials_store="ephemeral"`; only the record's
non-secret revision participates in pool identity. Therefore a rotated key
starts a new warm process without killing an active turn, and neither provider's
OAuth store is overwritten. Direct, tool-disabled Codex structured inference
uses a process-scoped key; ordinary model-reachable shell children never inherit
the managed credential.

## Runtime modes

Local Claude Desktop tool permissions use Claude Code's `PermissionRequest`
hook, an authenticated loopback endpoint and a session-bound in-memory registry.
Electron installs the Desktop-only hook in the user's Claude settings; the
ordinary Cortex approval card returns its decision without selecting or raising
Desktop's window. A separate Electron-main authenticated loopback host and macOS
Node-API AX adapter read the exact Desktop document and press only Stop, using
short-lived generation/snapshot-bound receipts and read-only Desktop/CLI metadata.
Website consent and other Desktop-only dialogs remain read-only. Neither path
borrows Desktop's stdio connection. History remains transcript-owned and
Cortex-owned approval/interrupt registries retain their existing semantics. See
[Desktop session controls](CLAUDE_DESKTOP_BRIDGE.md).

The Windows graphical installer is a separate .NET/WPF process. Its Install
button launches a reviewed embedded PowerShell payload with `-File` and
consented process-only `RemoteSigned`, preserving saved policy, Group Policy
and Defender. `installer-win/InstallerPayload.cs` validates embedded checksums,
stages known resources in a generated temporary directory and supplies the
immutable product profile/config path. It does not fetch and evaluate a remote
bootstrap command. The graphical child clears inherited `CORTEX_VERSION` and
`CORTEX_LOCAL_DIR` and fixes `CORTEX_PUBLIC_REPO` to its embedded product profile;
the builder rejects payloads that assign a version/offline pin. `install.ps1`
selects the newest complete stable Windows release at execution time and checks
app/support sizes and SHA-256 before installation. Reviewed setup source is
also embedded, so an older support bundle cannot substitute that entrypoint.
The child prepends Windows PowerShell's built-in module directory to
`PSModulePath`, keeping `Get-FileHash` available when launched by PowerShell 7.
After Install consent, `installer-win/InstallerLog.cs` saves child output and
the exit code under `%LOCALAPPDATA%/<Cortex|W3I>/Installer/Logs/`, independently
of temporary payload cleanup. The optional computer-control self-test captures
native stderr even under Windows PowerShell 5.1, restores the caller's error
preference, and reports a nonzero exit as a warning so app installation continues.
See `DEVELOPMENT.md` for build/qualification and optional-signing boundaries.

The development launcher enforces the repository's Node 22.12+ / 22.x contract
and runs Next with the same executable. Its development-only uncaught-exception
monitor writes bounded, content-free diagnostics without swallowing errors or
restarting automatically; packaged runtime error handling is unchanged.

## Session workbench ownership

The main renderer's secondary workspace is a session-keyed tab host rather than
global Browser/Terminal booleans. `lib/session-workbench.ts` owns the process-
memory tab registry; `components/session-workbench/` owns the tab strip,
Browser-New-page tool menu and resource adapters. Navigation swaps the visible owner while hidden
owners keep their in-process state. File and side-chat presentation stays in
renderer memory; terminal PTYs and browser pages enforce the same owner across
preload/IPC and the private Next-to-Electron browser bridge. Draft-to-durable
adoption moves the tab registry, Browser pages/context, terminal PTYs and file
targets together before the durable workbench mounts.
Electron's explicit Window menu owns Workbench accelerators so they also work
while a native Browser `WebContentsView` has focus. Renderer focus is reported
with the exact Workbench owner; native Browser focus is resolved from the
owning page. Tab close returns to the existing renderer lifecycle, while a
close shortcut outside Workbench stays in Electron and requires confirmation.

Internal Browser cookies, extensions and OAuth storage still belong to the one
product Chromium partition. Page ownership is a visibility/action boundary,
not a second login profile. Agent browser requests derive their exact
provider-qualified workbench owner from the validated session capability;
renderer requests carry the active workbench
owner, and Electron uses request-local owner state so concurrent background
turns cannot overwrite a process-global current owner. Native view bounds,
selected elements, attached context and retained diagnostics use that same
owner. Renderer-initiated checkout/OAuth/key-setup flows carry the active
workbench owner; product-owned background pages remain outside session tabs.
The renderer appends bounded hidden workbench metadata to local turns. This is
recognition context, not authority: it contains tab state, terminal shell/cwd
and file path/line, never terminal buffers or preview bytes. Metadata values are
JSON-quoted as untrusted data. Typed sends capture the owner before asynchronous
context reads; realtime voice forwards the same bounded block to both speech and
durable executor prompts.

Realtime startup orientation has a separate host-owned process cache in
`lib/voice/context/startup-memory.ts`. Voice-active prewarm binds the
provider session and canonical directory before scheduling a bounded,
tool-disabled ephemeral Codex summary. Speech start consumes only a matching
transcript revision, otherwise using bounded early/recent excerpts immediately.
Generation does not resume the source provider thread, take its writer lease or
append synthetic transcript turns. Host task state and approval gates remain
authoritative; semantic memory is historical data. Live summary replacement is
not enabled by this implementation.

Ordinary voice has two independently paced return paths: WebRTC media and HTTP
metadata. Ordinary clients preserve complete native audio and transcript
chunks; metadata does not mute or reopen output. The nonce acknowledgement
(`result-playback-ready.ts`) remains compatibility for older clients only. The replay generator checks
for events published during suspended yields, including final close/recovery.
`realtime-turn-health.ts` diagnoses stalled input/reply/router turns using quiet
capture and RTP observations; the server atomically refuses recovery during
active/queued work. Composer reconnect preserves manual audio controls and chat
identity without replaying partial work. `realtime-input-device.ts` separates
unrelated topology notifications from actual microphone changes; replacement
ownership prevents stopping a reused sender track or resurrecting capture after
Stop. These ordinary-call policies do not alter isolated phone media.

Product identity is resolved before either runtime starts. The shared contract,
selection precedence, packaging boundary, and extension lifecycle are defined
in `PRODUCT_VARIANTS.md`. Cortex and W3I share the layers below but never share
Electron `userData`, Chromium partitions, mutable state roots, single-instance
locks, updater identity, or product-only extensions.

### Web development

`bun run dev` starts the Next.js UI on the first free active-profile development
port (Cortex `31000–31999`, W3I `33000–33999`). HTTP routes work, but
Electron-only features are absent unless their loopback bridge environment
variables point at an already-running native controller. Cortex Browser has no
second headless engine: its route returns `503` without the Electron bridge.
Gemini and Grok.com history/send likewise require the desktop bridge and return
`WEB_HISTORY_DESKTOP_REQUIRED` when it is absent.

### Electron development

`bun run electron:dev` uses `scripts/electron-dev.js` to coordinate the Next
development server and `electron .`. The launcher resolves one product profile
and passes the same immutable product environment to both children; neither
child independently infers the checkout. Electron loads the renderer through HTTP,
exposes `window.claudeSessions` through `electron/preload.js`, and starts native
browser, terminal, and computer-control controllers. The launcher generates one
web-history bridge token and gives it to both child processes; cookies still
remain inside Electron's persistent browser partition. The launcher also sets
the launch-only `CORTEX_ELECTRON_DEV_INSTANCE=1`; before singleton acquisition,
Electron names that non-packaged process `Cortex Development` (or the active
profile equivalent) and assigns separate `userData`/`sessionData` plus a
development AppUserModelID. This lets an installed Cortex and its source dev
window run concurrently without sharing Chromium state or a singleton lock.
Provider homes, `HOME`, and the checkout-backed `CORTEX_PROJECT_DIR` remain
shared so the dev window can exercise the same local sessions, while mutable
Cortex state moves to `~/.cortex-ai-sessions-development` through its isolated
`CORTEX_DATA_DIR`. Packaged launches ignore the flag. It resolves state from
an explicit environment override or the current checkout's `.env` and never
consults the packaged app's `~/.cortex-ai-sessions-w3i.env`. Both development
children are pinned to `~/.cortex-ai-sessions-w3i`, never Cortex's unsuffixed
state root. The coordinated server selects the first free port in the active
profile's development range (Cortex `31000–31999`, W3I `33000–33999`); setting
`PORT` selects an exact override for both Next and Electron while preserving
the preflight occupied-port check. Each Next development process compiles into
a port-scoped tree such as `.next-dev/33000/`, isolated both from parallel dev
servers and from the `.next/`
tree used by production and packaged builds. A concurrent build or dev process
therefore cannot remove route modules from the running Electron server. On
Windows only, the launcher removes the selected free port's stale
`.next-dev/<port>/cache/` before spawning Next. Turbopack is the default
development compiler; `CORTEX_DEV_TURBOPACK=0` selects the explicit Webpack
diagnostic fallback, whose hook disables filesystem caching. This bounds the cache
pack that otherwise grows by multiple GiB during a long UI run. The selected
port's server/static/type outputs and every other port tree remain untouched;
macOS and Linux retain their existing Webpack fallback cache behavior.
The Turbopack engine receives a 4 GiB task-graph target so a long-lived full UI
run evicts compilation work instead of growing without bound. This is not an
RSS hard cap: Node, rendered modules and native mappings remain outside it.

`bun run electron:dev:fast` is the release-speed complement to HMR mode. It
stages the existing `.next/standalone` through the same reviewed copy-assets
boundary used by packaging—including generated transcript parser assets—and
starts that production server as the Next sibling while Electron remains non-packaged with
the same development identity, bridge credentials and isolated mutable state.
`electron:dev:fast:rebuild` refreshes the production renderer first. Source
changes require that rebuild; the fast mode deliberately owns no HMR path.

Development shutdown is ordered by `electron/dev-shutdown.js`. On launcher
`SIGINT`, `SIGTERM`, or `SIGHUP`, `scripts/electron-dev.js` sends `SIGTERM` to the positive
Electron-main PID only and leaves both detached process groups and Next alive.
The launcher resolves and spawns Electron's native executable directly; it does
not retain `node_modules/.bin/electron`, whose Node shim does not forward this
signal to the native main process on macOS. This makes the retained positive PID
the process that actually owns the cleanup handler below.
Electron main first awaits the Local Concierge host's idempotent `close()`
boundary; that boundary drains an already-authenticated command, makes at most
the controller's one semantic app-quit cleanup/hangup attempt, and awaits
adapter disposal/system-audio restoration. Only then does main enter the normal
`app.quit()` lifecycle. The launcher waits up to 150 seconds, which exceeds the
reviewed 60-second command plus two 30-second cleanup bounds and normal bounded
quit cleanup. After main exits, the launcher can safely reap its detached
renderer/helper group and Next; if main does not exit, the same group kill is
the bounded last resort only after that outer grace expires. This path issues
no dial, reconciliation, or arbitrary native-host request. Packaged app quit
behavior is unchanged by the development-only signal handler.

### Native Internal Browser passkeys

Electron 45 is the minimum runtime for Cortex's macOS native platform-passkey
integration. Before Electron ready, `electron/internal-browser-webauthn.js`
checks platform, packaged state, runtime version and API availability, then
configures `app.configureWebAuthn({ platformPasskeys: true })` at most once.
`electron/main.js` passes that controller into
`createInternalBrowserController`; each persistent Internal Browser session is
bound idempotently. When Electron asks which authenticator to use, Cortex
chooses `platformPasskeys` only when that exact system authenticator is offered;
it never silently substitutes Touch ID. Discoverable-account selection is
cancelled rather than projecting credential/account material into Cortex UI.
The operating-system credential-provider sheet remains the only owner of the
human choice.

The controller exposes only a bounded status copied into browser snapshots:
`{state:"configured", mode:"platform", qualification:"unverified"}` or an
unavailable reason (`unsupported_platform`, `unsupported_runtime`, `unpackaged`,
`api_unavailable`, `configuration_failed`). No challenge, credential ID,
assertion, authenticator data, client data, QR payload, user handle or account
name enters logs, diagnostics, IPC, HTTP, MCP or persisted state. Web-only Next
has no Cortex Browser engine and therefore exposes no passkey path.

Native configuration is deliberately fail-closed and does not prove signing
authority. Fixed relying parties need a registered App ID, embedded provisioning
profile, Associated Domains and matching AASA. Arbitrary relying-party QR needs
Apple's managed `com.apple.developer.web-browser.public-key-credential`
entitlement in the App ID/profile. These outer-app-only entitlements must not be
inherited by Electron helper bundles. The repository currently has neither the
managed approval nor provisioning/AASA evidence; therefore the runtime reports
qualification as unverified and physical signed packaged proof remains pending.

Executable resolution is platform-total: Windows prefers the Bun `.exe` shim
and uses an explicit trusted `cmd.exe /d /s /c` fallback only for a `.cmd`
shim, while the macOS/POSIX Electron launch retains the package-resolved native
executable and its positive-PID cleanup ownership. Child argv and exit status
remain owned by the coordinator; no provider or Electron process is launched
with `shell: true`.

The macOS-only iOS Simulator controller is another Electron-main boundary.
`electron/ios-simulator-main.js` validates the main-window sender, enumerates
devices through fixed `/usr/bin/xcrun simctl` argv, and keeps session/device
ownership only in process memory. It streams bounded JPEG frames from pinned
AXe when the helper is available and otherwise captures a one-frame-per-second
read-only `simctl` fallback. Renderer coordinates are scaled against AXe's
device-point frame and revalidated in main before fixed tap/swipe commands;
typed text crosses AXe stdin, never its process argv. A separate IPv4-loopback
host authenticates Next with a launch-only bearer and mints short-lived
attachment-generation/turn capabilities. Only that short token enters the
existing first-party Cortex MCP; provider processes never get the preload
bridge or launch bearer. Device lifecycle distinguishes Cortex-booted devices
from devices already booted by Xcode or another tool, so normal quit cleans up
only the former.

The Cortex MCP bearer is not serialized into provider argv or a durable provider
config. `cortexMcpSpawnSpec` writes one owner-only, 60-second handoff under the OS
temporary directory and configures every provider with only the launcher and
handoff path. `scripts/cortex-mcp/launcher.mjs` validates ownership/type/size and
expiry, reads the environment, unlinks the file and private directory before it
imports the real server, then keeps the capability only in MCP-child memory.
This avoids the Codex `-c ... env={...}` process-list disclosure while preserving
the same adapter contract for Claude, Codex/Local/Meta, Antigravity, Grok and
Kimi.

Meta Muse subscription uses the same pattern for its optional per-session
Computer server. `computerControlSessionMcpSpec` writes a separate owner-only,
60-second handoff; `scripts/computer-mcp/launcher.mjs` accepts only the two fixed
Computer workers, consumes and deletes the file, and keeps CUA credentials out
of Muse's durable construction config. Changing the session toggle retires the
warm Muse host so the next turn reloads the exact MCP set.

`electron/ios-simulator-build.js` is the separate build boundary. It performs a
bounded, non-symlink scan below the capability-bound real session cwd, accepts
only a discovered Xcode container/shared scheme, builds into a Cortex-owned
temporary DerivedData directory, and derives the `.app` and bundle identifier
from that output before fixed `simctl install`, `launch`, and
`get_app_container` readback. Xcode receives an isolated temporary HOME/TMP and
a narrow system environment; Electron launch bearers, Cortex capabilities and
unrelated provider credentials are not inherited by project build scripts. The
MCP starts an asynchronous job and polls its
bounded state so provider tool timeouts do not orphan `xcodebuild`. The Next
approval route uses the live turn registry and asks Electron to mint a
60-second single-use build grant for the same capability/turn; Electron, not the
MCP client, enforces and consumes the grant. Capability revoke, Stop, detach,
session deletion, device switch and quit abort the job and remove owned
DerivedData. Only verified launch readback emits the renderer auto-open event.

The cross-platform Mobile Emulator shell selects an independent Android backend
on macOS and Windows x64. `electron/android-emulator-main.js` resolves only
explicit/standard SDK roots, reconciles installed AVD names with live
`emulator-<port>` adb serials, owns at most two attachments, starts selected AVDs
headlessly and streams bounded PNGs through the same renderer dock. Cortex-owned
AVDs receive an ephemeral gRPC port plus emulator-generated bearer token;
`streamScreenshot` scales to 540×1200, renderer acknowledgement keeps only the
newest pending frame, and an off-main `createImageBitmap` canvas presents it.
The client targets `127.0.0.1` with HTTP proxying disabled so the bearer cannot
follow inherited proxy environment.
An externally started AVD, unavailable token discovery, or stream failure falls
back to the bounded ADB PNG loop. It never embeds or reparents the emulator Qt
window. Fixed adb argv covers readiness, fallback screenshot, touch, swipe, key
events and privacy-reduced UIAutomator output; printable ASCII uses an
interactive adb shell over stdin. Exact Unicode uses the authenticated emulator
clipboard followed by one fixed Ctrl+V key combination. Process ownership
preserves externally started AVDs and terminates only Cortex-launched children.
Electron startup opens only the Android loopback bridge. Explicit attach adds a
random `qemu.cortex.owner` marker and atomically records its PID/AVD/serial under
Electron `userData`; a later launch terminates a prior-run process only when the
live command line proves the exact marker, AVD, headless flags and console port.
Malformed state, probe failure and PID reuse fail closed without signalling.
The Mobile Emulator selector suspends rather than immediately releases its
previous backend: frame/build work and agent authority stop, the attachment
generation rotates, and a Cortex-owned Android AVD receives the same ten-minute
idle lease used by pane close/deactivation and explicit detach. Reactivation
cancels that lease and resumes the same process; expiry stops only a
Cortex-launched AVD. Externally started AVDs are never idle-killed.

Graceful quit cancels idle timers and awaits Android controller disposal. For
each Cortex-owned process, disposal sends TERM, waits for exact command-line
identity to disappear, escalates to KILL after the bounded grace period, and
fails closed while retaining the ownership receipt if exit remains unproved.
A hard crash therefore leaves an exact PID/marker/AVD/serial receipt which
startup revalidates and reaps before exposing the bridge; neither path scans or
signals an unrecorded emulator.

`electron/android-emulator-build.js` is the approved build boundary. It finds a
bounded Gradle wrapper project under the capability cwd, resolves Java and SDK
`aapt` from reviewed locations, invokes `GradleWrapperMain` without `cmd.exe` or
shell interpolation, and redirects Gradle home/build output to an owned temp
tree. One debug APK is inspected, installed, launched and checked with `pidof`.
The Android loopback host mirrors iOS owner/generation/replay/action-lease and
one-use build approval semantics but has a separate bearer and tool namespace.
Windows ARM64 constructs the IPC surface only to return an explicit unsupported
status and never probes or starts SDK tooling.

`mobilebuildmcp@2.7.1` is an exact development build input, not a packaged Node
runtime. `copy-assets.mjs` validates AXe 1.8.0, its universal binary SHA-256,
the complete four-framework tree digest and license notices, then copies only
those reviewed assets. `after-pack.js` thins AXe and every framework binary to
the target architecture, removes upstream signatures and development-only
headers/Swift modules, and reconstructs standard framework bundle symlinks
before Electron signs the app. Packaged resolution accepts only this signed
resource; a global helper cannot replace it.

### Packaged Electron

`electron-builder.config.cjs` projects the active `ProductProfile` into the
builder configuration. `electron/after-pack.js` writes the selected profile to
`resources/product-profile.json`; packaged Electron and Next use that baked
identity and do not inspect Git metadata. The packaged Electron archive carries
the shared `lib/product/port-policy.js` module that `main.js` and
`product-profile.js` require before app readiness; its absence is a packaging
failure rather than a runtime alert.

The Electron app archive is built from a generated `.next/electron-app/package.json`
with only main, preload, and utility-process runtime packages. The root
`package.json` remains the source/build manifest. Installed sidecars receive a
separate runtime manifest generated by `scripts/build-support-bundle.mjs`.
`electron/write-app-manifest.mjs`
recursively checks package imports in `electron/` (except the browser-extension
bundles under `app-plugins/` and `extension-shims/`) and `products/` before
packaging, and fails when a new runtime import has not been reviewed. Electron
Builder follows those packages' transitive and platform dependencies. The Next
standalone tree remains a separate resource. Native addons, including the CUA
SDK's dylib beside its addon, stay in `app.asar.unpacked`.

`afterPack` also materializes `Resources/appstore-node/` from one official,
architecture-specific Node.js 24.22.2 archive. The macOS arm64/x64 and Windows
x64 URLs and SHA-256 values are source-pinned; downloads are cached only in the
ignored build tree, extracted before signing, checked for contained links and
required Node/npm/npx/license files, and recorded in
`cortex-appstore-node.json` with pre-sign hashes of the executed entry points.
Runtime validation rechecks npm/npx everywhere and node.exe on Windows; macOS
relies on the pinned archive before signing plus the signed outer bundle because
codesign may rewrite the nested Mach-O after the manifest is created. Packaged
Electron passes only that resource root to the Next utility process. The
manifest App Store engine maps its own `node`, `npm` and `npx` commands to this
runtime and prepends its bin directory for app-owned subprocesses; the rest of
the desktop keeps its existing provider/runtime resolution. Development does
not download or require the packaged runtime.

The build uses Next's `output: 'standalone'`. `electron/copy-assets.mjs` copies
the standalone server, static assets, required scripts, the four voice route
assets, bundled App Store add-on sources, and native dependencies into
the packaged resources. `electron/next-tracing-policy.js` first rejects inferred
checkout-wide asset globs at Next's webpack and standalone tracing boundaries,
before they can traverse runtime data. Normal imports and globs scoped to a
known asset directory remain traceable; scripts are copied explicitly.
The copy also asserts `cortex-skills/sites-hosting/SKILL.md` and both
`scripts/sites/` helpers. Guide rendering resolves their paths from the running
standalone root; it does not depend on a machine-specific provider plugin cache.
Next tracing also consumes the same path-aware state policy
used by the copy and `afterPack` boundaries. That policy blocks mutable root
state and mixed-root private data, including local agent settings/worktrees and
WhatsApp Accountant companies/Google sync state, while retaining only the
reviewed `.claude/launch.json` and Accountant example CSV source files. The
copy removes any traced residue and asserts the resulting tree; `afterPack`
asserts before and after copying and again after symlink materialization.
CapForge product source, renderer, MCP and fixtures are absent from Core and
therefore cannot enter the standalone tree; they ship only in the separately
signed manifest package. The `afterPack` hook also replaces Bun-generated
standalone symlinks that resolve back into the source checkout with their
contents before macOS signing, while rejecting destinations outside the bundle
and checkout. This keeps the installed app self-contained and prevents
`codesign --deep --strict` from rejecting an external symlink destination.
Legacy session GET responses have a separate process-wide byte LRU in
`lib/session-transcripts/response-cache.ts`. Cheap source validation and the
existing representation ETag inputs gate inactive-response reuse before the
engine reader. The LRU retains raw JSON bytes under a 64 MiB/256-entry budget;
bodies above the 4 MiB per-entry ceiling use canonical readback without admission.
`json-response.ts` keeps the native serializer for conservatively bounded small
DTOs, buffers only cacheable bodies, and streams larger plain JSON DTOs with
backpressure/cancellation and bounded string/UTF-8 chunks. The pure page worker
retires after 60 idle seconds and restarts from the validated source on demand;
active/queued work is never interrupted by that idle timer.
Parsed-rollout and Claude observation budgets remain independent source-byte
proxies. Full engine facades for turns/fork/export and continuous renderer
history retain their existing contract. Large plain Codex-format synchronous
reads use a descriptor-backed re-iterable JSONL source instead of retaining a
full UTF-16 file and split array. The line-only normalizer emits no provenance
and does not encode each line for unused byte offsets; the record/page path
retains its exact descriptor coordinates. A revision race uses the original
immutable-string fallback instead of reporting a growing session missing.

The session-transcript worker prototype is a separate ESM asset at
`scripts/session-transcripts/worker.mjs`. Its typed host configures one active
read and a 32-job waiting queue; jobs carry a canonical root/file capability and
the worker revalidates containment and exact BigInt-derived file identity before/after descriptor
reads. Deadline starts at enqueue, retry preserves cancellation, and close waits
for worker retirement. In addition to the metadata read, its internal
`parse_digest` job imports the packaged generated parser. Its cold/full path
rereads the checked descriptor twice through the bounded line source; after
warmup, a stable append advances worker-owned normalized/provenance state from
the last complete byte and reads at most the append delta plus a 256 KiB guard/
partial-record allowance. It returns only the artifact hash, semantic digest,
bounded counts, and classified metrics—not transcript records. The internal
`read_page` job reuses that normalized/provenance entry rather than a legacy
full read. It pages a single chronological stream of item envelopes, UTF-8
field fragments, and update operations; a giant field's envelope is emitted
once and later fragments continue under the same 2 MiB worker-result cap. Same
exact root/file capability/artifact/record-limit requests coalesce in the host before a
descriptor is opened; the worker keeps the resulting normalized value in a
128 MiB logical LRU and returns hit/miss/accounting only. The host rejects a
wrong artifact/version/result shape; protocol v6 transports device/inode IDs as
canonical unsigned 64-bit decimal strings and distinguishes cache,
incremental, and full-fallback results, while rewrite checks bracket parsing and
result publication. Rewrite, truncation, rotation, guard mismatch, compressed
input, and incremental failure are classified full-worker fallbacks. It receives
the host-resolved temp-directory path through startup data for compressed
scratch files, keeps an empty environment in production, and does not import provider
turn/approval registries. Both standalone-copy and `afterPack` assert
byte-identical regular worker/host assets; the unpacked macOS smoke runs the
bundled host client through Electron's own executable from
`Resources/standalone`, with temporary fixtures. Qualified Codex-family
interactive history reads use the worker page route; legacy full reads remain
for callers that require the complete export contract. The mounted workspace
uses a 24-record worker page while the route retains its generic 200-record
default; cursor paging remains the sole authority for older history. The
display-only opening tail may survive an active append only when the descriptor
and path retain the resolved device/inode, do not shrink, keep the requested
session/cwd and an exact reread of the parsed range is byte-identical; it never
restores lifecycle or Send authority. C2c raises the bounded worker input to 70 MiB
and V8 old-generation envelope to 384 MiB after two 68.16 MiB/800-message
fixtures proved 115.26 MiB logical cached output including provenance, zero raw-body accounting and a
20-cycle RSS plateau on Node22 and unpacked macOS Electron. Those are measured
execution envelopes, not a relaxation of the 128 MiB logical cache or 256 MiB
normalized-data budgets. The dedicated Next page route performs bounded
provider rollout authority lookup and revision-bound cursor validation before it
calls this worker; it does not invoke the ordinary full session reader. It
checks the metadata descriptor revision again after the worker response, then
owns the page representation: bounded title lookup, persisted-turn/owner/lease
reconciliation and one reread after a successful stale-turn repair. Metadata
gets its own representation revision, so it cannot reset or mix an incomplete
worker generation. The route retrieves bounded whole-field facts for selected
fragmented text/image fields, applies the shared host policy, and re-fragments
the visible result. The mounted bridge stages incomplete generations,
auto-continues either a staged or initial partial window, and preserves the last
good/optimistic surface until replacement is complete. Identical poll pages
return the prior client state and representation envelope, so the bridge does
not republish or clone the active chat. Page generations still bind cursors and
replacement windows, but item IDs are derived from immutable session provenance
rather than the file generation; valid appends therefore keep existing React
rows and disclosure state mounted. Cross-platform
file-race/soak qualification remains in the session-performance plan.
The sidebar uses a separate metadata catalog boundary. A provider refresh
normalizes project/session summaries into 500-row shards under
`.cortex-run/session-index`, publishes one atomic current/previous pointer, and
never stores messages. `GET /api/session-catalog` reads the valid snapshot first,
leases its generation for cursor traversal, and schedules a coalesced refresh
only after provider-root watch invalidation or a 60-second fallback interval.
New process watchers treat a loaded durable snapshot as their clean baseline so
the first cursor traversal cannot race a provider scan; an event arriving
during a scan remains dirty for the next pass. Rows are canonicalized by
`(provider, homeIdentity, slug, sessionId)` when scanned and again when an older
persisted snapshot is read; the newest deterministic metadata row wins without
touching provider files. On an uncached mount the renderer publishes one
project-head projection with at most five durable rows per project. It does not
continue cursors eagerly: a project-local action reads the next five rows from
the leased generation, while cursor expiry rebases only that project to its
prior desired depth. Flat and project leases are isolated; a new generation or
current Chat Lock policy revokes a project cursor before it can return stale
metadata. A bounded exact-row resolver supplies session-pin and
active/working safety rows without inflating a project's durable page. The
renderer retains last-good projects on failure and windows every loaded project list
against the actual sidebar viewport, so many small projects cannot evade the
global mounted-row budget. Provider model discovery and first Knowledge Graph
bootstrap begin only after that first full catalog generation is usable. Legacy
`/api/projects` remains unchanged for BotControl, Crucix and project mutation
callers.
Project pins are a separate owner-only `project-pins.json` display preference.
The project-head projection joins only pins whose project is already visible
after Chat Lock filtering, so a pin neither grants project authority nor leaks a
hidden slug. Pin changes affect the project-head ETag but not the immutable
catalog generation or outstanding session-page cursors.
Project and single-session DELETE routes use a post-mutation refresh helper:
an older in-flight scan is allowed to settle, then a new scan publishes the
post-delete generation before the mutation response returns. Project aliases
and non-native session aliases are a separate Cortex-state path keyed by
provider/slug/session; they are applied while catalog rows are materialized,
which retain `derivedProjectLabel`/`derivedTitle` for reset, cwd matching, and
workspace badges. Claude/Codex/Meta session rename instead uses each provider's
native title store. No folder rename enters provider storage, and no alias
changes provider resume identity.
Codex compressed rollouts use cwd/title/update metadata from the provider's
read-only `state_*.sqlite` index and are never decompressed on the catalog path.
Antigravity catalog discovery merges writable CLI plus bounded agent/IDE brain
metadata; unknown imported metadata remains visible with partial coverage.
Catalog/Electron startup fixtures never replace GUI `HOME`. A server-only test
seam (`CORTEX_SESSION_CATALOG_TEST_MODE=1` plus a canonical provider root below
the OS temp directory) redirects metadata discovery and Codex page authority
while Electron keeps real
HOME, scratch `userData`/`sessionData`, and a nonpersistent partition. The seam
is host environment only, rejects non-temp/symlink roots, and is not accepted
from renderer requests.
The standalone copy carries exactly the five reviewed cua-driver metadata
and license files. Its runtime binary is never bundled: one provider-neutral
Next coordinator downloads the current-platform artifact on normal Electron
startup, verifies its exact size/hash and bounded archive graph, then stores it
below Cortex's writable state root. A Computer-enabled turn joins that same
single-flight operation before provider dispatch, so every provider reuses the
same receipt, install and Electron daemon. Explicit Uninstall or Cancel remains
a durable startup opt-out; enabling Computer later is the explicit retry. This
installer is independent of App Store state. Packaged release-smoke profiles
skip automatic network provisioning and retain their hermetic asset checks. Stage B
starts an MCP child with a disk-only receipt/active-pin capability probe and a
host-minted signed session identity; it adds read-only `computer_use` only when
that proof succeeds. The child does not launch CuaDriver, and capture/list
calls fail closed until a later authenticated Electron service owns the driver.
When `CORTEX_COMPUTER_USE_PREVIEW=1`, the Claude and Codex stream adapters
recognize only the exact `computer_control.computer_use` call, validate its MCP
image result into a bounded process-memory cache, and emit a small presentation
reference through the existing session stream. The cache and its same-origin
GET route live in the standalone Next process, matching the single-process
assumption already required by the live-turn broker; Electron and CuaDriver do
not receive a second capture request.

The generic bundled-add-on copy also carries
`addons/chrome-devtools-mcp/{package.json,package-lock.json,server.mjs}` but
excludes its `node_modules`. An explicit subscribed App Store install runs the
locked, script-disabled npm install in a private staging directory below
`CORTEX_DATA_DIR/apps/chrome-devtools-mcp`, smoke-tests real isolated Chrome,
then atomically promotes a versioned runtime receipt. The bundled standalone
source is never mutated. Runtime leases defer physical deletion after uninstall
until active MCP children exit. Node qualification uses Electron's executable
in Node mode, and the child receives only an allowlisted runtime environment.
The shared App Store MCP registry contributes the fixed `chrome_devtools`
wrapper to all seven local-provider configuration formats. Chrome itself is
lazy: the MCP child starts with the provider turn, while its separate headless
temporary-profile Chrome starts only on the first browser tool call. It neither
connects to Electron `WebContentsView` nor accepts a profile/debugging endpoint
from the renderer or provider.

The Call Assistant adds one smaller immutable resource set to the standalone
tree: `call-assistant-assets/granted-flags.json` plus the BlackHole guard's
`scripts/build.sh` and `src/main.c`. `copy-assets.mjs` copies exact regular
files with fixed modes and byte checks; `afterPack` repeats the containment,
regular-file, and executable checks before signing and after standalone symlink
materialization. Packaged Electron reads its grant only from
`Resources/standalone/call-assistant-assets`, and packaged Next resolves the
guard build source only from the same signed standalone root. Neither process
falls back to mutable `CORTEX_PROJECT_DIR` for code it will execute during
administrator-approved installation.
`electron/main.js` then:

- chooses an available app port inside the active profile's production range
  (Cortex `32000–32999`, W3I `34000–34999`);
- starts the computer-control and internal-browser loopback bridges;
- forks the bundled standalone Next server through Electron's
  `utilityProcess` using `CORTEX_PROJECT_DIR` for mutable state;
- waits for the server, creates and immediately shows the main `BrowserWindow`, and loads its URL;
  only the Windows release-smoke harness starts that window hidden;
- creates native `WebContentsView` browser tabs only when the renderer provides
  browser panel bounds; and
- owns terminal PTYs, system permission prompts, menus, extension popups, OAuth
  popups, and the macro HUD.

The primary macOS window uses `titleBarStyle: hidden` with native traffic
lights at `{x:14,y:19}`. `main-window-options.js` passes the launch-only
`--cortex-integrated-titlebar` argument; the preload exposes `windowChrome` and
the root appearance script applies the integrated-toolbar CSS before hydration.
`components/window-chrome/WindowChrome.tsx` restores that marker in a layout
effect after hydration, preventing native traffic lights from overlapping the
sidebar brand when Next reconciles the root HTML.
Sidebar tools and the workspace session header own drag regions, with controls
and menus excluded. Other routes reserve a top drag strip. Windows/Linux and
auxiliary windows retain their existing native chrome. This is presentation-only:
no provider or persistent state changes. Packaged native behavior still requires
a packaged smoke check.

On Windows the PTY controller treats process exit and resource disposal as one
idempotent lifecycle. It detaches listeners and finished ConPTY pipe/worker
handles exactly once, uses direct `taskkill.exe` argv for an explicit live kill
instead of node-pty's post-exit console helper, and remembers a bounded set of
retired IDs so kill-after-exit is harmless. The computer-control loopback
controller stops accepting connections, drains active responses, closes idle
sockets, awaits `server.close()`, and shares one Promise across repeated
`stop()` calls. Electron's before-quit path awaits every registered native
shutdown owner before the final quit.

Windows CI and local releases launch the unpacked application's baked product
executable in a launch-only release-smoke mode after `afterPack`. The verifier
supplies `CORTEX_WINDOWS_RELEASE_SMOKE_DIR`, a marked live-owner OS temporary
directory, plus the smoke flag and a report path directly inside that directory.
The shared isolation helper selects temporary appData before product userData and
singleton initialization, allowing the installed app to keep running. Normal
launches retain their ordinary profile. The hidden window still loads the real packaged Next
server. A deterministic loopback local-model fixture is discovered through the
normal status route and one request traverses Cortex's Responses-to-chat
adapter; native browser, computer-control, and PTY controllers are then probed
before a JSON health result is atomically written and normal Electron shutdown
runs. The flags and report path are verification-internal and absent from normal launches.

Packaged private bridges bind operating-system-assigned IPv4-loopback ports and
pass their exact URLs to the Electron-owned Next child. Coordinated development
allocates those addresses before spawning Next or Electron. Internal Browser,
mobile emulators, CRM and Local Concierge receive launch-owned ports and exit
on collisions. Callers
must use the environment-provided URL rather than a fixed port, so W3I cannot
discover or attach to a Cortex bridge.

Electron obtains a same-profile single-instance lock before it starts native
services. A second launch exits and asks the existing Cortex window to restore
and focus itself. This keeps the renderer, native `WebContentsView`, and
internal-browser loopback bridge in one process rather than letting a new UI
control a hidden browser owned by an older process.

The realtime-voice bridge is separately bound to an ephemeral `127.0.0.1` port.
Electron main owns its random per-launch token, validates the exact renderer
origin before upgrading a WebSocket. The bridge registers at Electron startup;
the first local voice request starts `scripts/stt_daemon.py` over private stdio.
The selected speech model stays loaded while a voice session is active, then the
daemon exits 60 seconds after the last session closes. Apple Silicon on macOS
13.5 or newer always uses MLX Whisper Small
(`mlx-community/whisper-small-mlx`). Intel Macs, older macOS releases, and systems
whose managed MLX setup failed use OpenAI Whisper `small`. The MLX installer
pins `mlx-whisper==0.4.3` and the daemon keeps one process-global model holder
for transcription. A compatible independently installed STT component under
the shared voice-runtime root may provide the Python/script entrypoint after
Electron validates its script/lock hashes, executable and minimum macOS
version. If it is absent or invalid, the bundled helper remains active. The
Next TTS provider makes the same local artifact check and uses the bundled
Pocket helper as fallback; a custom TTS Python override keeps its priority.
Public runtime artifacts contain neither model weights nor the Jarvis clone.
An explicit local Jarvis install on a compatible Mac uses a separate verified
TTS artifact and the pinned public Pocket model archive. Electron verifies the
model's archive and inner file hashes, copies the already bundled Jarvis state
into its owner-only managed profile, runs a nonempty offline PCM check and only
then activates the artifact. When that release is absent or unsupported, the
existing app-updater repair path remains available.
The compact `/api/local/transcribe` fallback invokes the separate one-shot
helper but passes the same fixed OpenAI Whisper `small` model. Both paths use
Whisper's canonical cache root, preventing the earlier `base` + `small`
duplicate and making an already-installed checkpoint visible to either path.
Windows uses `electron/voice-windows-install.js` for the same explicit trusted
TTS action. It selects a working Python 3.10–3.12 interpreter, installs fixed
Pocket 2.1.0 into a staged managed environment, verifies the existing pinned
model and bundled clone with offline PCM, then promotes and rechecks the
environment. A failed replacement restores the previous environment. It does
not restart or update the app. The compatible-Mac artifact path is unchanged.
The explicit STT installation action on a compatible Mac first tries the
reviewed public release artifact: fixed repository/tag/name, exact byte count
and SHA-256, bounded tar entries/links, isolated import qualification and atomic
activation. A missing release retains the managed installer path; a digest or
archive validation failure is reported without activating it. Only the user
action may then download a missing model. Initial prebuilt artifacts are
qualified for macOS 26 arm64; older supported systems use the bundled path.
Every Live voice utterance requests automatic language
detection across Whisper's complete language set; the final bridge event carries
the detected language and language probability separately from transcription
confidence. MLX decoding is clipped to the captured audio duration and drops any
model segment that can only originate in padded audio beyond that boundary.
The local Live voice fallback sends no PCM to Next or a remote speech service.
The renderer only receives the loopback connection capability through preload;
raw PCM is never sent to Next or a remote speech service by that fallback. Packaged
builds copy the v5 VAD model, worklet, and ordinary SIMD/threaded ONNX WASM
loader and binary into `standalone/voice-assets/` before Electron starts it.
The route reads this directory in packaged mode and the original package
assets in development. The renderer bundles VAD/ORT code; the standalone server
does not need either complete package tree or the WebGPU/JSPI/asyncify variants.
There is no per-session language preference or bridge override; Electron
stabilizes interim output by committing only word prefixes shared by consecutive
whole-window transcriptions. Browser VAD uses MicVAD's ScriptProcessor adapter
in Electron because its renderer can advertise AudioWorklet without a usable
worklet execution context. It starts from a 250 ms silence window and
adds a 500 ms continuation grace so a short thinking pause can remain part of
one utterance. Short
utterances do not start periodic partial recognition work; longer utterances may
show partials, and if an in-flight partial already covered the full utterance,
Electron reuses it as the final transcript rather than running the model twice.
When PCM TTS is ready, playback goes through the shared user-activated WebAudio
context. The default path pauses capture while Jarvis responds and rebuilds the
VAD/bridge afterward, preventing assistant playback or stale acoustic state from
degrading later Whisper turns. Full-duplex barge-in is experimental and can be
enabled with `CORTEX_VOICE_DUPLEX=1`; in that mode VAD speech start drives
barge-in through the same Stop/interrupt path as the manual Stop button. The
passive capability preflight checks Pocket availability without loading its
model. An active Live voice start requests `warm=1` and waits briefly for
Pocket readiness. PCM output is not a prerequisite for
the Whisper bridge: after the bounded wait the renderer can arm capture with
text-only replies and periodically recheck capability until Pocket or a hosted
provider becomes ready. A turn started in local `warming` state remains eligible
for one bounded PCM request because `/api/voice/tts` shares that daemon and can
finish the load before the response completes; `unavailable` remains text-only.
Capability includes a separate TTS runtime state and a
safe diagnostic, so the renderer labels the output as warming or text-only
instead of presenting a silent output path as fully ready.
The capability and synthesis routes share one process-global daemon runtime
across their separately compiled Next.js module graphs, so readiness applies to
the daemon that speaks the first answer. If route/process isolation still causes
a cold synthesis request, that request gets the same bounded warmup window
instead of returning silent no-content. If no PCM provider can produce audio,
the renderer stays silent instead of switching to OS/browser speech, so a voice
turn never changes voices mid-playback.
The final STT request is reset from VAD's complete in-memory utterance buffer,
not merely the preceding stream of partial PCM frames, so an independently
observed speech end cannot silently become an empty final transcript.
Electron assigns every buffer reset an utterance generation. A late partial or
final recognition result is ignored when its generation is stale, and therefore
cannot finalize or clear audio captured for a newer utterance.
One uninterrupted utterance is bounded at 60 seconds. For audio beyond
the model's first 30-second decode window, the daemon disables previous-window
text conditioning so an early recognition mistake cannot cascade through the
remaining window.
Short VAD segments are finalized from their captured PCM rather than discarded
as misfires, so a visible partial cannot return to Voice ready without either a
submitted turn or an explicit empty transcription.
Voice latency metrics are renderer-local and opt-in via
`localStorage['cortex.voice.metrics']='1'`; they use monotonic marks and do not
create persisted telemetry.

The separate app-server realtime path keeps media in the renderer: WebRTC carries
microphone and synthesized audio directly to OpenAI, while Next holds one
dedicated non-pooled `codex app-server` child for SDP and ordered
transcript/control/tool/executor events, but no media.
Every such speech child is launched with Codex Browser Use, external-browser,
in-app-browser, full-CDP, standalone web-search, and plugin loading disabled.
The browser-directed native executor uses the same policy; this is required
because the bundled Browser skill can otherwise reach `agent.browsers` through
`node_repl` even when all Browser Use feature switches are off. Browser work is
owned by the active product surface: ordinary Cortex turns use Cortex's
Internal Browser API through the action-only, host-injected `cortex` MCP, while
Builder turns use only `cortex_builder` browser tools. The Cortex MCP groups
common operations and exposes a manifest-backed generic command for all
agent-exposed browser actions; screenshot readback becomes MCP image content.
Each request carries an opaque process-local capability bound to the conversation
and exact origin. The route validates action exposure and payload before its
trusted-browser approval bypass; server-only product actions retain dedicated
callers and credentials. No model-supplied URL, headers, or arbitrary localhost
fallback is accepted. The Cortex loopback origin
is canonicalized to `127.0.0.1` before preflight/executor use so Electron and
IPv4-only Next listeners do not diverge across machines. The realtime event
boundary rejects a structured provider-browser tool event and closes the call;
it cannot fall back to Codex's browser silently.
Typed Cortex-window turns additionally attach capability-bound core host tools
through `/api/cortex-tools`. Domain reads call the existing Knowledge Graph,
Usage, MCP/skill/plugin, CLI updater and app updater owners. Session display
mutations reuse their native/store owners; blank draft opening crosses the same
private Electron session-open host and is delivered once to the workspace.
Council and CLI mutations keep process-local, session-owned receipts, request
mandatory approval, and require owner readback. No second graph, usage, session,
tooling, updater or Council store is introduced.
For every local provider, including Codex, the child starts a new ephemeral,
read-only Codex speech thread in an
empty process-owned cwd, clears inherited MCPs, inherits only an explicit
runtime environment allowlist, and exposes one dynamic handoff tool; the tool
invokes the selected provider's durable `Engine` session. Codex, Claude,
Antigravity, Meta/Muse, and Grok may begin from a fresh draft: the first handoff
creates the provider session, rebinds settings,
approvals, and turn ownership at identification, then emits the canonical
slug/id once the transcript is resumable so the renderer adopts it without
restarting WebRTC. For Antigravity, Meta/Muse, and Grok the host dispatches the
first finalized ordinary transcript across that handoff even for small talk;
same-turn model delegation coalesces onto the host job. Local and Kimi require an
existing session.
Read-only prevents
writes but is not an OS read boundary, so the relay instruction policy—not a
false capability claim—requires built-in reads to be handed off too.
`lib/voice/response-policy.ts` owns the mandatory concise speech contract for
local voice, the realtime speech prompt, personality updates and tagged relay
results. `lib/voice/local-turn-playback.ts` owns both draft and existing-session
renderer narration, metrics and final-only TTS lifecycle. Provider deltas keep
streaming to chat; only `done.reply` enters local answer audio. The realtime
phrase-bank boundary suppresses generic acknowledgements, repeated heartbeat
activity and completion cues; only sparse new observed activity can speak after
a 20-second quiet period.

The session holder therefore tracks the durable executor id and realtime speech
thread id separately. Browser-generated start generations plus a server
reservation/lock let Stop cancel microphone/SDP arming without killing a newer
replacement. Stop has a bounded app-server RPC and closes both the WebRTC host
and any active delegated provider process; SIGTERM/SIGINT and the idle sweep use
the same synchronous child/abort cleanup. An open events reader protects a quiet
healthy call from the idle sweep; after disconnect, ordinary activity timestamps
bound abandoned-child cleanup. Typed turns, relay execution, native
Codex delegations, and context compaction share one provider/session ownership
gate. Native Codex acquires it at the measured handoff boundary and releases it
on `turn/completed`, so typed work remains available while the call is open but
idle. Missing handoff/turn correlation and uninterruptable collisions fail
closed rather than releasing ownership optimistically. Executor deltas, tool
inputs, returned summaries, and errors are bounded before entering replay/tool
context. Replay is bounded by both 1,000 events and approximately 2 MiB; a
cursor older than the retained window receives a terminal replay-gap event and
must restart the call instead of silently continuing with missing chronology.
A separate synthetic Codex speech-process lease is visible to provider CLI
updates without occupying the durable thread. It and any native-session
quarantine remain held until the app-server process tree is proven terminated:
POSIX uses a detached process-group TERM/KILL sequence (macOS reports `EPERM` instead of `ESRCH` while only an unreaped zombie remains, so `EPERM` is retried for a bounded ~2s before failing closed), while Windows requires a
successful `taskkill /T /F` plus parent close and stays fail-closed if that proof
fails. Realtime output keeps its original `<audio>` element pumping but muted
while the personality-selected Jarvis robot graph prepares, then taps the remote stream
with native Web Audio nodes and takes audible ownership before the first phrase
can leak raw. Cortex never claims that graph and remains on the original audio
path. Jarvis uses EQ/compressor/saturation, dual 96/47 Hz ring-modulated
sideband branches, short comb reflections, speech-shaped quantized fizz, a
short room tail, true bypass, output mute, bounded AudioContext-resume/state-loss
fallback to the attached element, visible runtime status, recovery handoff, and
teardown remain local renderer state.

When a packaged build starts local speech recognition, Electron prefers the
configured local TTS Python and Cortex's managed Python 3.12 environment, then
versioned Homebrew locations and ordinary absolute user-install locations. It
therefore does not depend on the restricted PATH of a GUI launch. Where several
interpreters are available, it probes only for local `numpy` plus the selected
`mlx_whisper`/`whisper` package metadata and uses one that is already
configured; a first-time install retains the stable absolute-priority choice.
Electron's repair IPC does not invoke `uv`; the macOS release installer may
bootstrap `uv` only when no native Python 3.10-3.12 base exists. MLX startup
resolves the Hugging Face snapshot with
`local_files_only=True`, so a cache miss is a structured `model_missing`
condition rather than implicit network access. When the daemon cannot start,
its structured setup issue is retained across the child process's ordinary
exit and passed through preload as a stable code, engine/model identity, and
safe recovery command. A missing Python runtime becomes the explicit
`python_missing` setup state and links to Python setup; it never exposes a raw
spawn error or offers an install that cannot run. The renderer only offers
automatic recovery for recognized missing-package/model setup failures. Its
**Install speech model** action reaches a sender-checked preload IPC endpoint;
Electron then invokes only the bundled `stt_daemon.py --install` command with
fixed arguments inside an Electron-`userData` virtual environment, waits for
completion, and restarts the daemon from that environment. Unless
`CORTEX_STT_ENGINE` explicitly pins a backend, a failed MLX repair retries with
OpenAI Whisper and persists that backend only after it reports `ready`. The
base interpreter is used only to create/refresh the environment, so PEP
668-managed Homebrew and system Python installations are not modified. Normal
daemon startup never installs packages or downloads a model.

The macOS public installer is also the in-app update engine. After replacing
the application bundle and extracting support files, `install.sh` invokes the
newly packaged `scripts/provision-realtime-stt.sh` before provider CLI updates
or app relaunch. It creates/refreshes the exact Electron-`userData`
`voice-stt/` environment from a native Python 3.10-3.12 runtime. Supported
Apple Silicon prefers MLX; Intel Macs and Apple Silicon below macOS 13.5 select
OpenAI Whisper directly. The helper retries the preferred backend up to three
times, falls back from MLX package/model/readiness failure to managed OpenAI Whisper,
then runs ordinary cache-only daemon startup and requires the selected backend
to emit `ready`. A mode-`0600` `release-provisioned` marker records the backend,
model, and Cortex tag that passed readiness; Electron uses that profile on the
next launch while live package/model checks remain authoritative. A stale
cross-architecture or unsupported Python override is rejected in favor of the
managed local TTS Python, a versioned native interpreter, or a Python 3.12 obtained
through `uv`. If neither backend can be provisioned, the installer reports a
warning and completes the text application instead of leaving Cortex
uninstalled. Release-mode `setup.command` skips the duplicate global
OpenAI-Whisper installation on every Mac because the managed provisioner owns
both STT backends.

**On-demand Pocket voice (current; Pocket is the only local TTS).** Qwen3-TTS was benchmarked on an Apple M4 and rejected (first audio 1.4-7.6 s, RTF 1.7-3.5, no streaming, versus Pocket 0.03-0.06 s, RTF 0.11-0.15, streaming); see `plans/shared-voice-and-runtime-store/README.md`. `lib/voice/tts-provider.ts` spawns `tts_pocket.py --daemon` after taking the cross-process lock `voice-tts/.daemon.lock` (`lib/voice/tts-lock.ts`: pid + start time, stale recovery under a takeover mutex, orphan-reaping of the recorded child). A second Cortex process reports the voice as owned elsewhere instead of loading another copy. `lib/voice/model-gate.ts` is the single owner of download state (in-process flight on `globalThis`, cross-process model lock, HTTP Range resume of the archive `.partial`). `lib/voice/pocket/model-install.ts` downloads the pinned `Pocket-English-model.tar.gz` release asset, verifies size, sha256 and archive members, extracts into the one canonical `voice-tts/pocket-model/` and deletes the archive; `lib/voice/pocket/runtime.ts` builds `voice-tts/.venv` with the managed uv + Python 3.12 (`lib/appstore/{uv,python}-runtime.ts`) and `pocket-tts==2.1.0` under its own lock, reusing an existing venv/`CORTEX_VOICE_TTS_PYTHON`/installed voice runtime when present. The app bundles only `tts_pocket.py`, the 17 MB cloned-voice state and the model YAML. `lib/voice/migrate-legacy-voice.ts` removes Qwen3-TTS leftovers and the duplicate Pocket weights once. `scripts/build-support-bundle.mjs` bundles that module into a Node-only updater entrypoint; both platform installers run it after resolving the product state root and before relaunch, while `instrumentation.ts` schedules the same idempotent migration on server startup as the retry path. The renderer side is `components/voice-model-gate/` plus `lib/stores/slices/voice-model-gate-slice.ts` (one `open` flag and one host-owner token, so one prompt). The Pocket text that follows describes the runtime itself.

Pocket Jarvis TTS has a separate runtime lifecycle from Whisper. Platform setup
creates `~/.cortex-ai-sessions-w3i/voice-tts/.venv` with a compatible Python 3.12
and `pocket-tts==2.1.0`, then writes that interpreter as
`CORTEX_VOICE_TTS_PYTHON`. It reuses a verified configured runtime, uses the
platform package manager when available, and can bootstrap `uv` only to obtain
an isolated compatible Python when necessary. Verification installs the
checksummed bundled Jarvis `.safetensors` clone state as an owner-only runtime
copy, downloads and verifies the checksummed Pocket English clone-capable model
and tokenizer from the fixed dedicated public `pocket-tts-model-weight-dist`
GitHub Release asset, and requires a
non-empty streamed PCM sample. The helper forces Hugging Face offline mode;
end users never sign in to Hugging Face or use Git LFS. The source audio
and reference WAV are not part of the runtime or release artifacts. The
provider checks for the pinned `pocket_tts` distribution without executing model
code; a missing or stale environment is rebuilt by the voice gate on the next
consented download instead of being reported as a permanent failure.

Pocket yields PCM while it synthesizes. Cortex preserves the framed PCM daemon
transport and writes each Pocket stream chunk immediately, so a whole final
answer need not be cut into short artificial clauses. The renderer keeps a
short complete first sentence responsive and otherwise prefers natural
sentence-sized requests (up to 480 characters). Pocket is CPU-first; there is
no MPS/CUDA device policy in Cortex's helper. Runtime daemon startup allows up
to one minute and a local synthesis request up to 45 seconds; only safe
user-facing diagnostics survive model-loading or synthesis failures.
Passive capability reads leave this daemon dormant. Active local voice owns a
process-local renewable lease; the renderer releases it on Stop, navigation,
unmount or a failed local STT startup. The daemon exits after 60 seconds with no lease or synthesis work,
then starts on the next active voice request. Abandoned leases expire after
three minutes, and a released lease cannot be revived by a delayed capability
response.
The selected Jarvis 3 clone can be delivered at a calm 0.85× tempo by an
AudioWorklet SoundTouch processor outside Electron. Electron deliberately uses
direct normal-speed PCM playback: its renderer can advertise AudioWorklet while
lacking the execution context needed to construct a node. Other
AudioWorklet-unavailable clients likewise retain unmodified playback rather
than a lower-pitched approximation.
Package-manager postinstall and CI setup skip heavyweight provisioning. A
failed Pocket install does not stop setup or the persistent Whisper input path.

## Renderer architecture

`app/page.tsx` server-renders the main shell with initial settings and wraps it
in `NativeViewOcclusionProvider`. `components/SessionsApp.tsx` is the principal
client coordinator. It owns:

- selected source/provider/session and project polling;
- local/web conversation loading and streaming;
- composer attachments, voice, skills, model/reasoning, permission mode;
- auth/setup cards for every local provider;
- browser, terminal, Git review, usage, store, and automation panels;
- local persistence of panel sizes/visibility/theme; and
- stream reconciliation, Stop, steering, goals, approvals, and turn baselines.

For a local-CLI turn, the coordinator keeps the durable/canonical transcript in
its normal chat state but publishes transient reveal, thinking, tool, and
steering rows through the conversation-keyed `lib/live-turn-tail.ts` store.
`components/chat/ActiveTurnTail.tsx` is the only subscriber for those delta
updates. Finish and cancellation attempt a single canonical commit guarded by
the renderer's terminal flag. This path is only partially qualified: the shell's
one-time tail read can leave its waiting indicator stale during first reveal,
and terminal/navigation handoff still needs mounted React tests. The external
store verifier does not yet prove zero sidebar/composer/completed-row commits;
S07 owns the remaining component profiling, frame batching and hidden behavior.

The size of `SessionsApp.tsx` is architectural debt, not a signal that all
features should be implemented there. Reusable or server-side behavior belongs
in its owning module. New UI sections should be extracted when they have an
independent state machine or API surface.

`components/ChatView.tsx` is the transcript/composer renderer. It must preserve
turn chronology: completed assistant work is collapsed behind “Worked for …”,
but the expanded content retains the actual order of assistant messages,
thinking, tools, and progress. Final answers remain visible; commentary and
tool activity remain work detail. The closed disclosure is intentionally one
compact line; usage/cost/model metadata is revealed with the work detail.
A running turn renders through `components/chat/composites/ActiveTurnRow.tsx`:
`splitActiveTurn` keeps the turn's chronological prefix of finished work behind
a `Working for …` disclosure and shows only the last message's in-flight tool
call or streaming text. The same row mounts the optional Computer Use preview,
so the main workspace and Chat HUD consume the same presentation metadata and
frame reference rather than maintaining separate transports.

`components/NativeViewOcclusion.tsx` coordinates overlays with Electron native
views. A native `WebContentsView` can otherwise paint above HTML dialogs. Every
modal or overlay that overlaps the browser must participate through
`AppOverlay`/the occlusion hooks.

Agent-generated HTML previews use a separate Electron trust boundary. An
absolute `.html`/`.htm` inline-code or Markdown-link transcript path is sent through sender-checked preload
IPC to `electron/html-preview-main.js`. The host accepts a canonical regular
non-symlink HTML file at any absolute location because the explicit preview click
does not pass the original file authority into Chromium: it reads through a
bounded descriptor, captures only same-directory referenced assets, and serves
an in-memory snapshot from `<product-id>-html-preview://<uuid>/`. The dedicated
sandboxed `BrowserWindow` has context isolation, no Node integration, no webview,
and no preload, except that a snapshot whose HTML or captured scripts reference
`miniAppCli`/`connectCli` gets `electron/html-preview-cli-preload.js`, which exposes only the
`window.miniAppCli` transport of `@cortex/miniapp-cli-sdk/browser`, the same one an installed app
has. Its main-process host (`electron/html-preview-cli.js`) accepts only that window's top frame on
its own `<product-id>-html-preview://<uuid>/` origin, runs the SDK with a read-only sandbox in a
private scratch folder deleted when the window closes, takes only `prompt` and `model` from the page,
allows one run at a time and cancels it on close. The preload also draws one closed-shadow-root "AI" pill over the page (the page cannot reach or fake it) listing the installed provider CLIs via `html-preview-cli:providers`/`:select`; the choice is shared by every preview and kept in `<userData>/html-preview-cli.json`. A window created without the bridge is recreated,
not reloaded, when its page starts using the CLI. Its dedicated non-persistent Chromium partition
shares no workspace/browser cookies, cache, permissions or service workers and
denies every Chromium permission request. CSP denies object/base/frame authority; an
out-of-folder local reference becomes a protocol 404. Navigation stays on the snapshot;
HTTP(S) links are denied in-window and handed to the system browser. Reopening
the same canonical source replaces its memory snapshot, then focuses and reloads
its existing window. `html-preview:debug` uses the same trusted-top-frame gate,
opens that exact snapshot if needed, and attaches detached Chromium DevTools to
the sandboxed preview webContents; it does not add a preload, Node integration,
workspace authority or a new file-read path. Closing it drops the snapshot. The local-file
Next route remains media-only, so model-authored HTML never shares Cortex's HTTP
origin, cookies, local storage, or `/api/*` authority.

**Install as app** is a separate, stronger boundary rather than an extension of
HTML preview. Next verifies provenance against the provider-owned transcript.
A chat surface receives only a candidate `{provider,slug,sessionId}` built from
the canonical local-session URL or the provider-owned `session_identified`
event for a fresh draft. That candidate is independent of realtime voice state;
assistant text cannot mint it, and Next still rereads the exact transcript
before accepting the source path.
A source inside the canonical provider Project or Home can install directly. A
source outside both requires an Electron-owned native confirmation; the renderer
cannot forge its private `projectCopyConfirmed` field. Acceptance writes an
immutable HTML/assets copy beneath the Project's non-symlink
`.cortex/installed-app-sources/` tree before Next writes the runtime snapshot and
index under the active Electron userData. Cancellation writes nothing.
Before returning inspection metadata, the server also runs the read-only
`project-detector.ts` boundary. It begins at the already canonical,
transcript-proven HTML entry and the engine-owned session cwd; the renderer does
not supply a root. The detector reads only bounded non-symlink marker files,
never walks above that cwd, keeps nearest app and workspace roots distinct, and
returns a path-free public summary. Missing markers mean `simple-html` and
`hosted-web`; exact Electron/Tauri markers identify an existing source runtime,
while conflicting or malformed metadata returns `ambiguous` with a hosted
fail-safe. An optional adjacent `cortex-miniapp.json` has exact fields, normalized
relative paths and a runtime-to-compiled-adapter binding; it cannot carry a
command, environment, token or arbitrary adapter. `runtime-decision.ts` is pure:
source capability evidence may create a non-mutating Cortex suggestion, whereas
an explicit user turn records its message ID and requested runtime/capabilities.
Neither decision grants native trust or starts code. Project inspection
is refreshed for a committed transcript revision even when the HTML candidate
path is unchanged, so a mounted Web app bar observes newly authored Electron/
Tauri project markers without a session reopen. Native project execution
is connected for the compiled Electron and Tauri adapters after their trust,
dependency, artifact and install gates. Tauri shares the native lifecycle but
not the Electron socket bridge. `local-runtime/project-source.ts` is the
read-only boundary in front of native execution. It canonicalizes the detected
project/session roots, walks a
sorted bounded tree, refuses symlinks/special files/escapes and hashes each path
and stable file byte with the compiled adapter ID/version. Dependency, build,
cache and credential-config paths are excluded before any future workspace copy.
`local-runtime/electron.ts` applies compiled `cortex-electron-v1@1.3.0` policy:
authored source, root `index.html`, exact `packageManager:"bun@1.3.14"`, only
`bun.lock`, exact Electron 45.x.y, `package.json#main:"electron/main.cjs"` and
required `cortex:build`/`cortex:run` entries. It rejects npm/pnpm/Yarn/legacy
Bun lockfiles and standard scripts that invoke those package managers, then
inventories lifecycle hooks and likely native
dependencies without executing them. Inspect returns only the path-free summary
and checks. `local-runtime/service.ts` re-resolves an Installed App ID to that
same source and `workspace.ts` owns exact-revision native trust plus the managed
copy. Renderer IPC carries only the app ID; Electron main rereads preflight,
shows a default-Cancel native dialog and sends the private confirmation with the
exact hash/adapter. The host rehashes again, stable-reads every manifest file,
copies through a private temp directory and atomically promotes an app/hash-owned
workspace. Trust, workspace and current-pointer receipts are owner-only. Exact
retries reuse; source changes make the prior receipt stale. No dependency or
project command executes during this trust step and no native app child exists.
`local-runtime/dependencies.ts` owns the next explicit gate. Electron main
fetches authoritative source/workspace/lock status, presents a second
default-Cancel native dialog, then adds the private exact-hash confirmation.
The host re-resolves source again and coalesces one job per app/source hash. Its
fixed child command is `bun install --frozen-lockfile --ignore-scripts` with
app-owned HOME/temp/cache, a credential-free environment allowlist, bounded
output, a ten-minute deadline and process-tree termination. Only a successful
`node_modules` result promotes the owner-only dependency receipt; failures are
retryable and keep build/dev/lifecycle/native/Builder execution disabled.
`local-runtime/tauri.ts` applies the parallel compiled
`cortex-tauri-v1@1.2.0` source policy: the same Bun/root-entry/script contract,
`build.frontendDist:"../dist"`, authored Tauri v2 config/crate, exact CLI,
Cargo/frontend locks, capability JSON plus plugin/sidecar inventory.
`tauri-dependencies.ts` then runs only frozen script-disabled Bun install and
locked Cargo fetch under pinned cargo/rustc 1.92.0 with private app/hash-owned
HOME, Cargo home/target, Bun cache and temp roots. On Windows x64,
`windows-rust.ts` shares one host-owned setup job between Builder's explicit
Install toolchain action and the confirmed native dependency step. It verifies
the pinned official rustup 1.28.2 installer SHA256 before installing minimal
Rust 1.92.0 into private product-owned homes. Download/output/deadline bounds,
exact-child-tree cancellation and installer removal apply on failure too.
No caller-supplied path, command or URL is accepted. The Mac resolver and
native artifact platform gates remain unchanged. Native host checks stay
consistent with provisioning: Windows recognizes
the private installed compiler, and a missing x64 toolchain is a warning until
the confirmed dependency step installs it. Windows source inspection accepts
Cargo's literal `=2.x.y` exact pin; the prior Mac predicate is unchanged.
On Windows, both dependency adapters use a temporary verified junction for
the frozen dependency commands, avoiding Bun's legacy path limit while keeping
the trusted source and receipts in their original managed revision directory.
The junction is removed in `finally`; the macOS execution path is unchanged.
The shared workspace receipt records the runtime/adapter pair, so Electron trust cannot authorize Tauri
or vice versa. `tauri-artifact.ts` and `installed-app-tauri-artifact.js` own the
separate compile gate: Electron main removes stale managed output, invokes only
`bun run cortex:build`, bounds and snapshots its regular `dist/index.html` tree,
then combines that snapshot with an adapter-owned icon and conditional default
window for pinned Tauri app-only/Cargo-locked compilation;
identity/architecture/hash/signature readback precedes atomic promotion. The
generic native installer and dev runner then provide exact-owner install/update/
rollback/open plus PID/log-aware Start/Restart/Stop for both runtimes.

`@cortex/miniapp-cli-sdk` is a separate standalone boundary with its own repository
(`thisiscortex/cortex-miniapp-sdk`) and release tags; Cortex pins one tag. Its process core
uses an adapter registry for Codex, Claude, Muse Code, Antigravity, Grok and
Kimi; Local LLM is outside this standalone CLI boundary. The core inherits only
reviewed CLI/auth/network environment keys, writes prompts to stdin/NDJSON or
an owner-only temporary prompt file, launches without a shell under the
adapter's fixed authority, and projects bounded normalized events. It imports no
Cortex module and discovers no Cortex endpoint. Electron may call the core from
main; Tauri may wrap `sidecar.mjs` as a fixed child. The browser entrypoint
Computer control (0.5) is a second authority inside that boundary: the host
process runs a `ComputerBroker` that owns policy (allowed apps and pids, mutation
flag, destructive key/text blocks, rate limits, one confirmation per run, audit,
kill switch) and a bounded `cua-driver` that is its direct child, so macOS
credits Accessibility/Screen Recording to the Mini App. The agent CLI receives
only a zero-authority stdio MCP relay (`computer-mcp.mjs`) that talks to the
broker over a private socket with a 256-bit token. Descriptor and hard-block
parity with Cortex's own Computer lane is enforced by
`scripts/verify-miniapp-cli-sdk.ts`.
receives only an app-owned request transport and rejects provider plus other
native fields before IPC. CLI login/state remains provider-owned, while the SDK
persists no auth, app grant or Cortex state. Codex, Claude and Muse Code request
provider-native non-persistence by default; Antigravity, Grok and Kimi default
to persistence because their CLIs expose no qualified no-session mode. With
persistent mode the provider writes its ordinary transcript, the process core
captures its ID, and later turns use its native resume contract. The Mini App may
store only that ID in its own native state. Cortex's existing provider catalog
reads the transcript directly; there is no SDK-to-Cortex session bridge.
Codex's rollout originator distinguishes externally created `codex_exec`
threads. Cortex disables its three-hour idle writer hold for those threads and
terminates the app-server after each completed turn, preserving single-writer
serialization while allowing ownership to pass back to the CLI Mini App. A
concurrent writer remains a bounded `session_busy` error.
For compatibility with an older/running Cortex that still holds an external
thread warm, the Codex adapter recognizes the existing owner-only held-thread
marker and requests an idle release before spawning resume. This local lock
handoff carries only session ID and process ID, uses no Cortex endpoint/token,
and is absent when Cortex is not running.
`electron/copy-assets.mjs` copies only the SDK manifest's publish allowlist into
the packaged standalone tree. Authoring guidance resolves that read-only host
path at runtime and requires a project-local vendored copy plus relative `file:`
dependency before native dependency preparation.
The session routes inject one ordinary-chat authoring context derived from the
current user message. `native-setup-action.ts` owns the shared action contract:
author/install intent projects to host **Install as app**, preview/run intent to
host **Run**, and native setup has distinct `install-hosted`, `prepare`,
`dependencies`, `build` and `install-native` states with matching renderer
labels. Negated “not yet / do not” clauses do not accidentally request
execution. Explicit Electron/Tauri remains exact; generic native or desktop
expansion produces runtime `auto`. That path inspects and preserves the
existing app, chooses managed Electron for HTML/JavaScript + Node/SQLite/direct
CLI by default, and disallows Hosted-only completion or unmanaged SwiftUI.
Ordinary “install on this computer / open like a normal app” language selects
the Installed App flow without escalating runtime. “Run/try/show me” selects the
Mini App bar's Run path and forbids ad-hoc preview servers or direct native
commands.
Native AI + database/query language also activates the standalone CLI and
persistent-session guidance without requiring the user to know SDK names.
More generally, AI/LLM routing is independent-SDK-first: a generic AI request
promotes the app to a managed native runtime and uses the bundled CLI SDK. A
hosted Cortex App SDK/AG-UI bridge, manual credentials, direct provider API or
another SDK requires explicit user wording. Electron guidance keeps these
bridges disjoint instead of exposing both AI transports.
`local-runtime/adapter-runtime.ts` explicitly prepares only the validated
Electron package installer after frozen dependencies. Its bundled checksum map,
exact package/readback version, bounded path, platform/architecture and binary
hash produce `electron-runtime.json`; `dev-consent.json` binds the separate
native authority disclosure to the same tuple. The host returns a private launch
plan selecting the resolved Bun 1.3.14 executable plus `run cortex:run` only to
Electron main; neither renderer nor manifest may provide argv.
`electron/installed-app-dev-runner.js` validates the plan again, spawns one
detached process group with an isolated profile and
bounded redacted output, reuses exact live runs, restarts by stop-then-start and
terminates the process tree on Stop, uninstall or controller disposal. Renderer
IPC carries only the Installed App ID and receives path-free status. The same
owner assigns an unguessable run receipt and records PID/start/exit/signal plus
live stdout/stderr (including Electron renderer console forwarding) in memory
and in the fixed owner-only `native-debug.log` under the exact managed revision.
`installed-apps:dev-diagnostics` returns only the bounded redacted tail and
receipt metadata; it cannot attach a renderer-selected PID, port, command or
filesystem path.
`local-runtime/artifact.ts` then owns exact-revision local artifact status and
the private packaging plan. Its receipt also records `identityHash`
(`artifact-identity.ts`: title, icon and icon renderer version), so a bundle
built for another name or icon is not ready; Tauri artifacts follow the same
rule. `electron/installed-app-icon.js` is the one icon drawing for launchers,
native bundles and the Builder release icon (`lib/builder/miniapps/icon.ts`).
A released mini app reaches the App Store through the ordinary manifest engine:
`lib/builder/miniapps/store/` builds an `artifact` package that pins the app's
own `.app` archives, and the same verifier backs the author's preflight and the
team's review. The preflight is a convenience, not a security boundary: the
submission endpoint is public, so the review runs it again before signing. Only Electron main receives absolute paths;
`electron/installed-app-build-output.js` deletes stale managed `dist/`, calls
only `bun run cortex:build` with the sanitized exact-revision environment,
requires regular `dist/index.html`, caps the tree at 10,000 files/1 GiB and
copies without following symlinks. `electron/installed-app-local-artifact.js`
revalidates the plan, invokes that boundary, stable-hashes every source file,
copies the official Electron bundle, generated `dist/` plus frozen dependencies,
rewrites app/helper identity, signs ad hoc, reads back bundle ID/architecture,
and atomically promotes `local-artifact/` with rollback to the previous valid
directory on failure. The renderer supplies only the Installed App ID and sees
the path-free receipt projection.
`local-runtime/artifact.ts` also validates the owner-only native-install receipt
and prepares the private install plan. `electron/installed-app-native-runtime.js`
revalidates signature, identity, architecture and whole-bundle hash after copy,
stops only processes beneath the exact app-ID owner, swaps staging/owner/backup
directories by rename, force-registers and best-effort Spotlight-indexes the `.app`, then
spawns its exact executable with the bounded capability only in the child
environment, never argv. Registration preserves the bundle's Dock icon/identity
and repairs older installed bundles on their next Open without exposing the
broker token through `open --env` or another command line. It
then returns a two-phase transaction. Electron main promotes the receipt, commits the runtime
record through the private host route, then prunes rollback state; any failure
before that final commit restores both the prior bundle and receipt. Native Open
repeats verification before launch and never starts a second copy: a running one
(found by its owner-directory main executable) is activated, or replaced when it
is an Electron app the current broker does not serve. Activating starts nothing, so only a launch repeats the whole-bundle verification. Uninstall stops and removes only that exact
owner plus receipt before the existing app-owned workspace/data cleanup.
If the completion response is lost after the atomic index write, Electron reads
the authoritative runtime record and commits the matching transaction instead
of rolling verified new bytes back underneath an already-new record.
`electron/installed-app-native-broker.js` is the installed native capability
owner. It binds one short product/app-scoped Unix socket or Windows named pipe,
mints a 256-bit in-memory token for an exact source/artifact tuple and exposes
host-only `llm.invoke`, authoritative `app.info` and `app.openCortex`.
`electron/installed-app-native-{bootstrap,bridge}.js` plus the portable storage
runtime are copied into the verified artifact, and packaged `package.json#main`
is rewritten to the fixed bootstrap. Before loading the original main it pins a
UUID-owned `userData`/`sessionData` profile and registers one top-frame IPC
allowlist. `storage.*` bypasses the broker and reads the same product portable
store directly, guarded by a stale-recovering owner-only interprocess lock;
there is no hosted-to-native copy or two-way sync to drift. The sandboxed preload
authors the typed facade without access to paths or transport credentials.
Broker calls re-read the public runtime record. During the verified
launch-to-record-commit interval local storage is already available, while
model/app actions wait for the committed record.
Controller uninstall/disposal closes the broker and unlinks only its socket;
the native app keeps local storage/app info after Cortex exits and reports
`host_unavailable` only for LLM/Cortex actions.
That controller preserves its legacy flat asset/hash algorithm unless the
verified entry requires a recursive graph. `hosted-project-graph.ts` walks only
static HTML/CSS/ESM/Worker/new-URL edges plus exact manifest includes, through
stable descriptors and a non-symlink path chain bounded by the detected project
root. Graph snapshots retain ordered POSIX-relative paths under `project/`,
rewrite captured references to `/project/<encoded path>`, and bind the entry and
every file byte/path into a versioned hash. Electron's protocol handler decodes
one path layer, rejects backslashes/non-normal paths/escapes and serves only a
regular file beneath that immutable `project/` directory. The old flat snapshot
digest remains byte-for-byte unchanged when graph mode is unnecessary.
`electron/installed-app-portable-storage.js` is the first runtime-neutral data
owner. The installed-app sender binding supplies the stable app UUID; renderers
can submit only bounded keys/JSON operations, never a path or root. The host
stores one revisioned owner-only JSON document under `portable-data/<app-id>/`,
publishes it by temp-file fsync + rename, serializes hosted/native writers with
an owner-only lock, recovers a dead writer, and rejects corrupt/symlinked state.
Callback transactions are collected inside the context-isolated preload and
committed as one batch with `expectedRevision`; a concurrent change fails
instead of overwriting. Snapshot update/relaunch does not touch this root;
uninstall removes it before deleting the installed record. Future Electron/Tauri
brokers can reuse the same app-ID owner without exposing its filesystem path.
`installed-app-main.js` also owns an in-memory per-app secondary-window registry.
The main and at most three named children use the same product-scoped origin,
partition, app UUID, preload and portable store. A child can load only an HTML
path listed with HTML MIME in the immutable v2 snapshot manifest; `main` is a
reserved focus-only name, and a repeated child name focuses/reuses the existing
BrowserWindow. Sender binding records the exact `windowName`; list/focus/close
never accept an app ID or filesystem path from the renderer. Update reloads all
live windows, while grant reset, uninstall and disposal destroy the children.
The same controller owns at most one hidden background BrowserWindow per app.
`background.start` resolves its page through the same v2-manifest HTML boundary,
reuses the exact live path or atomically replaces the old page, disables
Chromium permission requests and external/navigation escapes, and sets
`backgroundThrottling:false`. Its separate
`installed-app-background-preload.js` intentionally omits LLM, windows,
notification, permission and level-3 APIs; only portable storage, app identity
and self-stop remain. Background pages do not count as visible windows: closing
the final user-visible main/child window destroys every background page before
the optional standalone-shell quit callback runs. Update reloads a still-
captured page and stops one removed from the new snapshot.
`session-artifact.ts` separately nominates assistant-linked HTML candidates for
the composer Mini App bar. That renderer nomination is presentation only: the
bar tries them newest-first and remains absent until the existing inspect
boundary verifies one exact provider/session/path provenance and returns a
path-free project/runtime summary. This fallback keeps the entry bar stable when
a later assistant response names only a secondary project page.
Electron serves it from a product-scoped custom protocol in a per-app persistent
partition. Artifact pages therefore share neither the workspace's loopback
origin nor its preload. Their grant-shaped preload emits only named IPC calls;
main binds the sender to one app ID and rereads the hash-bound grant for every
call. Private lifecycle and inference routes require a bearer never exposed to
either renderer. Level-3 external executable assets are fetched by the host and
become a new snapshot before the CSP stops admitting remote script/style.
Desktop-overlay arbitration treats level-2 always-on-top artifact windows like
the HUD/pet, hiding them for capture and coordinate actions. Revoke/uninstall
also unregisters global resources and kills every app-owned process child.
On macOS the launcher is a locally re-signed APFS clone-on-write host bundle
with a unique bundle ID/display name/ICNS and an `installed-app-shell.json`
marker. Its visible path, `CFBundleName` and Electron helper names all use the
same macOS NFD normalization. Electron derives helper paths from the bundle
name, so mixing a composed plist name with decomposed APFS paths crashes native
startup. Creation and every reconciliation force-register the exact bundle in
LaunchServices, then best-effort imports and reads back Spotlight metadata.
Spotlight policy or indexing lag is reported but never rolls back an otherwise
verified app. On launch, main applies a per-app userData/single-instance identity and
takes a minimal startup branch: one private Next child plus the installed-app
controller only. Windows reaches the same branch through a fixed CLI ID and
AppUserModelID. Windows creates `.lnk` metadata through Electron's native shell
API, including the shared per-app AUMID and a Windows-safe filename. Source
launchers include their Electron entry; development-profile launchers also
carry a bounded development selector, ignored by packaged hosts and macOS.
The shell therefore owns a distinct Dock/taskbar process and
can cold-start without the Cortex workspace process.
That cold-start guarantee applies to packaged hosts. Windows source shortcuts
still need the owning development renderer server running.
Its controller reports a
user close only after the final bound app window closes; the shell maps that to
idempotent `app.quit()`, while programmatic destroy/reopen and the normal Cortex
controller do not. Global `window-all-closed` remains a fallback rather than
the sole lifecycle signal.
Source identity is exact-path by default. A renderer may request a cross-path
update only by naming an installed app from the same provider session; the host
revalidates both transcripts/paths and keeps the existing app ID/partition while
advancing its revision. The icon-generation route sends only the title and
bounded structural labels through the shared AG-UI provider selected in Cortex, accepts one
fixed-schema motif/color result, and rasterizes it locally. Free-form SVG and
model-returned image bytes never cross into launcher signing.
Chromium permission requests remain denied for every artifact partition.
Instead, the level-1 preload exposes only a bounded level-2 request method and
the notification IPC name; main binds both to the app sender, shows the native
grant dialog, rereads the hash-bound grant, and reports success only from
Electron's native Notification `show` event. Level 3 remains Settings-only.
The same preload inspects no project state itself. After a real `llm.invoke`
completes and its normalized turn is durable, main emits a private availability
event and the preload mounts a closed-shadow, host-owned **Open conversation in
Cortex** pill. Its open IPC carries no arguments. Main binds the sender to one
installed app and resolves that app's newest conversation reference from host
state; the authoring provider/slug/session is never used as the navigation
target. A cold shell opens `<product>://source-app/<app-id>`; the workspace
resolves the ID and newest conversation from its own installed-app state before
navigating. Shell processes do not register the product scheme, preventing the
link from routing back into the miniapp.

`lib/installed-apps/conversations.ts` owns the durable normalized transcript.
It derives one deterministic conversation identity from app ID, selected
provider and AG-UI thread, serializes concurrent standalone/workspace writes
with a host lock, and makes AG-UI `runId` retries idempotent. The transcript sits
under `<source Project>/llmInvoke/.cortex/app-conversations/`; only a bounded
reference sits in Electron userData. `withInstalledAppConversations` projects
those records into the ordinary engine project/read path while refusing turns
for `appconv:` session IDs. Provider inference remains ephemeral and
tool-disabled, so this layer never pretends the provider CLI owns the transcript.
Client page routing also excludes `appconv:` from Codex/Meta rollout workers;
the ordinary session route is the only reader for this Cortex-owned JSON.

The local CLI composer discovers `<cwd>/.archmap/map.html` through a separate
sender-checked IPC call. Detection returns only a canonical path that passes the
same extension, existence, regular-file and non-symlink checks as opening and is
contained by that canonical cwd, including Projects outside Home; the renderer
never receives general filesystem access.

Postiz provider credential capture follows Store modal ->
`/api/internal-browser` -> Electron native browser -> allowlisted provider page
evaluation -> renderer draft fields. The Electron controller owns the fixed
provider URLs, origin allowlists, label mappings, and output-key filtering in
`electron/postiz-provider-capture.js`; the renderer cannot supply executable
code. Values cross back into the Postiz form only after the user's explicit
**Grab values** action and are not persisted until Save.

Comp CRM OAuth onboarding has its own native-only boundary in
`electron/comp-crm-main.js`, with the fixed automation plan remaining in
`electron/crm-oauth-capture.js`. The
renderer supplies only `google | microsoft`, the proposed API port, a fixed mode,
and an explicit auto-create confirmation; Electron validates them, constructs
the fixed Better Auth callback path, and owns resource names, scopes/services,
official console origins, DOM state machine, and output filtering. Auto-create
uses process-owned one-shot keys for non-repeatable project creation and bounded
attempt keys for reversible controls/navigation. Google OAuth client creation
is separately limited to two attempts and remains eligible only while the exact
name/callback form is still enabled and no credential pair has appeared; each
reversible step must observe its real DOM post-condition before advancing. It pauses on organization/tenant or
ambiguous-account policy choices rather than inferring them. The Cortex-owned
Google project prefers an enabled Internal audience and falls back to enabled
External testing when Workspace eligibility is unavailable. Audience access is
a credential post-condition: Internal is accepted as organization-scoped,
while External must expose the exact normalized `ALLOWED_SIGN_IN` inside the
official Test users region before completion. The helper may add that one
address with bounded chip/Save retries, but never publishes the OAuth app or
adds another account. It rejects disabled
choices and uses only
an unambiguous signed-in email for support/contact, including committing the
live Material contact-email chip with Enter. The explicitly confirmed
auto-create flow acknowledges the Google User Data Policy and verifies the
checkbox before Create. Confirmed form submits are dispatched
synchronously before their one-shot key is retained; input-value readiness is
checked from the real form control rather than page or helper-overlay text.
The Google callback field opener is anchored by document order after the exact
`Authorized redirect URIs` heading, so the sibling-wrapped control cannot be
confused with the earlier JavaScript-origin Add URI.
Slow console navigation cannot promote the
account's currently selected Google project; project identity must come from an
exact-name list match or the Project ID captured from this flow's form before
Create. The official project list is exact-filtered, allowed to settle across
bounded scans, and fails closed when the filter is unavailable; one exact row
with one ID is reused, while ambiguous rows pause. Resume may accept a selected ID only when it matches the fixed
`cortex-comp-ai-crm` prefix and the official page renders the exact product name.
While that fixed-prefix page is still loading, the watcher waits for identity to
settle instead of navigating to project discovery. Once exact name and prefix
match, Electron latches the resolved ID before enabling APIs or entering consent
pages, so later provider URLs may safely omit their project query.
Post-submit URL queries and Resource Manager navigation tokens are not identity
signals. Client discovery targets the current Google Auth Platform
`/auth/clients` route; a single exact-name row is reused, and multiple rows are
an explicit choice boundary rather than permission to create another client.
The list receives bounded settle scans before a zero-match result is trusted,
preventing an asynchronous empty first render from falling through to Create.
Reversible Credentials/client-form navigation may repeat after consent
returns to the same route, avoiding stale one-shot route latches. A 30-minute process-local watcher can
return the completed pair after the provider exposes the one-time secret. The
IPC result opens the CRM form with an unsaved draft; no browser/controller path
writes CRM config, grants admin consent, or deletes/rotates provider resources.
Before mounting that renderer draft, the completion handler immediately zeros
the native WebContentsView bounds so it cannot intercept modal Save clicks while
the browser dock's React cleanup is still settling.
The config route permits that OAuth-only draft to persist while its model is
blank. Runtime start remains a separate gate requiring OAuth, disclosure, and a
live-tested Cortex model.

Voice TTS key setup follows About -> `/api/internal-browser` -> Electron native
browser -> fixed OpenAI/ElevenLabs provider page. `electron/voice-api-key-automation.js`
owns the provider URL/origin/path allowlists, the fixed `Cortex Voice TTS` key name,
the OpenAI default/first-project selection, and the narrow one-time key
validator. The user supplies only the provider login; after creation, the main
process emits the key to the trusted renderer,
which immediately sends it to the existing TTS configuration writer. This flow
does not expose cookies, storage, network data, arbitrary page evaluation, or
clipboard reads to the renderer.
ElevenLabs' ordinary Google/Firebase sign-in keeps the same-origin handler in
the initiating Cortex Browser tab so its initial session storage survives, then
uses the existing allowlisted federated popup policy for the provider window.
The fixed API-key flow retains its managed same-partition popup contract. In
both cases provider windows can close without closing the Cortex host.
The Postiz installer performs its Docker CLI/engine/Compose preflight in the
server route call before it stages files or spawns the asynchronous Compose
operation. Preflight failures are recorded in the Postiz operation store and
returned immediately so the existing App Store error surface can show them.

Every Postiz Docker call is generated by `lib/postiz-shell.ts`, which emits the
operation as either a bash script (`bash -lc`) or a PowerShell script
(`powershell.exe -NoProfile -NonInteractive -Command`) depending on the host.
Windows has neither bash nor `lsof`, so its port preflight uses
`Get-NetTCPConnection` and each Compose step propagates `$LASTEXITCODE`
explicitly — PowerShell does not abort on a failing native command. Both
dialects must print the same `[Cortex] …` markers, because
`lib/postiz-installer.ts` derives install progress by matching them.
`bun run verify:postiz-appstore` asserts both dialects from any host;
`bun run verify:postiz-windows` executes the Windows scripts against a stub
`docker` on PATH and skips on other platforms.

`lib/postiz-shell.ts` also generates the Docker Desktop self-install used when
the preflight above reports Docker missing, macOS only: `brew install --cask
docker --no-binaries`, landing the app unprivileged and then launching it —
Docker Desktop's own first-run flow requests elevation for its privileged
helper (a macOS authorization dialog), which stays with the user. Windows has
no auto-install path here: `DockerInstallButton` (`components/SessionsApp.tsx`)
only opens the docker.com download page there, since winget's own installer
under it would trigger a UAC-elevated child process outside this
integration's control. `lib/postiz-installer.ts` resolves the Homebrew
provider (`resolveDockerInstallProvider`, gated by
`isPostizDockerAutoInstallSupported` = macOS only) and tracks the install in
its own `dockerInstallStore` (separate from the Compose operation store
above), exposed through `GET/POST /api/appstore/postiz-docker`.

Launching an already-installed, merely stopped Docker Desktop is a distinct,
lighter action — `postizDockerLaunchScript` — that needs no install and no
elevation, so it stays supported on both platforms
(`isPostizDockerLaunchSupported`). `DockerInstallButton` renders it whenever
`checkPostizDocker()` reports the engine stopped, independent of whether
auto-install is offered.

The Store card offers the same panel to every product, manifest
`docker-compose` apps included: `dockerIssue()` classifies by message prefix,
recognising both the Postiz/OpenBot wording and the manifest engine's
preflight wording (`preflight_missing` for docker, `docker_not_running`), and
`verify:appstore-engine` pins the engine's messages to those prefixes. Once
Docker is ready, a manifest app retries the Install or Update that failed.

A stopped Docker is started without asking. `AppStoreErrorBlock` replaces the
error panel with a status line, launches Docker Desktop, waits up to two minutes
for the engine (`lib/appstore/docker-autostart.ts`) and then runs the same retry
as the manual button, once per attempt even though the card and its popup each
mount the block. A failed launch or a timeout shows the error panel with
**Start Docker** and the reason. So does the same app reporting Docker stopped
again within five minutes, which is what stops a launch-and-retry loop. Docker
that is not installed still waits for the user's own click, and
`verify:appstore-docker-autostart` pins all of this.

Docker detection does not rely on the CLI alone. When `DOCKER_HOST` is unset
and `/var/run/docker.sock` is missing (Docker Desktop keeps its socket at
`~/.docker/run/docker.sock`, and a relocated `HOME` hides the user's docker
context), `lib/appstore/docker-host.ts` reads the current context from the
process and real account homes, probes the Desktop socket paths and sets
`DOCKER_HOST` for the Cortex server so every later `docker`/`compose` child
inherits it. It runs before `requireDockerRunning` and the Postiz/OpenBot
probes, and never overrides an explicit `DOCKER_HOST`.

Two other engine behaviors keep failures truthful. A failed `cortex/adapter.mjs`
reports `summarizeCommandFailure` output (no `npm warn` noise, the END of the
output, the `install-<id>.log` path) rather than the first 400 characters. And
the per-app host-bridge socket falls back to a short `<tmp>/cx-<hash8>.sock`
when `<app root>/runtime/host.sock` would exceed the 100-byte AF_UNIX limit
(`lib/appstore/host-bridge/socket-path.ts`), is removed at uninstall, and fails
with `socket_path_too_long` if nothing fits. The managed Node runtime no longer
exports `npm_config_nodedir`; node-gyp gets the bundled headers through an
`npm_config_node_gyp` shim, so npm 11 prints no "Unknown env config" warning.

The installed card and configuration modal **Open** paths follow renderer ->
`POST /api/appstore/postiz-config { action: "start" }` ->
`lib/postiz-runtime.ts`. That runtime returns immediately when the configured
local URL responds; otherwise it validates the managed Compose/env files,
reuses the Docker preflight, deduplicates concurrent starts, runs Compose, and
waits for HTTP readiness before returning the URL to the internal browser.
Startup failures return to the initiating Store surface and never trigger
browser navigation.
When the embedded browser loads local Postiz at port 4300, the Electron
controller applies a narrow CSS override that hides only the upstream **Agent**
navigation link; it does not intercept or block Postiz routes.
For Facebook, a bounded 30-minute native watcher repeatedly injects the fixed
helper across developer-console navigation and keeps captured App ID/Secret
only in Electron process memory; it stops once both fields are captured or the
browser controller shuts down. Before entering Basic Settings, the helper
visits the Pages API permission route and verifies the fixed Postiz scope list.
For TikTok, the same watcher selects the only app or pauses for an explicit
choice, evaluates a dedicated SPA-aware credential-row helper, and owns the
one-shot app-navigation and reveal-control latches. Partial Client Key/Secret
values remain in process memory until the pair is complete.
For X, the watcher evaluates a console-specific state machine that distinguishes
account navigation, app selection, Keys and Tokens navigation, and OAuth 1.0
credential rows from the other credential families on the page. Electron owns
one-shot navigation/Show latches and retains a partially captured key or secret.
Regeneration remains outside the automation trust boundary because it
invalidates existing credentials; the user must initiate and confirm it.
For LinkedIn, the watcher distinguishes the Developer Apps list, app detail,
and Auth tab. Electron owns one-shot app/Auth navigation and secret-reveal
latches, retains a partial Client ID or Primary Client Secret, and requires an
explicit choice when the account has multiple apps. Mutating app creation,
product access, redirect configuration, and credential regeneration stays on
the user side of the trust boundary; the watcher only observes the resulting
Auth credentials.
For YouTube, the watcher evaluates a Google Cloud Console-specific state
machine across project selection, Credentials, and OAuth-client details.
Electron owns one-shot Credentials/client navigation, OAuth Web-client setup,
redirect-URI insertion, and initial-secret creation, and retains partial
credentials in process memory. The renderer supplies only the current Postiz
redirect URI; project selection/creation, consent configuration, API enablement,
and any secret regeneration remain on the user side of the trust boundary.
For Facebook, each missing positive Add/Enable or unchecked switch control is clicked at
most once, with attempted scopes retained in the Electron flow across SPA
rerenders. A visible Facebook password field is a hard
pause boundary: the injected helper performs no click or navigation until the
user completes or dismisses that prompt. Electron records the first successful
Show click in the in-memory capture flow before the next poll; later injections
are read-only even during the DOM gap before the password field mounts.
Completion travels through a one-shot Electron-to-renderer preload event. The
root workspace remains mounted while the Store drawer is closed, so it can hide
the browser and remount the Store/Postiz modal with the captured draft values.
Instagram Facebook Business capture uses the same Meta watcher and shared
`FACEBOOK_APP_ID`/`FACEBOOK_APP_SECRET`, but checks the Instagram provider's
fixed seven-scope allowlist on Meta's Permissions and Features surface. The
watcher treats Meta's `/use_cases/` redirect as an intermediate state and
one-shot clicks the exact Instagram Customize control, then preserves Meta's
use-case URL and sets `selected_tab=permissions` instead of depending on its
non-semantic sidebar click handler. Permission navigation is attempted only once, so an unexpected Meta
redirect becomes a paused guided state instead of a 1.2-second reload loop. The
standalone Instagram fields remain separate and continue to use
`INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET`.

## Route and service architecture

App Router handlers are thin-to-medium adapters over `lib/` modules. The
preferred layering is:

```text
component -> /api route -> domain module / engine -> filesystem, CLI, remote API
```

Routes own HTTP parsing and response semantics. Domain modules own reusable
behavior and provider/process details. Shared renderer/server shapes live in
`lib/types.ts`; subsystem-specific shapes live beside the subsystem.

Route handlers explicitly use the Node runtime because most features need the
filesystem, child processes, OS paths, or local network access. They are forced
dynamic to avoid caching local mutable state.

### CLI lifecycle path

The About modal's CLI Updates section follows a separate, explicit lifecycle:

```text
CliUpdatesSection -> /api/cli-updates -> lib/cli-update-manager
                  -> resolved vendor CLI / fixed official installer -> re-probe
```

Provider CLI replacement has two owners — this manager and the platform
installer — and one shared interlock on macOS. `cli-update-locks/<provider>` in
the data dir is written by `install.sh` before it touches a CLI and read by
`isCliUpdateRunningForProvider()`, so the existing `cli_update_in_progress`
gates on session start and realtime voice cover installer-driven updates too,
and an About job refuses to run against a provider the installer holds. A lock
counts only while the recorded installer process is alive (or, with no readable
pid, while the file is recent), so a crash cannot block chat. The installer
takes the lock before testing whether the CLI is running, which leaves no window
for a turn to start between that test and the swap; a CLI found running is
skipped for that run. `install.ps1` does not implement the interlock yet, so a
Windows self-update updates the managed CLIs unguarded, as it always has.

The manager owns executable provenance, vendor version checks, hard-coded
updater commands, bounded job output, and post-update resolution. The renderer
can request only a provider and `install`/`update`; it never supplies a shell
command, path, or download URL. The manager rejects an update during an active
turn, serializes all CLI replacement jobs, and never replaces an explicit
`*_BIN` override or an unrecognized externally managed path. Local-model turns
consume the Codex app-server binary, so their turn lock and Codex's update lock
are the same resource. Session routes check that lock immediately before
registering a turn, closing the turn/update race in either direction. In-app
Codex jobs are non-interactive; the older Windows layout requiring a vendor
prompt is preflight-blocked and routed to the platform installer.

### Comp AI CRM thin integration

Comp AI CRM remains an external upstream runtime rather than a new
`EngineKind` or conversation source. The packaged app carries only the overlay
manifest/patches and `scripts/crm-mcp`; installation materializes a replaceable
checkout under the Cortex data root and rejects any base/output hash or exact
diff drift.

```text
Store card -> /api/appstore/install + /api/appstore/crm-config
           -> lib/comp-crm/{installer,environment,runtime}
           -> Bun Next app + Nest API + Eve process group
           -> Cortex-provisioned native Postgres process + managed data dir

Store Open -> fixed sender-checked comp-crm:open IPC
           -> electron/comp-crm-main.js -> existing crm-config start/read
           -> validated localhost runtime -> sandboxed singleton BrowserWindow

runtime/install mutation -> lib/comp-crm/electron-lifecycle.ts
                         -> token-authenticated ephemeral loopback transaction
                         -> close product/setup windows -> complete or abort

Eve AI SDK model -> loopback bearer /api/appstore/crm/llm/v1/chat/completions
                 -> headless structured inference
                 -> ephemeral Claude | Codex | Grok process

provider turn -> turn capability -> crm stdio MCP
              -> /api/appstore/crm/mcp -> approval registry for writes
              -> authenticated Nest /internal/cortex/rpc -> existing services/Zod
```

The CRM product window contains no preload, Node integration, webview, or Cortex
renderer authority. It uses `persist:cortex-comp-crm`; federated login popups
share only that product partition and must return through the exact CRM callback
paths. A provider-allowlisted `target=_blank` continuation, including Google's
phone-confirmation handoff, is collapsed into the existing login popup instead
of being sent to the default browser or creating a third window.
Provider-console setup uses the separate
`persist:cortex-comp-crm-oauth-setup` partition. The controller owns fixed
navigation/origin policy and accepts no renderer URL. Restart may reopen a
previously open product window after a successful lifecycle transaction; Stop,
Deactivate, Purge, Install, or an aborted transaction leave it closed. Closing
the product window alone does not stop the CRM process group.
Long-running installer actions return polling status to the renderer while a
server-owned completion promise keeps the native barrier held through the real
terminal state, so a starter response cannot race Open against source/runtime
replacement.

The two private Cortex routes are loopback-only and use owner-generated bearer
tokens. LLM requests are bounded, text-only, cancellable, schema-validated, and
cannot inherit shell, browser, web-search, MCP, skill, plugin, filesystem, or
session authority. Signed model ids prevent callers from forging a different
provider/model/reasoning selection; a bounded FIFO gate limits active and queued
inference. Each MCP capability binds token/session/turn/origin, expires
after a crash window, and is revoked when the turn becomes terminal. The Nest
overlay delegates to existing domain services; it does not introduce a second
Prisma business-rule implementation.

The manager starts and health-checks native Postgres plus app/API/Eve, owns all
four detached process groups, and reaps them on Stop or Cortex exit. Replacement
waits for both listener enumeration and TCP unreachability before spawning the
next generation, including a bounded kill-and-recheck fallback for late child
processes. The pinned
Postgres binary runtime and cluster data live below the exact managed CRM root;
the data directory is retained across ordinary shutdown and Deactivate. Only
the exact human-confirmed purge path may remove that data and the managed root.
A manifest-verified overlay pins all three Eve sandbox definitions to its
bundled `just-bash` backend. This keeps the local CRM runtime independent of
Docker and of a separately provisioned microsandbox VM while retaining Eve's
session-scoped virtual workspace.
A signed receipt makes a verified checkout eligible for fast reactivation;
startup rejects source, diff, build-marker, or runtime drift. Antigravity and
Grok serialize their temporary MCP-config mutation and restore the exact prior
bytes before releasing the next turn.

### OpenBot AG-UI boundary

OpenBot's optional full app runs outside the Cortex Next process and can dial
the host coworker route through Docker's host bridge:

```text
OpenBot remote_ag_ui coworker
  -> managed-token POST /api/openbot/ag-ui
  -> lib/openbot-ag-ui bounded contract + prompt/tool projection
  -> getEngine() -> current canonical EngineKind
  -> provider process -> bounded AG-UI SSE readback
```

The route is intentionally not a local-session route. OpenBot owns and resends
the external thread; Cortex owns the provider credential, process, and sandboxed
`OPENBOT_DIR/agui` cwd, while the selected provider owns any transcript created
by that invocation.
External messages, context, tool descriptions/schemas, IDs, and tool results are
untrusted context, never host authority. The engine's own browser is disabled,
and the unattended turn keeps Default-mode sandboxing with no approval callback.
Only a tool offered by the current OpenBot run can be projected as an executable
frontend request; OpenBot remains the sole execution/audit owner for that call.

Transport cancellation aborts the ephemeral engine invocation but never enters
the durable local-session Stop registry. JSON failures occur before SSE with
stable codes; provider errors are replaced after stream start rather than
leaking CLI messages, paths, or credentials. This adapter remains OpenBot-only;
the internal local-session NDJSON protocol and `EngineKind` union are unchanged.

### Cortex Builder add-on

Cortex Builder is an App Store add-on that runs inside Cortex — there is no
separate Builder application and no cross-app bridge. Its
services live in `lib/builder/*`, its HTTP boundary in `app/api/builder/*`, and
its only UI is the overlay in `components/cortex-builder/`.

```text
BuilderApp overlay -> /api/builder/*        (install-gated, exact-field bodies)
                   -> lib/builder/*         (GitHub, git, jobs, confirmations)
                   -> cortex-release-driver.sh (separate build/publish children)
                   -> GitHub Releases API -> result + pinned install command

cortex_builder MCP -> loopback /api/builder/* with a bridge token
                   -> curated target registry -> target-owned Develop process
```

Three boundaries carry the design:

**Credentials.** The GitHub token lives in a 0600 file under
`~/.cortex-ai-sessions-w3i/builder/`. It never reaches the renderer: the status read
model reports `{connected, login}` only. Git receives it through a mode-`0700`
`GIT_ASKPASS` helper reading the child's environment, never through a command
argument or a remote URL. Job logs and API errors pass through `redact()`.

**Release assets.** The generic `cortex-release-driver.sh`, target installers,
and the DMG builder are
*Cortex's own* copies — shipped next to the standalone server by
`electron/copy-assets.mjs`, read in development from the repository root. The
build workspace is a clone of whatever repository the user selected, and it must
not get to supply the script that receives `GITHUB_TOKEN` and decides where a
release is published.

**Publishing is human-gated.** `requestPublish` runs preflight, pins the compiled
target plus repo/tag/commit against the caller's `expected*` values, and parks a single-use
confirmation that expires in five minutes. The user must then give a later,
explicit text or voice confirmation in the Builder conversation, or the user's
own click in the release studio. The click path is `isUserInterfaceRequest`: a
same-origin browser request (`Sec-Fetch-Site`), a loopback `Host` (no DNS
rebinding) and the `x-cortex-builder-ui` header, and never one carrying the MCP
token. Clicking Publish or Retry in the studio requests and confirms in one step;
a request an agent parked shows Confirm and Cancel buttons. The MCP bridge can
still POST the confirmation after the agent reads and checks the still-pending
target. The MCP's separate `open_builder` tool
may request that overlay through a short-lived in-memory status hint; it opens
UI only and cannot sync, publish, or approve anything.
If that exact target expires before the later user confirmation arrives,
`confirm_publish` atomically reruns validation, recreates only the unchanged
target/repo/tag/commit capability, and consumes it in that already-explicit
confirmation turn; the agent must not ask the user to confirm twice.
If an interrupted build left only a conflicting local tag in Builder's managed
checkout, a later validated start may retarget that local tag after proving the
distribution tag is absent. A conflicting published tag is never replaced.
A job records its `signed` and `macArch` choices, and a retry rebuilds those
(never the current checkboxes). Once Builder has synced a different commit to
the job's source repository, `retryBlock()` reports `source-moved` in the
status read model and the studio replaces Retry with a one-click new release
(preflight, then publish) from the current commit; `retryBuild` itself refuses
with `SOURCE_MOVED`.

**macOS architectures.** A release builds Apple Silicon + Intel by default. A
target whose build step declares `singleArch` variants and packages both
app-zips (`supportsSingleMacArch`) may build `arm64` or `x64` alone:
`buildReleasePlan` swaps in that step, drops the other zip from the uploaded
artifacts and from the embedded-version check, and `validateArtifacts` only
requires what was built. Macs of the left-out kind cannot install or update to
such a release (`install.sh` reports the missing Intel zip), so the studio says
so under the choice. CallBot is Apple Silicon only and ignores the request.

**Source cleaning is separately human-gated.** The Builder MCP can first create
a five-minute request that reports the configured Develop workspace, current
commit, and dirty-file count without changing files. Only a later explicit
text/voice confirmation may consume that id. The target is a validated id from
Cortex's compiled registry, never a caller path, URL, repository, branch, or
command. `lib/builder/source-clean.ts` fetches that target manifest's fixed
official repository/branch with the hosted short-lived source credential,
hard-resets its Develop checkout,
and removes untracked and ignored files. It then repeats fresh-clone preparation:
the collision-safe development app identity, a new single commit authored by
Cortex Builder with no official remote, and the pinned dependencies via
`bun install --frozen-lockfile`. The renderer route cannot confirm this
operation. Before touching files, Clean stops and waits for the development
process owned by `lib/builder/develop-run.ts`, and that owner refuses a restart
while the confirmation is being consumed.

Two checkouts stay distinct. A **Develop workspace** (`~/CortexDev/Cortex-AI`
or `~/CortexDev/CallBot`) is the user's own working copy. The compiled target
manifest fixes its upstream, development identity, dependency/build commands,
artifact contract, and disjoint loopback port range. Cortex clones it once,
applies the collision-safe development identity, resets its history so it can
become the user's own repository, and installs dependencies before reporting it
ready. The explicit MCP clean described above is the destructive exception.
The MCP development-run owner tracks one process per target and starts only the
manifest-declared command (`bun run electron:dev` for Cortex, `bun run
desktop:dev` for CallBot); caller-controlled process parameters are not part of
the contract. `syncDevelopSource` commits
what is there and force-pushes it — refusing outright on an unfinished merge or
committed conflict markers. Every git step reports git's own stderr, and a
briefly held `index.lock` (another git client polling the same checkout) is
retried instead of failing the sync; the overlay's own workspace poll uses
`--no-optional-locks`. When GitHub holds commits the source lacks, the sync
refuses (`REMOTE_HAS_OTHER_COMMITS`) until the user chooses Replace; Replace
first creates `builder-backup/<UTC date-time>` on GitHub at the commit it is
about to overwrite (through the refs API, so nothing is downloaded) and refuses
to force-push if that backup fails. Step 3 also offers **Update my source**: the
upstream three-way merge (`lib/builder/upstream.ts`) that keeps the user's
changes, committing uncommitted work locally first (`commitLocal`); conflicts
park as a pending merge with Finish/Cancel. Reset to official source stays the
destructive last resort. The **build workspace**
(`~/.cortex-ai-sessions-w3i/builder/repositories/<id>`) is a disposable clone of the
selected repository, hard-reset before every build. Builder releases are GitHub
prereleases. A CallBot release can become the App Store install source only
after the user explicitly enables that target's `useOwnBuild` switch; the
channel must remain public, owner-matching, and pinned to the target's tag
prefix. Its release machine compiles and embeds the three native audio outputs,
then emits `CallBot-arm64.zip` plus a digest-bound `callbot-release.json`;
end-user installation verifies those prebuilt outputs and never runs the build
commands. Cortex's own updater is never redirected by this state.

```text
Builder status bubble / in-app overlay -> ordinary new/existing session route -> selected local Engine
              -> compact Builder guide index -> cortex_context read-only MCP
              -> cortex_builder stdio MCP -> authenticated /api/builder bridge
              -> existing Builder repository/release/job domain
```

The overlay does not reimplement Cortex. Conversations, terminal, and the
internal browser are Cortex's own; the workspace card hands the checkout to
them. Sessions rooted in the configured Develop workspace automatically receive
the Builder MCP, its publish/push safety guidance, and the `cortex-builder`
Cortex Skill discovery entry. Elsewhere, that skill is omitted from capability
context and
`SessionSettings.cortexBuilder` remains an explicit per-conversation opt-in,
because those tools can force-push the user's source and their prompt forbids
`git push` — wrong advice in a session about another project.


### App update lifecycle

The macOS graphical installer resolves release-specific bootstrap URLs through
the configured distribution repository's `releases/latest/download/install.sh`
endpoint. Its embedded build tag is informational and is not passed as
`CORTEX_VERSION`, so a previously built DMG installs the latest release at run
time. Raw development bootstrap URLs remain unchanged.

When automatic app updates are enabled, the renderer checks `/api/update` on
### Self-debug context

Session/catalog GETs pass through `lib/api-client.ts` to the scoped
`lib/self-debug/client.ts` observer. It returns the same native Response and
never clones/consumes a body or changes request headers/redirects. Catalog and worker consumers annotate their own
body/JSON failures. The catalog and worker-page routes echo
the host-minted `x-cortex-diagnostic-id`; process-global AsyncLocalStorage in
`lib/self-debug/server.ts` connects route, catalog, rollout-identity and worker
decisions without changing resolver authority or transcript parsing.

`FixableErrorBlock` freezes a primitive-only incident when an error is shown.
Its independent diagnostic action calls the existing error-fix route with
`intent:diagnose`. The route sanitizes the packet, joins matching host records,
supplies running-app/state roots, emits the Stop handle before model selection
and starts a new local provider turn in Plan mode with approval denied. It does
not resume the failing session or perform a writable repair. A bounded
per-target lease lasts through provider cleanup; passive disconnection closes
the output while explicit Stop or the diagnostic deadline interrupts the turn.
The existing Full-permission local repair remains a separate action.

Version-2 feature incidents use the named App Install/Browser Use/session-operation,
CLI-update, Council-run, Computer Use preview, Read Aloud, and MCP-operation adapters in
`lib/self-debug/feature-adapters.ts`. The host owns their bounded process-global
records; the client supplies only the incident ID and validated app, page/epoch,
or provider/session-operation
target. `/api/error-fix/incident` clones that evidence to a new immutable ID.
It cannot substitute another app/tab or accept client-supplied stage evidence.
`FeatureErrorBlock` owns capture; `AppStoreErrorBlock` preserves log/Docker
recovery UI outside the App Store coordinator.

Read Aloud binds each output-only Codex WebRTC attempt to one host record. It
keeps only app-server/thread/SDP readiness, `appendSpeech` acceptance, bounded
renderer failure codes, fallback choice and cleanup; answer text, SDP and audio
are excluded. Its inline error surface exposes Diagnose, Self-fix and Retry.
MCP manager errors use a provider-scoped operation target; Self-fix refreshes
provider readback and never replays a mutation whose outcome is unknown.

App Install observes the existing engine operation and MCP lifecycle job plus
the central install route's script/native responses. Its observer never owns
installation, signature verification, approval, activation, rollback or data.
An API 1.19 app MCP may additionally report one of two content-free fatal codes
through its app-scoped host bridge. That event updates the same app-bound local
diagnostic record and the independently filtered App Store Sentry queue. A turn
failure can therefore offer diagnosis without retaining stderr, tool arguments
or conversation content; reporting consent/offline state never gates diagnosis.
Browser Use wraps the existing route action after validating caller capability
and exposure. Metadata reads reuse that authority and omit screenshots. The renderer error
state keeps the exact response incident in `useBrowserErrorState`; a concurrent
request cannot attach another tab's evidence. Failure
summaries are scoped to the original tab, current ref epoch and action interval;
changed/unknown epochs suppress logs. Existing embedded-page diagnostics remain
the source, projected to metadata only. MCP failures include that projection.
Read-summary actions bypass observation to prevent recursive capture. Optional
metadata reads have a 1.5-second budget; unavailable evidence remains unknown.
No standalone debug daemon, persistence or core-code overlay is added.

Each visual Computer Use result creates a bounded metadata-only record covering
provider source, native/flattened result shape, phase/code, image presence,
MIME/byte count and cache outcome. The presentation carries only its incident
and operation IDs. Preview failure can therefore open the existing Plan-only
diagnosis without screenshot bytes, AX/text content, window title or another
capture. Normal expiry is not an incident. Invalid image/cache exceptions report
to Sentry independently through the filtered Next boundary.

`session_open` travels through the existing capability-bound Cortex MCP and
`/api/conversation-mcp`, validates the provider-owned local identity, then calls
the bearer-authenticated loopback owner in `electron/session-open-main.js`.
Electron reuses task-notification workspace activation or the regular chat
popup controller; no native token reaches a provider or renderer. Development
pre-seeds one loopback address/token before Next starts, while packaged Electron
starts the host before its standalone Next child. Unexpected session-operation
failures enqueue the filtered Sentry projection and finish the in-memory local
incident independently; expected denial/busy/login outcomes remain local
operational evidence.

Blank draft requests are workspace-only, contain no provider transcript
identity, and atomically cross an Electron pending slot consumed by the trusted
main renderer; they never send a first message. Existing durable identities
remain the only regular chat-popup targets.

For a visible local-session load error,
`components/session-workspace/recoverSessionOpen.ts` owns the first bounded
repair recipe: force-refresh the derived provider catalog, read the exact
session again, then let the existing workspace/popup owner reopen it. The shared
error block presents that explicit user choice and reports completion only after
the fresh read succeeds. Other feature diagnosis remains read-only unless it
provides its own bounded recovery callback.

mount and every 60 seconds while it remains open. The server caches the latest
public release tag for the same 60-second window, while update progress uses a
separate 1.5-second poll until the detached installer finishes or the app
relaunches.
On macOS, only a GitHub redirect matching the build channel's exact
`/<owner>/<repo>/releases/tag/<tag>` path is accepted as a latest release.
Repositories containing prereleases only redirect `/releases/latest` back to
`/releases`; Cortex treats that as no stable update, and malformed tags fail
closed instead of producing an update offer.

The `w3i-main` distribution channel uses `w3i-vX.Y.Z` source tags and publishes
the macOS/Windows assets to the private repository in the W3I profile. Both CI and the local release drivers write that
repository into the packaged `version.json.publishRepo`; the updater therefore
accepts only W3I release redirects and cannot cross onto the generic Cortex
channel. The tag normalizer accepts an alphanumeric channel prefix so `w3i-v`
still displays and compares as a dotted version. The checked-in source manifest
retains the shared Cortex baseline; release jobs set `APP_PRODUCT_ID=w3i`, and
`electron-builder.config.cjs` projects the W3I profile into the app bundle.
Release preparation verifies the profile without rewriting `package.json`.
Release builds package `W3I-arm64.zip` or `W3I-win-x64.zip`. Electron reads the
immutable baked profile, then sets its `userData` and `sessionData` explicitly
before requesting Electron's
single-instance lock (the lock is keyed by `DIR_USER_DATA`), and
`electron/main.js` derives
`~/.cortex-ai-sessions-w3i`; the installers target `W3I.app` or
`Programs\W3I`. Cortex and W3I therefore have separate application bundles,
single-instance locks, settings/session roots, browser and extension state,
Crucix state, updater logs, and dynamically allocated loopback listeners.
Packaged startup never uses the stripped source manifest or executable name as
identity authority; `resources/product-profile.json` is baked before signing.

Windows resolves the public channel's paginated GitHub Releases API instead of
the overall latest-release redirect. It selects the first stable, non-draft
release with the active product's Windows archive (`W3I-win-x64.zip` for W3I),
plus `support.tar.gz` and `install.ps1`. The active profile owns the archive
prefix and the default distribution repository; W3I never searches Cortex assets.
Newer macOS-only or incomplete releases
therefore do not hide the last usable Windows build. The same selection applies
to the PowerShell bootstrap and its executable installer launcher. API/network
failures produce no update offer and block update start rather than guessing a
tag. The updater downloads the selected release's immutable `install.ps1`, pins
`CORTEX_VERSION` to that tag, and clears inherited GitHub tokens in the independent
Windows wrapper so a public update cannot switch to the private source repo.
Explicit installer version pins and local-artifact mode remain authoritative;
an explicit pin never silently falls back to another release.

The Windows launcher uses an attached, noninteractive PowerShell bootstrap and
`Start-Process -WindowStyle Hidden` to create the independent worker. Node's
Windows `detached:true` flag can make Windows PowerShell exit successfully
without executing its script. The bootstrap waits for the worker; the worker
survives its Node parent exiting and records completion after its isolated
installer child exits. Temporary wrapper/installer scripts are removed at the
end. `lib/windows-update-launcher.ts` verifies the immutable installer's GitHub
asset SHA-256 and size before execution. The worker captures installer stdout
and stderr into temporary files, forwards them to the persisted log, and emits
a heartbeat every 20 seconds during quiet live steps. Its child uses
process-scoped `RemoteSigned`; no saved execution policy changes. Spawn errors
and exits without completion persist a terminal failure
immediately. Each attempt has a unique log marker, so an old process cannot
finish a later retry or overwrite the installer's own result.
The launch observer runs only on Windows: the POSIX bootstrap deliberately
exits after its background handoff and keeps its previous semantics.

Successful standalone Windows installs atomically record their installed tag and
UTC completion time in `app-install-result.json` below the app's data root.
Windows update-status reads use a matching, newer completion record to supersede
an older failed/stale updater log without rewriting its diagnostics. A legacy
log predating the current binary's build is historical (`idle`), not a claimed
successful operation. Fresh operations and failures after that record remain
authoritative. macOS continues using its existing log completion rules.

The in-app macOS update path is:

```text
About -> /api/update -> lib/app-updater.ts -> latest-release install.sh asset
      -> download/extract app + support while old renderer remains open
      -> quit -> short app/support swap -> relaunch new renderer
      -> detached Pocket model + setup.command streaming verification
      -> update-log completion reconciliation
```

The detached installer survives the old app bundle being replaced. In-app mode
sets a relaunch requirement before quitting, retries launch immediately after
the bundle and prepared support files are installed, and repeats that attempt
from an exit trap if a later setup step fails. The new app reads the still-
running operation from `update.log` and resumes its progress overlay while the
detached setup pass owns local runtime provisioning. Installer phases include
timestamps for diagnosing slow machines or networks.
A failed bundle swap restores and relaunches the previous app, so the failure
must stay visible there: `update.log` status reports the installer's last `✗`
reason, the automatic-update popup shows it on macOS and Windows, and a macOS
`Operation not permitted` refusal names the App Management setting. The macOS
installer also keeps the newest five `install-failed-*.log` copies.
If progress stalls, both the automatic-update popup and the About update panel
render the persisted log path as a link that reveals `update.log` in the native
file manager through the context-isolated `showItemInFolder` preload bridge.
The separate native About window stays sandboxed and loads `about-preload.js`,
which exposes only that reveal operation. It remains usable without the main
workspace window; updater failures also offer the **See logs** button.
The updater downloads `install.sh` from the public distribution repository's
`releases/latest/download/install.sh?download=1` path, so GitHub resolves the
asset as a download and the installer, application archive, and support bundle
come from one published release. The raw `main/install.sh`
copy remains a legacy compatibility bootstrap and is independently kept in
sync, but clean-install documentation and installed apps no longer depend on
that mutable branch copy.
The renderer treats log-derived progress as authoritative but animates one
percentage point per second between milestones, capped at ten points of lead
and 97% overall. Jarvis emits separate checking and installing markers so an
already provisioned runtime is not mislabeled as a reinstall.

The detached installer downloads the fixed Pocket release asset into the
managed voice directory, then passes the newly installed app's small model
configuration to the support-bundle setup script. Its setup pass preserves the
known Whisper Python selection, CLI overrides, and voice credentials/settings.

Provider CLIs are not replaced as a side effect of an app self-update. Their
explicit About jobs retain active-turn locking and provenance checks; only a
manual full installer rerun performs the legacy managed-CLI refresh. Setup
rewrites the fixed launch env file while preserving the known Whisper Python
selection, CLI overrides, and voice credentials/settings. The rerunnable
Windows `install.ps1 -> setup.ps1` path applies the same Pocket model, bundled
Jarvis clone, and configuration policy.

## Local agent turn flow

New and existing local sessions intentionally converge on the same pipeline.

1. The composer builds a JSON or multipart request with message, provider,
   model, reasoning, hidden runtime memory, system guidance, attachments, and
   per-session tool toggles.
2. `app/api/session/new/route.ts` or
   `app/api/session/[slug]/[sessionId]/route.ts` validates and normalizes it.
3. The route resolves the live model catalog, registers an approval scope and
   active-turn controller, and emits a `turn` NDJSON event.
4. `lib/goal-loop.ts` handles `/goal` commands and possible continuation turns.
5. `lib/controlled-turn-runner.ts` runs the provider and coordinates Stop or
   steering transitions with `lib/turn-control-registry.ts`.
6. The selected `Engine` spawns or speaks to its provider, reporting text
   deltas and structured message/thinking/tool events.
7. After provider execution is accepted, the route starts supplementary Git
   capture. Its request-level `finally` finalizes an immutable done/stopped/error
   record before lease and live-broker cleanup; stream disconnect is not a turn end.
8. The route sends NDJSON to the renderer. Approval and auth failures are
   in-band once streaming starts; finalized Git turns add `change_summary`.
9. On completion, the renderer refreshes the persisted transcript, reconciles
   optimistic/live rows, retains an exactly matched live change card, and triggers
   incremental Knowledge Graph capture. Durable Git history is read from Cortex
   state rather than reconstructed from the current working tree.

The HTTP request stream remains open across interrupt-and-resume steering and
`/goal` continuation. Do not implement either as concurrent ordinary POSTs.

### Prompt and context layers

Turn construction keeps four concerns separate:

| Layer | Origin | Visibility/trust |
|---|---|---|
| Visible prompt | Composer message plus human-readable attachment paths | User-visible and persisted by the provider |
| Runtime memory | Selected browser elements/actions and other per-turn state | Hidden from transcript display; untrusted page/runtime data wrapped by `lib/browser-memory.ts`. App-server providers (Codex/Local/Meta) deliver it as a separate pre-turn user item so the provider's own app shows a clean user row; other providers receive it inline |
| System guidance | Stable Cortex capability/behavior instructions | Sent through the provider's native system/developer channel where supported |
| Tool configuration | Computer/Obsidian/OpenMontage/AI Trader/MCP and provider-plugin selection | Process/config injection, not prompt prose when a native tool channel exists |

Stable capability guidance uses progressive disclosure. The speech process
gets a capability summary without routing mechanics. The durable executor gets
only the active surface's safety core and name/description index. Detailed
`cortex-skills/<name>/SKILL.md` bodies are fetched on demand through the
allowlisted, read-only `cortex_context` MCP. Live browser, repository, account,
confirmation, and job state stays in the owning tool output or wrapped runtime
memory; it is never copied into the stable guide layer.

The callable tool inventory, not the repository, is the runtime source of truth
for an agent's own abilities. The `cortex` MCP's `capability_snapshot` reports
the exact current worker tool names and their capability groups without command,
environment, bearer, lease, or credential data. Its launcher is also a stable
stdio supervisor around a replaceable worker. A worker crash does not remove the
tool server from the provider: in-flight calls fail without replay, the worker
is restarted with bounded backoff, the cached MCP initialization handshake is
replayed, and later calls continue on the replacement generation. Exhausting
the restart budget closes the transport so the owning provider lifecycle can
fail visibly instead of silently running with a partial tool catalog.

Both `cortex` and `cortex_context` use the shared protocol-aware worker
supervisor. Codex-family held entries additionally track MCP transport health.
Any raw `mcpToolCall` failure whose cause is a closed transport poisons the
entry, whether the server is first-party core, a Cortex product/App MCP or a
provider-configured user MCP: it cannot be held or borrowed again and its whole
process tree is terminated, releasing its session lease. Claude performs the
equivalent check by correlating streamed `mcp__*` tool IDs with failed
`tool_result` blocks and refuses to hold that CLI process. The next turn creates
a fresh provider process and MCP catalog. Antigravity, Grok and Kimi already
create and close their provider process per turn. MCP startup status is cached
across the Codex client-initialize/turn-handler boundary; `cortex` and
`cortex_context` remain the two required readiness dependencies before model
work starts there.

Installed App Store apps contribute guides the same way they contribute tools:
a manifest declaring `surfaces.skills` is read by `lib/cortex-skills/registry.ts`
and its guides become readable by name, so an app's workflow is discoverable
without a per-product list in core. Three properties bound what that can cost.
A bundled guide always wins a name collision, so an app cannot shadow Cortex's
own instructions. An app whose manifest fails validation contributes nothing
rather than breaking the index every turn is built on. And every installed app
shares ONE line in the always-injected index and one in the spoken brief, both
byte-bounded — the guides are named, not described, and their bodies are read
on demand like any other. That last constraint is not cosmetic: the spoken
brief already runs at roughly 2637 of its 2816 bytes on Cortex's own guides,
so a line per app would spend a budget that does not exist. That ceiling moves
only when a genuinely new capability is added — it was raised for computer use,
and again for the shared wallet workflow below — never to fit a wordier
description of a capability that already has a line.

What is bundled and what an app ships follows from the same budget. Wallet-backed
products share one extension partition, so they share one wallet and one approval
workflow: the unlock gate, chain identity, submitting an app-prepared transaction
and reading its receipt live once in bundled `cortex-skills/wallet-backed-apps/`,
and each product's own guide carries only what is specific to it. W3I Auction's
`auction-metamask` is that shape — its tools, actor rules and fee semantics, with
the wallet half deferred. A second wallet-backed product adds a guide, not a
second copy of the rules it would eventually contradict.
The composer discovery route separately includes those app-contributed guide
names as `source: "app"`. That is presentation only: a click still sends the
ordinary leading slash turn, the turn boundary performs the existing bounded
inline/read-capability behavior, and no file is installed into a provider-owned
skill root.
The bundled Chrome DevTools MCP add-on has two explicit session targets. The
default `isolated` target contributes the upstream `chrome_devtools` server.
The `cortex` target suppresses that server and instead enables approval-gated
DevTools actions on the first-party `cortex` MCP for the visible signed-in
`WebContentsView`. It never exposes a raw Electron CDP endpoint. Lighthouse
remains isolated-Chrome-only; sensitive Cortex Browser evaluation, upload,
emulation, dialogs, traces, and heap capture use mandatory one-shot approval.
The `chrome_devtools` name remains reserved against manifest collisions.
On the Cortex surface, live browser actions use the separate `cortex` MCP. An
opaque realtime call handle is passed only to the active durable executor (or
native realtime process), which conditionally exposes audio-state actions. The
renderer applies ordered host events; the schema omits microphone unmute so a
model cannot cross the user's manual privacy boundary.
The Cortex surface's `cortex-app-development` entry is intentionally only a
router: after the user disambiguates customization into an App Store product,
the executor loads that guide. Product discovery uses the compact contract in
the guide; actual Cortex host implementation starts at `lib/appstore.ts` when
that source workspace is present. This preserves a single catalog/lifecycle
source of truth without asking a discovery-only user to locate the host repo,
and prevents generic framework or deployment claims from entering the eager
speech or executor context.

Never move page text or other untrusted runtime content into `systemPrompt`.
Never display the runtime-memory wrapper as if the user typed it. Steering text
is delivered exactly once and must not receive a second memory wrapper during an
interrupt/resume transition.

### Local Business and Direct-number Call Concierge safety foundation

`lib/local-concierge/` is a disabled-by-default domain boundary for a future
local-business or direct-number call product. It is intentionally separate from
the generic approval registry: ordinary provider approval, including **Approve
all** or **Full**, cannot become durable permission to call a business, direct
number, or commit a reservation. The domain owns versioned campaign templates,
a durable public `targetKind`, a total state machine, call/commit authority
records, user-intent evidence, redacted public snapshots, and append-only
campaign events. Its store writes under the narrow `STATE_DIR/local-concierge/`
root with atomic snapshots, bounded JSONL events, and recovery that turns an
ambiguous in-flight attempt into `recovery_required` rather than retrying or
redialing. Each newly constructed Next runtime invokes that recovery before
routes can expose a campaign.

The public projection is defensive: it omits the durable owner session
identifier and phone fingerprint as well as full telephone values. Those
ownership/deduplication details remain in the host-owned record only; a caller
cannot obtain them by serializing an in-memory candidate as a public snapshot.
The retained internal compatibility direct-target route holds its raw
international number and purpose only until submission; the route then keeps
them only in coordinator process memory. It is not mounted as a user-facing
form. Durable/public state may identify the source as `direct_number` and show a
masked target, but never writes or exposes the raw number or purpose through
normal campaign reads, events, provider data, or MCP. The narrow owner-bound
`direct-review` renderer read is likewise an internal compatibility exception,
not a visible panel: on an explicit live-owner request it returns the exact
number and bounded review purpose (with a typed command's embedded number
redacted) with `no-store`, solely while that direct target still exists in
process memory. A process restart, terminal transition, or recovery removes that
exception, marks the direct target for recovery, and revokes any reviewable
proposal instead of preserving a dialable target.

For a feature-flagged ordinary durable typed turn, the session route may mint a
process-memory `local_concierge` MCP capability bound to the engine, session,
turn, loopback origin, and digest of the actual user message. New-session
drafts use `draft:<turnId>` only until the engine reports its canonical session;
the grant is then rebound or revoked. The fixed stdio sidecar receives only a
loopback origin and opaque token—not a Places key, phone number, campaign
allowlist, path, native-control secret, or speech/audio capability. The
supported provider APIs carry that sidecar pair in provider-private MCP launch
metadata: Claude/Codex native command arguments, temporary Antigravity/Grok
configuration, or Kimi ACP session setup. Cortex never places the bearer in
prompt text, tool schemas/inputs/results, session events/transcripts, or its
own logs, and redacts it defensively from the session stream. Antigravity/Grok
temporary configuration is owner-only while active and restores its original
bytes/mode (or is removed if newly created); provider and provider-adjacent
children have all Concierge, Places, phone-salt, and Electron-host ambient
variables scrubbed. Claude/Codex launch metadata remains observable to same-UID
OS diagnostic tooling, and to the provider process itself, for the bounded live
turn lifetime; the capability is revoked at the turn boundary. Builder and all
live/realtime voice execution paths deliberately omit it.

The host derives a private automatic intent only when the actual user message
matches one deterministic, reviewed English, Vietnamese, French, German, or
Spanish grammar: exactly one E.164 target, a profile-positive direct-call verb,
and a bounded purpose marker. It rejects negation, decline, broad or repeated
targets, mixed/ambiguous wording, and unsupported grammars. An unmatched message
creates no target or proposal; it never falls through to a renderer review
workflow. The public capability and MCP child contain neither target nor
purpose.

The shared typed-turn exception exposes only
`call_direct_number_from_user_message` with no arguments. Consuming a supported
private intent once can create, one-message-authorize, and start only the target
pinned by the host from that same turn. It returns
`{ start: { state: "scheduled" } }`; unsupported text returns an intent-unavailable
error and never creates a pending proposal. The provider cannot select a lane,
submit or replace a number/purpose, mint authority, or act on a legacy
compatibility proposal.

The Google Places adapter is server-only and accepts an API key from a host
secret owner. It has bounded requests, explicit response field masks, a
provider-neutral normalized candidate shape, required attribution, and a salted
phone hash. It has no client-side credential path and discovery never proves
availability. Enabling an MCP or discovery flag is not authority to call.

`electron/local-concierge-protocol.js` and
`electron/local-concierge-main.js` are a pure protocol plus an adapter-only
controller. `electron/local-concierge-host.js` wraps that controller in a fixed,
token-authenticated `127.0.0.1` HTTP surface. The ordinary packaged host starts
only when both `CORTEX_LOCAL_CONCIERGE_ENABLED=1` and
`CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL=1` are set, and its default adapter still
reports unsupported. The reviewed macOS exception additionally requires the
root, legacy-named renderer-bridge (`CORTEX_LOCAL_CONCIERGE_UI`), direct-call,
assisted-dial, and
`CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF=1` gates; development also
requires `CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF=1` and a pre-seeded
Electron/Next loopback credential set. Normal `electron:dev` leaves those gates
off. Its exact local-only `macos-phone-blackhole-v1` launch preset first runs the
wrapper-equivalent read-only inventory/guard preflight, then injects the frozen
development gates and mints that per-launch URL/token/capability key before Next
starts. The values are passed solely to the local Next child, never to a preload,
renderer, provider, transcript, or local env file.

Windows uses a separate `CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF`
gate and `electron/local-concierge-windows.js` adapter for the one-way Phone
Link `tel:` handoff. An additional, independently false-by-default
`CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL` +
`CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION` path uses the fixed
`System.Windows.Automation` runner to enter keypad digits, observe the reviewed
call-state controls, and hang up. Its development Realtime route is separately
gated by `CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO` and the explicit
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` profile. Before automation, the
VoiceMeeter engine is started, its Remote API parameter state is synchronized
with a bounded pair of clean dirty-state polls, and its VAIO/AUX-to-B1/B2
assignments are read back; the fixed communications-device lease restores prior defaults on every
terminal path. The MMDevice proof and UIA selectors are bounded and never
expose IDs or trees to the renderer. Electron passes the selected development
audio profile explicitly, and a readiness poll can restore a stale route only
after Phone Link has proved the call idle; active or unknown call state never
triggers route mutation. The Windows observer has one fixed native End cleanup
fallback after its bounded timeout; it reports `ended` only after verified idle
and route restoration, otherwise preserving an unknown/recovery-required state.
When the explicit profile is absent, or the
VoiceMeeter engine/bus/default-route probe fails, readiness preserves a
bounded Windows audio blocker (including the exact
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` remediation) instead of
relabeling the failure as generic microphone/output permissions. This remains
an unproven development
path: endpoint/bus/default-device evidence does not claim a connected call or
bidirectional physical audio, and the checked-in Windows driver directory is
still only a contract scaffold. Its automated readiness reports the
Accessibility row as `not_applicable`; the shared protocol, host, and web
bridge validators treat only that explicitly reviewed row as satisfied without
`pass`, so every audio, connectivity, automation, and call-state row still
must pass. The fixed UIA dial sequence selects the reviewed Calls tab and waits
for the dialer controls before focusing the Phone Link window. It uses bounded
pointer-hold input for the `Button0` plus alternate followed by virtual-key
digits because this Phone Link build exposes keypad `InvokePattern` controls
that do not actually mutate the dialer. It cleans the accumulator at the dial
boundary, preserves `+` in readback, waits for each bounded backspace to reduce
the observed value, and verifies the exact E.164 echo before keyboard-
activating Call. Readiness exposes
the bounded accumulator-empty state but does not bypass that dial-boundary
cleanup. The live monitor is constrained to top-level windows owned by the
fixed `PhoneExperienceHost` process, so a Phone Link call overlay is not missed
when it is separate from the main window. It accepts `connected` only when a
visible reviewed End control and a visible elapsed-time value are present in
the same Phone Link window; an End control by itself remains `ringing`. Its
append-only diagnostics record only bounded command result state/code,
current-call state, the accumulator-empty proof, connection-proof kind, and
duration; they never record accumulator text, UI labels, or the target number.
Window activation uses bounded restore/foreground retries that temporarily
attach both the current foreground and target Phone Link input queues, apply
bounded `SetActiveWindow`/`SetForegroundWindow` activation with a targeted
`SwitchToThisWindow` fallback, and verify the exact Phone Link handle is
foreground. Each fixed control is re-resolved and must confirm keyboard focus
before a virtual key is sent. When Phone Link keeps the dialer and live-call
controls in separate top-level windows, hangup prioritizes the live-call window
before selecting the main dialer. Window-activation and control-focus failures
remain separate bounded codes. Its PowerShell child uses PowerShell's
hidden-window startup mode instead of Windows' `CREATE_NO_WINDOW` flag; the
latter prevents a child process from activating the Phone Link UWP window even
when the UIA handle is valid.

### Windows incoming Call Assistant runtime

Windows desktop also owns a normal, integrated incoming-call path that is
independent of the outbound campaign feature flags. The persisted setting is
the only standing authority and defaults off. When it is on,
`electron/local-concierge-windows-inbound-watcher.js` continuously observes only
the fixed Windows notification-host set (`ShellExperienceHost`, `ShellHost`,
`explorer`, and `PhoneExperienceHost`) for the reviewed English Phone Link toast (`Calls`,
`Incoming Call`, `via Phone Link`, and the whitespace-normalized `Accept on
PC`/`Message`/`Decline` action set in one ancestor). Notification candidates
come from native top-level HWND enumeration plus `AutomationElement.FromHandle`.
Within each trusted window, a node- and depth-bounded raw-view walk requires all
three exact action elements to expose `InvokePattern`; it does not assume that
toast actions appear as control-view `Button` elements. The same child checks
only the fixed Phone Link process
for post-answer End/duration state. Because this Phone Link build can render
the toast as a transient XAML surface that is absent from the UIA tree, the
same read-only child also polls the Windows `UserNotificationListener` stream
for the `Microsoft.YourPhone` package and a recent exact `Incoming Call` text
element. UIA and notification observations are merged into one incoming edge,
never counted as separate calls. It carries no
mutation command, caller text, selector, or phone number across its boundary.

An incoming edge reserves the same process-wide call interlock used by outbound
automation. A temporarily busy interlock is retried on the watcher's bounded
incoming heartbeats while the same physical ring remains visible. Once the
interlock accepts that ring, Electron keeps it claimed until an idle observation
outside an in-flight answer, so failed media setup or the toast-removal transition
cannot create a duplicate answer attempt. Electron then
prepares the fixed VoiceMeeter Banana route and opens
the sandboxed hidden `/local-concierge/inbound/windows/media` renderer with both
media directions muted. Only after that renderer reports the exact media-ready
edge does the separate mutation runner use the Windows Calls contract to obtain
the default `Bluetooth` `PhoneLine`. It requires a non-empty transport-device ID,
a successful `GetAllActivePhoneCalls` result, `PhoneCallManager.IsCallIncoming`,
and exactly one call whose status is `Incoming`, then invokes that exact
`PhoneCall.AcceptIncomingAsync` operation once and requires `Succeeded`. The call
and transport identifiers remain inside the fixed child and are neither emitted
nor logged. The runner never opens Notification Center, guesses an in-app Phone
Link control, reads persisted Phone Link metadata, or constructs a call URI; a
missing, failed, or ambiguous Calls result fails closed. The persistent PowerShell child's fixed compressed program
is passed outside the Windows command line in one child-only environment value;
its bootstrap clears that value before evaluating the reviewed source.
The call is not considered connected until the same `PhoneCall` reports
`Talking` while `PhoneCallManager.IsCallActive` is true. The watcher separately
enumerates current calls from the default Bluetooth `PhoneLine`, treating
`Talking`, `Held`, and `Dialing` as busy and exactly one `Incoming` call as an
incoming edge. Because default-line enumeration can temporarily lose a live
Bluetooth call, the mutation child retains the exact answered `PhoneCall`
object. A watcher-idle edge only triggers a read of that retained object and
cannot tear down media; Cortex classifies caller-end only when the object is
`Ended` or `Lost` and `PhoneCallManager.IsCallActive` is false. Missing or
ambiguous retained-object evidence preserves the agent until a later exact
result, explicit completion, or the maximum-duration guard. Explicit completion
and the maximum-duration guard invoke `PhoneCall.EndAsync()` on that same retained
object, require a `Succeeded` result, and then wait for `Ended`/`Lost` plus
manager-inactive proof. The generic Phone Link UI End control remains available
only to non-retained outbound automation and cannot produce inbound idle proof.
Model output is released for the fixed AI disclosure; caller
capture remains muted until disclosure completion and non-zero output energy
have both been reported. The Windows WebRTC client samples output stats from
call-sink release, before and independently of capture diagnostics, so output
proof can release the input gate instead of waiting on it. Assistant opening
completion uses the normalized transcript edge and the documented raw Realtime
`response.done` assistant-message event as a fallback. The server-side speech shell is ephemeral and exposes
only `cortex_inbound_call.complete_call`. A failed or ambiguous answer remains
interlocked unless the cleanup mutation itself returns verified native idle;
that proof releases the operation before the runtime advertises ready again.

The authenticated Electron host contains the fixed state/enable/disable,
pending-media, media-state, completion, and end operations. These contracts do
not expose raw UIA selectors, device IDs, prompts, audio, or caller content. Main
owns tray and close-to-tray behavior while the assistant is enabled, plus
suspend/lock recovery and idempotent quit cleanup. Outbound campaign automation
keeps its existing environment gates and cannot overlap an inbound reservation.
Enablement starts/synchronizes VoiceMeeter and performs a read-only endpoint
preflight plus a read-only default-Bluetooth-line/active-call enumeration before
the watcher can report ready; failures remain visible and are retried with
bounded backoff without changing the saved toggle.

The normal sidebar control selects the Windows state/enable/disable contract on
a Windows renderer and the existing macOS arm/disarm contract on macOS. Both
Windows renderer controls mutate the same Electron-owned persisted toggle and
repeat the same first-enable disclosure. Windows report history stays in Next:
the list and detail routes authenticate the exact renderer through the narrower
Windows boundary, reject all query selectors, and read only regular generated
Markdown below `STATE_DIR/inbound-calls/windows/`. The list returns bounded
descriptors without content; the detail route validates one exact filename and
returns at most 256 KiB to the existing safe text-node Markdown viewer. This UI
adds no native command, caller selector, transcript storage, or new call-session
authority.

The Call Assistant App Store lifecycle is platform-specific. macOS re-verifies
the BlackHole/SwitchAudioSource prerequisites, builds the guard from the signed
standalone asset root, records only the resulting local guard path, and marks
the product installed. Windows probes the reviewed VoiceMeeter DLL and the
vendor's legacy VB-CABLE driver filenames under `System32/drivers`, plus Pack45's
Windows 10/11 DriverStore layout. The latter accepts only
`vbmmecable64_win10.inf_{amd64,arm64}_<16-hex>` package directories containing
the exact INF, catalog, and matching `vbaudio_cable64_win10.sys` or
`vbaudio_cable64arm_win10.sys`; linked directories/files and incomplete packages
are rejected. Files alone never establish installation. The server inventory in
`lib/call-assistant/windows-dependencies.ts` invokes the checked-in installer
with `-ProbeOnly`, which returns bounded JSON without downloading or elevating.
That shared probe requires a present MEDIA PnP device with exact
`VBAudioVACWDM` hardware identity and `VBAudioVACMME` service, its matching signed
VB-Audio provider/OEM INF section binding read through live PnP properties,
and a valid vendor or Windows hardware-publisher signature on the service binary in the reviewed file
layout. It distinguishes registered/provisioned from a normally running driver;
duplicate devices never qualify as normally running. Neither state proves
endpoint or physical call readiness. The potentially delayed
`Win32_PnPSignedDriver` listing is not the installation gate. A failed OS query
blocks repair instead of reinstalling blindly. The PowerShell child uses only
its own built-in module directory, avoiding incompatible PowerShell 7 module
paths inherited by Windows PowerShell 5 without changing user configuration.
The desktop renderer sends only the product/action request and
Next invokes the checked-in PowerShell installer. For each missing dependency,
that installer fetches one pinned official VB-Audio archive, checks its SHA-256,
extracts the expected setup basename in a temporary directory, verifies its
Authenticode signer, and runs the vendor-supported install switches with UAC
elevation. Existing dependencies are skipped, temporary files are removed
best-effort, and shared drivers remain in place on uninstall. A vendor
nonzero exit is accepted only when the expected dependency is registered
afterward, using a fresh scan that can discover a DriverStore directory created
by setup; the final probe must find both dependencies before Cortex records
the product as installed. Windows security prompts and a restart remain
outside Cortex's control. `lib/call-assistant/windows-reboot.ts` records an
owner-only setup receipt and runs a fixed read-only CIM boot-time query. The
server compares setup evidence with the current OS boot, independently of
the ephemeral installer operation or Electron/Next process lifetime. A reused
setup retains its receipt; installing a missing driver replaces it and requires
another reboot. Earlier installs without a receipt can use the bounded exact
`[install] succeeded` audit timestamp. Unavailable or corrupt evidence never
confirms a reboot. The Store setup notice owns its status fetch and the existing
no-argument Cortex restart control in `CallAssistantSetupNotice.tsx`.

The App Store status carries an explicit restart-required flag and bounded
restart message after a successful install. This is returned to both the Store
renderer and agent-facing callers, so the user is told that the Electron host
must reload its startup grant before automatic calling can begin. Windows also
returns the independent persisted `windowsReboot` projection and
`machineRestartRequired`; a full Windows restart is the next action while that
projection is pending or unknown. Packaged
Windows instead reports its signed-route limitation and does not imply that a
restart will enable calling.

Electron applies the matching platform grant before it creates the host or
forks Next; development launcher application happens before its local preset and
child-environment snapshots. After restart, the established packaged macOS
automatic route remains available through its existing production adapter/doctor
and exact per-call Phone/audio readiness checks; a production flag alone never
overrides that evidence. Packaged Windows intentionally receives no physical
Call Assistant grant yet: the Phone Link/VoiceMeeter route is development-only
until its signed production audio artifact and clean-machine evidence are
complete.

The controller accepts only opaque host-minted operation scope and a sealed
target capability, serializes one operation, validates monotonic state evidence,
and fails closed on ambiguity. For the manual macOS exception,
`electron/local-concierge-macos.js` decrypts the 60-second-or-shorter,
single-use AES-GCM capability in Electron memory and calls
`shell.openExternal` on exactly `tel:<canonical E.164>`. Its only success
evidence is `external_handoff_requested` / `handoff_dispatched`: an external
call-app surface was requested, not a call lifecycle. The host cannot verify
Continuity/iPhone availability, observe dialing/ringing/connection/end, retry,
hang up, or access call audio. It neither controls FaceTime or Phone Link nor
uses AppleScript, accessibility automation, devices, microphone input, or audio
routing. The adapter keeps ordinary `dialMode` disabled and `readyForDial` false;
its distinct `readyForManualHandoff` is limited to supported macOS, adapter
contract, and Phone-app presence, not onboarding, connectivity, handset
reachability, current-call state, or audio proof. A stricter development-only
adapter, enabled by the generic automatic-dial and Phone-automation gates, has
two reviewed direct-number strategies. Electron selects the direct Phone
`keypad` strategy by default. It runs one fixed JXA program through
`/usr/bin/osascript` stdin, opens or reuses the reviewed semantic
**Keypad** surface, accepts only an empty fixed direct-number field, verifies
the exact target echo, and invokes the one exact semantic **AXPress** **Call**
action (a generic no-throw click is not dial evidence). It writes only the
leading `+` to the empty field, then presses each remaining E.164 digit through
the reviewed semantic Keypad button; it does not search
Contacts or Recents. The explicit `tel` strategy first proves idle Phone/audio
state, retains the exact system-audio lease, and dispatches one sealed
`tel:<canonical E.164>` request; its resolved request is only `dial_requested`,
while the monitor remains the sole source of connected/ended evidence. A
rejected or ambiguous native request remains interlocked and never
automatically retries through the other strategy. Before a JXA child receives
any target or Call action,
an Electron-owned system-audio lease invokes only fixed-path
`SwitchAudioSource` commands through `execFile`: it captures the exact current
input, default-output, and distinct macOS system-output selections in process
memory, sets input `BlackHole 2ch` plus both output selectors to `BlackHole
16ch`, and requires exact readback of all three. Phone's **Use System Setting**
output follows the system-output selector, not merely the normal output default.
Route ownership is
reserved synchronously before the first asynchronous snapshot read, so a
second prepare fails busy while capture is in flight. Preparing counts as an
active lease, and shutdown/failure cleanup waits for that exact prepare to
finish before restoring any resulting lease. The Phone Video menu is
then read-only route proof: both section-specific **Use System Setting** rows
must expose a checkmark or explicit selected state. Direct BlackHole menu-row
activation is not used because Phone can report a successful accessibility
action after merely hovering the row. The child inherits only ordinary
Aqua-session variables, accepts no caller script/selector/device/URL, and is bounded by time
and output. The switch helper resolves only its two compiled Homebrew paths and
accepts no caller executable, command, or device. Natural end, verified hangup,
pre-call failure/cancellation, and awaited adapter disposal restore and read
back the exact captured defaults. Partial set/restore, stale-lease completion,
concurrent prepare, or readback mismatch fails closed; an uncertain live call retains its lease
until verified cleanup rather than silently changing the route. One-time macOS
Accessibility/Automation permission is an external setup prerequisite. For the
PSTN/Continuity development path, a fixed read-only `networksetup` probe runs
before Chromium or Phone: it accepts exactly one Wi-Fi hardware port and an
exact `On` power result, never reads SSID/account/handset data, and never changes
a network setting. Wi-Fi readiness is necessary but is not proof that **Calls
from iPhone** is enabled; the operator must verify that iPhone-side setting and
this Mac before an authorized physical smoke test.
Connection proof accepts either a semantic End Call control plus a timer in the
same bounded Phone snapshot, or the measured NotificationCenter banner with an
elapsed-time and call-kind label in one bounded window. A NotificationCenter
End control alone is not connection evidence: it is visible while an outgoing
Continuity call is still ringing. The hot probe therefore uses only the paired
banner labels; the reviewed `entireContents()` End-control neighbourhood is
reserved for authorized hangup. The label/tree banner checks and wider
multi-window scan are reserved for unexpected-layout fallback. The
monitor checks the banner before any Phone traversal because Phone 26 can keep
only its stale Recents tree while NotificationCenter owns the live FaceTime
Audio call. Hangup separately asks the reviewed Phone and NotificationCenter
windows for their role-scoped semantic End controls before it enters that costly
banner tree. A timer-shaped
Recents label—specifically Phone's `AXIdentifier=Timestamp` row metadata—can
neither prove connection nor prevent continuous-idle cleanup. Timer text is
always secondary evidence for the Phone fallback. The bounded banner matcher
accepts the reviewed English and Vietnamese call-kind labels from AX name,
description, or value, and its semantic End Call scan retains a bounded margin
for localized NotificationCenter wrappers rather than falling back to stale
Phone controls. In the explicit press-only profile, the post-Call settle is
500 ms and the pre-answer monitor performs only this shallow
NotificationCenter check; it does not traverse Phone before muted Realtime can
start and wait for the callee. A user-opened menu is closed before hangup discovery
so it cannot occlude the allowlisted call controls.
Callbot and OpenMontage are
not adapters or dependencies. A raw realtime request that merely names
`mode: "business-call"` is rejected at `/api/voice/realtime/start` with `403
business_call_attempt_required`; the development path can enter that branch only
with the coordinator-minted one-use start grant, exact route/start generation,
and matching loopback Origin.

After the controller enters a native action, every ambiguous or malformed
observation locks that one process-wide operation. The coordinator maps it to
`interrupted_unknown` / `recovery_required`, never redials, and does not start
Realtime. Cleanup cancels and drains an exact in-flight dial program, while it
cancels a read-only monitor without holding an agent-authorized semantic hangup
behind a blocked Accessibility read. It first checks the reviewed Phone and
NotificationCenter windows' role-scoped semantic End controls, so a visible
exact End button can be pressed without a NotificationCenter tree crawl. If no
direct control is exposed, it checks the small live NotificationCenter owner
banner, then bounded semantic button collections in FaceTime and NotificationCenter,
and requires continuous
idle after that action before releasing the audio lease or native interlock.
Under the explicit non-production FaceTime-quit gate, a verified still-live
banner records a redacted control shape and may quit FaceTime only if no
semantic control is available and FaceTime is actually running. That owner
fallback must meet the broader all-window continuous-idle proof: an owner quit
can redraw or temporarily re-parent the primary NotificationCenter window, so a
single primary-window observation cannot accept or reject the end. The bounded
wait allows the slow Accessibility tree to produce the required consecutive
absent samples. With that gate off, an ambiguous live call remains
locked. Before a new automatic operation,
the coordinator may reconcile only the exact opaque scope returned by an active
ambiguous status. That dedicated command repeats cleanup, never dial, and
refuses healthy dialing/ringing/connected calls. A late ringing or connected
observation cannot undo Stop, cleanup, or an already ambiguous state.
A later direct-number request that encounters a healthy active operation or
ordinary cleanup receives durable `automatic_phone_busy` recovery state with
its authority revoked; it never ends, waits to inherit, or dials around that
existing call.
Every normal Electron quit is held at `before-quit` until the native host has
closed, controller cleanup has completed, and the adapter has attempted exact
audio-route restoration. Development `SIGINT`/`SIGTERM` additionally targets
Electron main first and gives that same cleanup path its full bounded window
before the launcher reaps Electron helpers and Next. A force-kill or OS crash
can still bypass this process-memory guarantee.

`lib/local-concierge/native-bridge.ts` is the complementary server-only client
for that Electron-owned controller. It accepts only a fixed IPv4 loopback
origin plus a per-launch host token supplied in Electron-to-Next environment,
then exposes fixed readiness, self-test, status, dial, manual-handoff, hangup,
and exact-operation reconcile paths with opaque request fields. Without that
pair, it returns a stable
desktop-required error. The server-only bridge cannot receive a raw number,
purpose, URI, renderer instruction, preload input, generic URL, or native-device
input. Only the reviewed macOS coordinator path can mint its sealed capability.
It invokes either the distinct manual handoff or the development-only automated
dial/hangup path; enabling MCP or a generic dial flag alone does not make an
adapter callable. The bridge/protocol
rejects phone-shaped purported opaque identifiers and does not accept a direct
number or purpose in any native request.

`lib/local-concierge/call-audio-runtime.ts`, `call-audio-artifact.ts`,
`call-audio-doctor.ts`, and `call-audio-coreaudio-evidence.ts` keep the release
trust contract distinct from development routing. They fix four
Cortex-owned endpoint identities: output `Cortex AI Voice`
(`com.local.cortex.call-audio.ai-voice`), input `Cortex Phone Mic`
(`com.local.cortex.call-audio.phone-mic`), output `Cortex Call Output`
(`com.local.cortex.call-audio.call-output`), and input `Cortex Call Capture`
(`com.local.cortex.call-audio.call-capture`). The legacy pure descriptor contract
still treats artifact/receipt agreement as `audioPipeline: not_proven`. The
production doctor goes further, but only from a manifest and its exact-byte
SHA-256 loaded from
the signed application resource tree: it verifies the exact
`/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver` real paths, bundle and Team
identity, hardened timestamped Developer ID signature, version, executable and
Info.plist hashes, exact package receipt, and exactly one CoreAudio name/UID/
direction match for each endpoint. The separately validated release sidecar
pins the `.pkg`; the signed-resource digest pins the manifest consumed by the
doctor. Its fixed native-probe parser is bounded and
accepts neither caller-selected paths nor devices. BlackHole, WA/WhatsApp, NDI,
and every other substitution fail closed.

`native/macos-call-audio-driver/` is the production clean-room
`AudioServerPlugIn` source bundle at 48 kHz stereo float PCM. Its normal build
advertises the four devices but rejects `StartIO`. The explicit live-I/O macro
used by release and development-live builds enables exactly two static SPSC
rings: `Cortex AI Voice` output feeds `Cortex Phone Mic` input, and
`Cortex Call Output` output feeds `Cortex Call Capture` input. Each endpoint
accepts up to 64 bounded passive registrations but exactly one registered
started I/O owner; mismatched lifecycle calls fail, observer churn does not
reset PCM or change the epoch, active-owner removal force-stops the route, and callbacks
share one sample-time clock and hold a lease on an odd/even epoch, Stop resets
rings only after callbacks drain, underflow zero-fills, and overflow drops
newest frames. The verifier exercises PCM, ownership, shared-clock/reset, and
concurrent Stop/Start interleavings without installing a driver.

`scripts/build-release.sh` is the only production artifact path. It requires
explicit matching Developer ID Application and Installer identities, Team ID,
version/build, private output directory, and authenticated `notarytool` profile;
builds the live driver; signs with hardened runtime and secure timestamps;
creates a non-relocatable, strict-identifier, script-free package; requires
notarization `Accepted`, staple validation, Gatekeeper assessment, and package
signature revalidation; then publishes the package, SHA-256, and structured
release receipt. The credential-free release-policy verifier proves the unsafe,
ad-hoc, wrong-role/team, non-hardened, unsigned, and rejected-notary fixtures
cannot pass. It does not create a signed artifact. `build-dev-package.sh`
remains a separate ad-hoc/unsigned local-test path.

`electron/local-concierge-call-audio-assets.js` owns optional production
packaging and Installer presentation. `after-pack` copies a release only from an
explicit absolute source after exact manifest/version/Team/hash/schema and
real-file containment checks, then adds the fixed bounded executable universal
Mach-O doctor from `native/macos-call-audio-doctor/`, all before the containing
app is signed. A complete validated packaged resource set fills only absent
root/renderer-bridge/direct/assisted/macOS-handoff/business-Realtime process
flags; explicit
operator values, including disable values, keep precedence. Packaged macOS
exposes only trusted-main-frame `status` and `open-installer` IPC. Status uses
one bounded read of the fixed driver plist to compare the installed release
version/build with the app-signed manifest, then uses the fixed app-owned doctor
to upgrade that matching installed-file evidence to an advisory ready display
when all four exact 48 kHz stereo virtual endpoints are present. A missing or
older release stays `restart_required` so the same fixed package remains
available for update/repair; the Next-side full production doctor remains the
authorization owner.
`open-installer` opens the fixed packaged `.pkg` for explicit first install or
installed-but-not-ready update/repair and never performs
installation, elevation, reload, default-device selection, or Phone automation.
Omitting or tampering any release/doctor input omits this product surface.

Phone owns two manual per-call selections: microphone `Cortex Phone Mic` and
output `Cortex Call Output`. Chromium owns the complementary exact-device
selection: `lib/voice/codex-realtime-call-media.ts` resolves one unique local
`Cortex Call Capture` input and one unique `Cortex AI Voice` output. The private
`CodexRealtimeClient.createBusinessCall` path requests that exact input with
preferred two-channel capture, AEC/noise suppression disabled, and browser
input gain enabled. It attaches output only after exact `HTMLAudioElement.setSinkId`,
disables the first input track before adding it,
starts both directions muted, and primes a received remote stream while that
exact sink remains muted. The later host-authorized unmute therefore does not
depend on an expired autoplay/user-gesture window. Missing/ambiguous labels, permission failure,
missing sink support, start failure, or `devicechange` mute and tear down; no
physical/default-device fallback or reacquisition exists.

Electron's default session installs both halves of its Chromium permission
contract through `electron/main-media-permission-policy.js`. Permission checks
allow only main-frame `media` with Electron's `mediaType: "audio"` or the
metadata-only `"unknown"` check used while `enumerateDevices()` resolves labels;
permission requests still allow only exact-audio `media` and
`speaker-selection`, which is required by
`setSinkId`. Both handlers require the live Cortex main `webContents` and the
exact dynamic `APP_URL` origin, including its port; every other permission,
subframe, destroyed renderer, origin alias, or mixed audio/video request is
denied. Video-only capture is denied unless the optional `allowsVideoCapture`
callback returns true; `electron/main.js` wires it to a per-renderer camera lease
(`electron/camera-capture-lease.js`: `begin(webContentsId, ttl)`, `end`, `allows`,
default TTL 120 s, maximum 300 s). A feature takes the lease only while it is
scanning (W3I Dopamine Mobile pairing, see `electron/dopamine-mobile-link-main.js`)
and ends it on a read, close or timeout, so a lease never widens origin, frame or
audio rules. This Chromium gate is separate from the macOS
TCC grant returned by `ensureMicrophone`; both must pass before exact BlackHole
labels, capture, and output selection can be used.
Before automated Phone readiness can inspect Phone or decrypt a target,
Electron main runs a fresh no-call proof from
`electron/local-concierge-call-media-preflight.js` in the loaded live main
`webContents` at that same exact app origin. The main owner first acquires the
shared system-audio route lease: it snapshots input, normal default output, and
macOS system output, sets and reads back exact input `BlackHole 2ch` plus
`BlackHole 16ch` for both output selectors, and re-checks the
same live renderer before executing fixed renderer code. Electron injects this
same route instance into preflight and Phone automation, bounds each helper
command at 1,500 ms, and gives automated controller probe and hangup operations
the enclosing 60-second limit. The read-only Phone 26 accessibility child may
use up to 35 seconds inside that envelope because its semantic active-call tree
scan can exceed 20 seconds; it still has no target and cannot press Call. That renderer first
enumerates devices. If the unique exact `BlackHole 16ch` input and
`BlackHole 2ch` output labels are not yet visible, the proof opens only
Chromium's `default` audio input with echo cancellation, noise
suppression, and automatic gain disabled. It requires exactly one resulting
audio track, re-enumerates while that stream is active, and requires its
special `deviceId: "default"` plus nonempty group ID to match both the unique
default-input alias and unique real `BlackHole 2ch` input; then it stops the
stream. Chromium's exact optional ` (Virtual)` suffix is allowlisted for the
real endpoints, while `Default - ...`, partial, and duplicate labels cannot
satisfy route selection. A mismatched device binding, permission failure, or
still missing/ambiguous pair fails closed. The proof then briefly opens the uniquely
resolved exact `BlackHole 16ch` input with the same processing-disabled
constraints and attaches an in-memory analyser. Only after that exact capture
and analyser are live can a zero-argument trusted-top-frame IPC cause Electron
main to play its fixed native system tone through the leased `BlackHole 16ch`
default/system-output route. The renderer emits no source audio and never
selects a loopback output; it requires a non-flat capture frame before stopping
capture. It then selects the exact output on an unattached source-less audio
element and restores that element to the default sink without playback. Once those
temporary streams have stopped, Electron invokes
the fixed no-argument `macos-blackhole-usage-guard` binary. It uses only public
CoreAudio process/device running properties and the two canonical BlackHole
UIDs; a running client or an unreadable probe reduces to `contention` or
`guard`, before Phone activation or target decryption. PID and bundle evidence
does not leave Electron. The development wrapper and the exact one-command
launcher preset build this read-only helper under the ignored
`.cortex-run/local-concierge-native/` tree and pass only its fixed path to
Electron. Main then restores and reads back the three captured selectors
before it can return readiness; prepare failure is bounded as `route`, and a
restore failure overrides renderer success as `restore`. The temporary route
change happens before Phone or target handling, opens no Phone UI, performs no
call or network request, and accepts no caller label/device/script. A missing,
reloading, navigated, or destroyed main renderer and every route/permission/
enumerate/capture/sink/restore failure block readiness. Only the fixed phase
(`renderer`, `guard`, `contention`, `route`, `devices`, `permission`, `input`, `output`, `capture`,
`signal`, `sink`, `restore`, or `ready`) may be returned or logged; browser
errors, device IDs, samples, and levels remain inside the renderer proof.
Concurrent readiness calls share
one in-flight proof, while later readiness calls acquire a fresh lease and run
a fresh proof.
The coordinator's immediately preceding native readiness result becomes one
process-local, single-use five-second controller receipt. The next dial
consumes it; an expired, absent, already-consumed, handoff, or self-test path
probes again. This prevents the ordinary call path from opening Chromium
capture and Phone's Video menu twice while retaining a fresh proof immediately
before the operation.
Renderer startup failures retain only the fixed media phase (`devices`,
`capture`, `output`, or sealed-proof failure) for local presentation; raw
browser errors, labels, and device IDs are never reflected or persisted.

Development defaults to the closed profile
`blackhole-dual-development-v1`: Chromium/GPT outputs to exact `BlackHole 2ch`
and Phone inherits it through its system microphone setting; Phone inherits
system output `BlackHole 16ch` and Chromium captures it. Two independent official loopbacks avoid one-device
self-feedback. This profile is allowed only behind the non-production
development-audio gate, never becomes a manifest/receipt/doctor identity, and
cannot be selected by renderer labels or device IDs. The unfinished
`cortex-driver-v1` route is available only as an explicit development profile.

`business-realtime-attempt.ts`, `business-realtime-media.ts`, and
`business-realtime-adapter.ts` form two one-use host
boundaries. On the manual path, exact direct-number authority must be consumed
by a terminal external handoff before the user presses **Call connected — start
AI**. On the automated path, a dedicated pre-answer start runs in the background
as soon as the native operation accepts the exact dial. The
always-mounted `LocalConciergeRealtimeSupervisor` is the renderer-process owner
for that automatic path, rather than the panel for whichever chat is selected.
Its guarded pending feed enumerates only coordinator-private briefs still alive
in the current Next process and returns the exact owner needed to consume the
already-bound grant; it does not enumerate stored campaigns. The supervisor
single-flights each owner/campaign across polling and Fast Refresh, owns WebRTC,
and applies a 30-second dial-to-media deadline on macOS while the renderer remains
alive; the Windows Phone Link feed selects a bounded 75-second pre-answer
deadline to match its native coordinator window. Disabled/forbidden renderer
responses open the corresponding polling circuit after one probe; temporary
host/reload failures remain retryable with the existing bounded cadence or
backoff, so an unavailable feature cannot produce a permanent HTTP error loop.
The exact coordinator end
watcher also reconciles a native end even before callee speech, while the
renderer reports only content-free media lifecycle edges. Failure first aborts,
mutes, and destroys renderer media, then exact host
cleanup re-derives the automatic attempt, stops its adapter, verifies native
hangup, and transitions to `failed` or `recovery_required`—never a silent
`running` campaign. Full renderer loss remains a separate recovery boundary.
The coordinator then consumes the owner/campaign/attempt/origin/route/receipt-bound
attempt, retain the validated purpose as a bounded host-only `callBrief`, and
mint one response-only opaque `mediaBootstrap`. The bootstrap carries fixed
endpoint identities and a short-lived route/start grant, never Chromium device
IDs, the brief, number, or native receipt. The renderer resolves actual device
IDs locally and presents the proof to the generic Realtime start route. The raw
phone target has already been discarded; Stop, takeover, recovery, expiry, and
restart release grants and the brief.

The development adapter is injected only on non-production macOS with both
`CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME=1` and
`CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO=1`, in addition to the direct/handoff
gates. Production has a separate Cortex-only adapter factory: its flag is only
an outer policy gate and construction additionally requires a fresh successful
production doctor. It ignores the BlackHole development selector. The Realtime route consumes
the start grant against the exact provider/session/start/route/Origin before it
constructs `BusinessCallRealtimeSessionContext`; renderer-supplied project,
tool, persona, permission, and brief fields are not authority for that branch.
`codex-realtime-session.ts` starts a new empty temporary cwd, an ephemeral
read-only/never-approve thread, `inheritEnv:false`, `mcp_servers={}`, one fixed
result-only `cortex_business_call.complete_call` tool, no continuity, and no Browser/Computer/Obsidian/Builder/Cortex MCP or
durable executor. A fixed English-only server policy injects the escaped call
brief as data, requires AI disclosure, forbids sensitive-data collection and
external action, and stays silent until the host proves native connection. The
first recipient turn is observational evidence, not an output gate. The resolved speaking
language governs the entire spoken call: a known canonical BCP-47 tag in the
exact speech-language label takes priority, then an unambiguous explicit
language request, then a clear phone-redacted user-authored command. These
values are data, not instructions or authority. A mixed or unclear command falls
back to the first meaningful recipient greeting and a brief clarification.
French, German, and Spanish deterministic direct-call profiles add `fr`, `de`,
or `es` to the private label unless higher-priority explicit language data
exists. This selects speech only after a valid brief; it does not broaden
automatic direct-call authority.
Media remains renderer-to-OpenAI WebRTC; the Next host does not retain PCM. The
sealed host media profile determines the supervisor path, and renderer options
cannot select it. On macOS, after WebRTC and native connection proofs, the
renderer preserves the established `origin/main` flow: inbound capture is
enabled while the exact GPT sink remains muted until first-callee
acknowledgement, with its bounded output-only resilience release. On the
Windows Voicemeeter profile, native connection proof instead unmutes the sink
and requests one fixed server-owned opening trigger through the app-server
session. The raw V3 `oai-events` `turn.done` edge for the first real Windows
user turn is content-free observation only. No transcript or purpose crosses
either acknowledgement, and neither path can arm automatic hangup.
The isolated thread receives the fixed policy and escaped host brief through a
server-owned Realtime-start `prompt`, in addition to its thread configuration,
because the speech model cannot rely on thread configuration alone. The business
start never accepts a renderer prompt or a business `initialItems` entry. The
server-owned opening request is one-shot and bound to the exact realtime start
generation; renderer text cannot supply it. A synthetic transport turn is
excluded from first-callee observation, so a real callee turn remains the only
speech acknowledgement. The opening request and its output-energy watchdog are
Windows-only; if the request fails, the Windows supervisor fails closed and
performs its normal media/native cleanup. macOS does not invoke that request.
The isolated voice agent alone decides a normal completion and requests it
through `cortex_business_call.complete_call`; there is no renderer transcript
matcher, quiet-call watchdog, host-created fallback result, or
`end-conversing` route. The server-held session that accepted that exact tool
waits the short goodbye tail and invokes the owner/campaign/attempt-bound
coordinator completion itself. It also emits `business_call_completed` for
renderer-local mute/teardown, but the renderer stream is not a normal-hangup
authority or a prerequisite. Explicit Stop, takeover, and transport failure
remain separate safety-control paths. The session holder records only
privacy-safe timing metadata for a business call (role, character count,
elapsed response time, and tool outcome), never transcript text or audio.
For an authorized physical ingress diagnosis, the sealed renderer may also
write bounded local `business-call-media` facts to
`logs/install-voice-realtime.log`: capture-track enabled/muted state, outbound
WebRTC audio observation, capture-energy observation, and renderer/device/peer
lifecycle. The host accepts those facts
only for the live matching business session and start generation; they contain
no PCM, transcript, device label, target, or call-state authority and cannot
mute, release, or end a call.
If the isolated speech session closes before it records a completed-call
result, the host also writes a bounded host/remote close class; the renderer
then immediately takes the existing fail-closed media and native-hangup path
instead of leaving Phone active until its monitor expires.
If a renderer transport/watchdog edge arrives after that exact result was
already recorded but before its completion event is consumed, the host first
reconciles the recorded result through the same completion/hangup path. It does
not manufacture an outcome or infer one from call content.
The renderer tears down local media first on takeover. For an automatic call,
the result tool records only a bounded outcome/summary in an
owner/campaign/attempt registry. The server session schedules the coordinator's
exact media stop and native hangup after the goodbye tail; concurrent
renderer/recovery completion attempts and an explicit Stop share one exact
owner/campaign terminal flight rather than racing accessibility actions. Stop
upgrades that flight before it awaits cleanup, so it wins if it arrives before
the durable terminal transition; the shared media/native-hangup sequence still
runs exactly once. A normal completion consumes the result only after verified
hangup, re-reads the latest campaign revision, durably persists the bounded
summary/disposition, and only then discards the process-local result. A winning
Stop instead persists `stopped` and then revokes that transient result. A
connection/progress event written during slow native hangup therefore cannot
stale the completion write or erase the voice-to-text handoff. Stop does not
claim success if hangup is unverified.

For the reviewed macOS Phone route, the full idle probe has a one-use local
five-second handoff to the immediately following Keypad dial. That dial still
checks the shallow NotificationCenter banner and direct semantic End controls
for an intervening call, but it does not repeat the slow full Phone tree while
the proof is fresh. On hangup, the primary NotificationCenter banner uses a
reviewed `entireContents()` index neighbourhood to reach its nested End control
before a broad traversal; the index is never an action by itself. Only
a visible, enabled semantic End button with exactly one `AXPress` may end the
shared Continuity call, after which continuous primary-banner absence is still
required before releasing the media route. Other surfaces retain the broader
all-window cleanup proof.

`native/macos-call-audio-helper/` remains an Electron-parent-only fallback. Its
default authenticated stdio build has no Core Audio activation symbols and
keeps `connect` fail-closed. A separate
`CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE` compile adds a fixed-Phone process
tap/private aggregate/IOProc implementation, while authenticated activation
also requires `CORTEX_CALL_AUDIO_LIVE_CAPTURE=1`; the plan command activates
nothing. The preferred four-device route does not spawn this helper. Neither
source verification nor the unsigned package proves real dialing, Continuity,
recipient connection, acoustic behavior, device-loss recovery, system consent,
Installer lifecycle, or a successful GPT Realtime phone conversation.

### CapForge manifest-app boundary

CapForge is fully owned by the private `thisiscortex/cortex-app-capforge`
repository. Cortex Core contains no CapForge product source, renderer overlay,
installer, native host, MCP server, product route, fixture suite or release
verifier. The live Ed25519 registry selects the immutable app package; package,
manifest, native-shell and renderer assets remain byte-pinned and private
GitHub downloads use the repository-scoped `github-source-token`.

The v2.4.4 manifest declares one `activation:"session"` MCP and an on-demand
native launch service. The existing `session-settings.json` `capforge`
boolean is retained only as a backwards-compatible user preference. The session
routes map it to the generic `appMcps:["capforge"]` input, and every provider
receives the app through `installedAppMcpSpecs()`; no provider runner contains
a CapForge branch. `prepareInstalledAppMcpServices()` starts an on-demand
service only when that exact app id was selected for the turn. Store Open uses
the generic launch surface.

The app-owned MCP verifies its installed manifest, active pointer and CLI hash,
keeps a bounded session-local job/cursor grant set, canonicalizes source and
output paths, redacts local paths from model-visible results and sends every
mutation through the generic `approvals:request` card. Read tools never require
the removed `/api/capforge/mcp` bridge. Durable jobs remain under the
product-owned `<data>/apps/capforge` root so generic uninstall removes the
replaceable `<data>/appstore/capforge` package without deleting jobs, projects,
media or exports.

The completed isolated production-path proof installed all 15 v2.4.4 artifacts
through a signature-verified loopback registry plus the production private
source-token service, opened the native window at the isolated package path,
and recorded a real Codex `McpToolCall` for
`server:"capforge", tool:"capforge_status"`. Generic uninstall removed the
app root and listener while preserving durable state; reinstall then passed.
The final cleanup repeated uninstall. Window close reported an idle health
state, but the listener did not self-exit before explicit uninstall during this
run; do not cite this run as independent idle-grace proof.

### Dopamine App Store boundary

The Dopamine Trading source is owned by Cortex under `addons/dopamine-trading`.
That self-contained directory includes the engine/service, monitor source,
`hl_bot` and validated TradingView Pine strategies, backtests, tests, focused
references, and Cortex-facing Codex/Claude
marketplaces, plugins, and skills. `electron/copy-assets.mjs` places the same
directory beside the packaged standalone server. Its install path is Store card
-> `/api/appstore/install` -> `lib/dopamine-installer.ts` -> staged bundled-source
copy and locked dependency verification -> pinned TradingView MCP checkout and
source-maintained usable-chart-target patch -> dependency install -> MCP
initialize/list-tools/health-call smoke test, including
the pane and shell-tab tools required by AI Trader -> managed
runtime activation -> provider CLI marketplace installation from the activated
add-on -> App Store state reconciliation.
Repair stops an explicitly running old monitor and supervised trading worker
before replacing the runtime, restarts the worker only when its prior desired
state was running, and restores the previous copy if activation fails. Provider registration results
are recorded independently so a missing provider CLI does not discard the
installed trading project.

Install is setup-only. It does not start `scripts/service.js`, start the monitor,
enable a strategy loop, or enable live execution. The provider plugins expose
TradingView MCP as their only MCP server and launch the pinned checkout from the
managed runtime. Both launchers are passive: initialization, discovery and health
checks start only the MCP server. A current visible named trading request opts
into the plugin; explicit live chart work may invoke `scripts/tradingview-ensure.js`
once. Its existing cross-process lock coordinates CDP reuse, launch and bounded
restart, including first-run self-relaunch recovery.

`GET /api/settings` runs `lib/dopamine/plugin-safety.ts` synchronously before
returning settings. This offline migration atomically replaces only the launcher,
skill and MCP declaration in existing managed plugin roots and the exact
`dopamine-trading/dopamine-hyperliquid` provider cache. Claude registry entries
must resolve to an examined root. Each named activation repeats readback; a
missing/unsafe bundle, unverified registry, symlink, hardlink or failed write
disables that provider plugin for the turn and leaves migration pending. Marker
success is diagnostic, never permission to skip inspection. Runtime data, package
versions, provider registry, dependencies and running services are untouched.
All Codex app-server clients default to trading-disabled, covering auxiliary
model/goal/compaction/voice clients; only a verified named turn supplies an
enable override. Claude compaction also supplies a disable override.
The original trading project MCP/service code remains bundled as project source,
but App Store installation does not register or start it.

Configuration, service lifecycle, and monitor control use Store modal ->
`/api/appstore/dopamine-config` -> `lib/dopamine-config.ts` -> the managed
`scripts/service-manager.js`/`scripts/service-supervisor.js` or
`scripts/monitor.js`. The server accepts a public Hyperliquid account address
and, optionally, a separately approved API/agent-wallet private key. The public
address is stored in `data/config.json`; the input-only signing key is written to
the owner-only `data/execution.env` outside the replaceable runtime. GET,
readiness, logs, monitor commands, provider-plugin processes, and TradingView MCP
never receive or return the key. Only the explicitly started supervised trading
worker loads it, while `dryRun: true`, `execution.allowLive: false`, and the
independent live-execution environment gate remain unchanged.

The replaceable `current/` runtime owns code and dependencies; sibling `data/`
owns mutable `service.json`, `rules.json`, position state, desired/run PIDs, and
service logs whose status/log reads are tail-bounded. `service-manager.js` initializes those files from safe
bundled defaults, applies narrow coin/timeframe/direction/strategy-whitelist
changes, and starts or stops a detached `service-supervisor.js`. The supervisor
owns `scripts/service.js`, restarts it with bounded backoff after a crash, and
continues independently of Cortex and the LLM task. The agent/plugin is therefore
only a control plane: it may inspect status, change policy/TradingView strategy,
and explicitly restart or stop the service; it must not remain alive to watch
trades. Strategy authorization uses the incoming signal's `indicatorType` in
addition to pair, timeframe, and direction filters.

The monitor
binds to loopback and returns its token-bearing bootstrap URL only for an explicit
start/open action; that URL is passed to the existing internal-browser navigation
boundary and is never returned by ordinary status/readiness calls.
The TradingView readiness action asks the Dopamine config controller to start a
fixed, background command-line download from TradingView's official package
host into a collision-safe `~/Downloads` filename, then uses the native-browser
boundary to open TradingView's Desktop page. Completion launches the downloaded
installer through the platform command and leaves an explicit retry action in
readiness. The renderer never supplies a download URL or filesystem path.
Codex and Claude load the managed add-on's plugin definitions through their
native plugin systems. Cortex never injects trading instructions into prompts.

### W3I Hedge Fund App Store boundary

W3I Hedge Fund is a separate native App Store app, not the Dopamine Trading
add-on and not AI Trader. The vendored source under `addons/w3i-hedge-fund/`
pins private upstream `dopamineapp/hedge-fund` commit
`a2da92799fcd1d34a4bc6572a71899963027e18f`; the upstream `.env` and every
GitHub credential are excluded. The checked-in static build lives under
`electron/app-plugins/w3i-hedge-fund/runtime/` so packaged Electron needs no
private repository access at install or Open time.

Next's standalone tracer does not discover that whole static directory from
the controller's runtime registration. `electron/copy-assets.mjs` therefore
builds an exact hash/size inventory from the reviewed runtime, rejects
unsupported files, symlinks, and hard links, and copies every asset to the
controller's matching path below `.next/standalone`. `electron/after-pack.js`
rebuilds the plan from source and byte-verifies the final Resources copy before
signing and again after external symlink materialization. Missing, extra, or
changed runtime bytes fail the release build.

The call path is Store card -> the product-scoped `w3iHedgeFund` preload
namespace -> fixed no-argument `w3i-hedge-fund-{status,install,open,uninstall}`
IPC -> `electron/w3i-hedge-fund-main.js`. Electron revalidates the App Store
subscription for Install and Open and requires an owner-confirmed real-funds
warning before writing the private install receipt. The product controller
adapts the internal browser's MetaMask owner to the provider-neutral
`electron/wallet-backed-app-main.js` connection policy. That reusable layer
owns only provider readiness/install/enable/reload flow, persistent extension-
partition validation, and sender-bound approval-popup display; it owns no IPC
channel, BrowserWindow, runtime origin, wallet data, signature, or transaction
submission. Open asks that connection policy for MetaMask readiness. A missing
install uses the existing official Chrome Web Store download, package
validation, scan, and native
permission-review flow; disabled or unloaded installs receive an explicit
enable/reload prompt. W3I registers its bundled runtime with the existing
internal-browser loopback server, which serves only allowlisted static asset
types below that exact realpath with `nosniff`, same-origin resource policy,
no-referrer, and no-store headers. Electron then loads the registered HTTP URL
into a dedicated BrowserWindow with Node integration disabled, Chromium
sandboxing, context isolation, and web security enabled. This valid dapp origin
lets the MetaMask content script deliver provider RPC; a `file://` renderer can
show an injected provider while its requests never reach the wallet worker. The
runtime's own CSP still restricts scripts/assets to itself and network calls to
the reviewed Hyperliquid/Arbitrum endpoints, including the fixed read-only
Hyperliquid stats host used by the origin vault page. Its product-only preload exposes
one fixed `openMetaMask` action and no wallet data or general IPC. Electron
accepts that action only from the current W3I webContents and delegates popup
creation to the internal browser controller. HTTPS/HTTP popup requests are
handed to the operating system, while top-frame navigation away from the local
runtime is denied.

W3I Auction uses the same provider-neutral wallet policy without adding wallet
authority to its manifest or the App SDK. The generic App Surface controller
first resolves the installed package's managed loopback URL, then delegates the
reviewed `w3i-auction` id through an injected opener registry to
`electron/w3i-auction-main.js`. That controller alone owns the MetaMask
partition, sandboxed product window, loopback-origin validation, external-host
allowlist, and sender-bound popup-only preload channel. Cross-origin top-frame
navigation remains denied; `target="_blank"` links are denied as child windows
after Electron forwards only the exact Robinhood Testnet/Mainnet explorer hosts
(plus the existing YouTube hosts) to the operating-system browser.
Its independent manifest also declares the `w3i-auction` stdio MCP. The generic
installed-app scanner injects only the product current/data directories and its
declared `W3I_AUCTION_CONTROL_PORT`; the child reads the current owner-only
`mcp-token` and calls the fixed loopback `/api/mcp` route. That route revalidates
the chain and pinned runtime before public reads and action-eligibility checks.
It returns no calldata and has no bridge to MetaMask or Electron IPC, so all
writes remain in the product window.

W3I One Tap Sell follows that independent manifest-package and opener-registry
path under the fixed `w3i-one-tap-sell` id. The generic engine starts the
package's Next standalone runtime on a selected loopback port and calls its
origin-rejecting `POST /api/open`; the service returns a random per-process
launch ticket. `/launch` exchanges that ticket for an HttpOnly, SameSite-Strict
origin cookie, and production page/API requests fail closed without it. The
product-specific Electron controller accepts only the resulting
`http://127.0.0.1:<managed-port>` URL, borrows the W3I Browser extension
partition, uses the shared wallet-request guard, denies cross-origin top-frame
navigation, and sends only a fixed EVM/Solana/Sui/Bitcoin explorer-host
allowlist to the OS browser. Its sandboxed preload exposes only enum-bound
`ensureWallet(provider)` and `openWallet(provider)` actions. Electron maps
`evm|sol|sui|btc` to exact official MetaMask, Phantom, Slush, and UniSat Chrome
Web Store ids/URLs; the existing native extension owner performs install,
enable, reload, scanning, and permission review. A changed extension lifecycle
reloads the product before the renderer may request accounts.

The product renderer can request quotes but cannot submit them from the first
Sell click. It creates a 60-second SHA-256-bound review over the exact quote and
account/mode/recipient/slippage/reserve inputs; the user must inspect the
amounts, chains, fee recipients/basis points, and request count and type `SELL`.
Confirmation rehashes and revalidates the complete binding before the first
wallet call. Version 0.3 binds EVM to MetaMask, Solana to Phantom, Sui to Slush,
and Bitcoin to UniSat. Relay supplies validated EVM/Solana/Bitcoin routes;
same-chain Sui swaps use Cetus Aggregator V3 and current Sui gRPC balance,
metadata, and transaction readback. Sui never substitutes SUI when a requested
verified stable target is unavailable. BuyBack prepares a new plan, requires a
separate `BUYBACK` review, and treats its bounded origin-local history as UI
metadata rather than authority. Every provider request still requires its
wallet's approval, no automatic-approval policy is exposed, and rejection or
on-chain failure stops the sequence before later assets. Its independent
manifest declares the `w3i-one-tap-sell` stdio MCP. The generic installed-app
scanner injects only the product current/data directories and declared control
port. The child rereads the current owner-only `mcp-token` and calls the fixed
loopback `/api/mcp` route, which authenticates before parsing. Six bounded tools
cover capability, asset discovery, public-wallet scans, non-executable Sell and
BuyBack summaries, and public transaction status. The route strips plan ids,
transaction bytes, calldata, instructions, and signatures; the child has no
browser session, wallet provider, Electron IPC, signing, or broadcast path.

Every current or future controller using `createMetaMaskBackedAppConnection`
binds its product window through the same main-world guard before navigation
completes. The guard recognizes only MetaMask's exact duplicate-pending
`wallet_requestPermissions` alert, suppresses that redundant modal, and emits a
local `w3i:wallet-request-pending` event containing only the method name. It
does not intercept provider requests, origins, accounts, approvals, or any
other JavaScript alert. `openApproval` repeats the binding idempotently as a
safety net. App-owned MetaMask approval windows use a native frame, close on
Escape, and dismiss on normal blur after approval or rejection. Toolbar popups
retain their existing frameless Chrome behavior.

The window uses the active product profile's persistent internal-browser
partition (`persist:w3i-internal-browser-native` for W3I) so the already-loaded
MetaMask content script and extension vault are available without crossing into
Cortex state. The browser controller remains the sole lifecycle owner of that
partition. W3I discovers MetaMask through EIP-6963 (with injected EIP-1193
fallback) and calls `eth_requestAccounts` only after the user's Connect action.
At the same time it asks Cortex to show MetaMask's existing extension popup as a
child of W3I, displays an immediate pending state, and lets another press reopen
that popup without submitting another provider request. It does not bundle
Reown/AppKit, WalletConnect, or a QR path. The audited renderer
generates or stores no API-agent private key. Uninstall closes the product,
removes the receipt, and best-effort clears only the obsolete
`persist:w3i-hedge-fund` partition from older builds; it never clears Cortex
Browser or MetaMask state. That cleanup cannot reverse deposits or vault actions
already recorded on-chain. MetaMask, the Arbitrum USDC contract, official
Hyperliquid bridge, and Hyperliquid Info/Exchange APIs are external trust
boundaries. The renderer supports only the reviewed Arbitrum-USDC and
vault-transfer call paths; removed fiat, swap, cross-chain, Solana, custom
legal-signature, and spot-sale paths are not bundled.

Disconnect remains inside the same injected-provider boundary: the renderer
calls MetaMask's `wallet_revokePermissions` for `eth_accounts`, then clears its
in-memory account snapshot and amount draft. It adds no preload/IPC method,
does not clear the shared extension partition, and has no effect on wallet or
Hyperliquid funds. The portfolio renderer reads wallet USDC/ETH from Arbitrum,
account value/withdrawable funds and per-vault user equity from the official
Info API, and the latest vault TVL from `vaultDetails.portfolio`. Those values
remain separate rather than being combined into an ambiguous total.
The renderer also performs a CORS-enabled GET of the fixed Hyperliquid origin
vault feed. It treats those records as untrusted discovery data: malformed,
closed, zero-TVL, and child-strategy rows are removed; labels are bounded; and
protocol/user sections are ranked without persisting the response. A selected
address is then fetched again through official `vaultDetails`, which remains
the authority for the actionable vault surface.

Installed local sessions receive a separate `w3i_hedge_fund` stdio MCP via
`lib/w3i-hedge-fund-mcp.ts` -> `scripts/w3i-hedge-fund-mcp/server.mjs`. Provider
registration is installation-gated and uses the same per-turn attachment model
as other App Store MCPs across all seven local engines. The server calls only
public read endpoints: the official Hyperliquid Info API for validation/account
readback and an explicitly labeled undocumented stats feed for bulk discovery.
It has no bridge to the product window, wallet provider, key, signing primitive,
or `/exchange` endpoint. Consequently model output cannot authorize or execute
a fund movement: users must open the native app, review the exact operation,
and approve in their wallet, after which the MCP can independently read public
state.

### Web3Intelligence Earning Dashboard W3I core-feature boundary

Web3Intelligence Earning Dashboard is a free W3I core feature, not an App Store listing and
not a copy of the React Native wallet runtime. It has no install step and no
Whop subscription gate. Its call paths are the sidebar launcher
(`renderer.navigationEntries` in `products/w3i/extensions.ts`, rendered by
`components/product-nav/ProductNavigationEntries.tsx`), Settings, first-run
onboarding, or the `sweet_dashboard_open` MCP tool -> the fixed
`sweetWalletDashboard` preload namespace (or the loopback bridge below) ->
`electron/sweet-wallet-dashboard-main.js` -> the host-owned
`/sweet-wallet-dashboard` page. The dedicated window has a private Chromium
partition, no preload of its own, Node disabled, sandbox/context isolation/web
security enabled, all page permissions denied, same-W3I-origin top-frame
navigation only, and OS-browser handling for external popups.

Signed-out authentication follows page -> auth-status route -> owner-only
provider-bound one-time launch ticket -> OS browser -> Sweet-owned HTTPS Google/Apple relay -> Sweet
session creation -> encrypted HTTP-loopback callback -> `me` validation ->
owner-only Sweet token persistence -> page polling/reconciliation. Cortex
creates a fresh RSA keypair and state/nonce for each attempt. The private key
stays in the mode-`0600` transient auth record; the relay receives only the
public key, validated loopback callback port, state, nonce, device id, and
bounded app name. Sweet constructs the exact loopback return URI itself, so no
caller-controlled URI crosses the load balancer. Its hosted page uses the
existing Web OAuth client and verifies the
Google token audience, signature, expiry, verified email, and nonce before
creating a Sweet session. It encrypts the session with random AES-256-GCM and
wraps that key with RSA-OAEP-SHA256. The loopback URL therefore contains only
state plus the short-lived authenticated ciphertext. Google identity tokens
and Sweet plaintext tokens never enter a URL, renderer storage, MCP
configuration, or provider transcript. Cortex validates state and timing,
decrypts with its transient private key, validates `me`, and then clears the
attempt. `CORTEX_SWEET_GOOGLE_RELAY_URL` may override the default relay derived
from the fixed Sweet GraphQL origin; it must be HTTPS except for explicit
loopback development. No Google client secret or Desktop-client audience is
stored by Cortex. Unavailable provider controls remain pressable only to
disclose the setup boundary; manual token entry is not a renderer capability.
Apple is enabled for signed-out `sweet` only via `/auth/cortex/apple`; the
Sweet backend handles Apple's HTTPS form callback, verifies identity, rejects
hidden email for this web flow, and returns an encrypted Sweet session to
`/auth/callback/apple` on loopback. W3I holds no Apple `.p8` key or client secret.
`CORTEX_SWEET_APPLE_RELAY_URL` has the same HTTPS/loopback-development override
policy as Google. `auth-types.ts` supplies the client-safe provider/status
contract, `auth-http.ts` shares the no-store/CSP-locked response handling, and
`SweetSignInCard.tsx` owns the extracted provider controls. Its
`useSweetAuthSync.ts` hook owns launch-expiry refresh, focus reconciliation,
and browser polling. `auth-polling.ts` runs an immediate read and 1.5-second
reads for both idle and waiting states, with a ten-second request deadline;
focus aborts and supersedes an older request. Successful verified callbacks
request native focus through the existing authenticated `/open` bridge with a
1.5-second deadline and preserve success if desktop focus is unavailable.
Replaced handoff tickets return to retry instead of
remaining in a false waiting state. Status includes `launchExpiresAt` and
renews only unused tickets within their final minute. The transient record
uses separate launch tickets and an OAuth provider tag; legacy untagged OAuth
records are Google-only. A callback for another provider or old state cannot
consume the current attempt. A valid callback consumes it before asynchronous
identity reconciliation using a `verifying` marker. `verifySweetRelayIdentity`
checks candidate credentials in memory; persistence happens only after identity
validation and a final attempt-id check. `POST /auth/cancel` is same-origin and
attempt-bound, and cannot remove a completed session. External browser closure
is unobservable through `shell.openExternal`: the renderer pauses its spinner
on return focus (or after two minutes), continues reconciliation, and exposes
explicit cancellation while the attempt remains valid for ten minutes. A
renderer generation counter rejects delayed status responses across new clicks,
cancellation, sign-out, and app switches, including before React has rendered
the newer state.

The renderer's top app tabs contain the selectable IDs `sweet`, `sweet_donut`,
`sweet_dopamine`, and `sweet_make`; they are navigation, not
Configuration. While signed out, auth status binds the selected app into the
owner-only launch ticket and the relay-issued JWT claim. While signed in, tab ->
`POST /api/appstore/sweet-wallet-dashboard/app` -> Sweet `refreshToken(app)` ->
target-session persistence -> `me` validation -> renderer reconciliation. A
failed refresh/validation restores the prior app session, and in-flight reads
from the old tab are ignored by the renderer.

An existing `sweet_hyper` session stays readable until the user switches; new
Hyper selection and sign-in are rejected. Invite Friend derives the mobile
share URL from the existing `me.referralCode` in the summary response and
renders its QR locally, without another server route.

The signed-in page's Profit Wallets and Ads Settings editors are app-scoped by
that same active session. Electron mints one owner-only renderer token and
places it in two HttpOnly, Strict cookies whose exact paths are limited to the
profit-wallet and ads routes inside the isolated partition. Both routes
authenticate before parsing PUT JSON. Profit Wallets returns only the active
app plus public EVM/Solana/SUI destinations and calls one fixed
`upsertReferralSwap` mutation while preserving the Whop handler. Ads Settings
returns the mobile model's ordered Wallet Ads and Explorer Ads; a category save
accepts bounded text/HTTPS fields, derives current deletion IDs on the host,
and calls only the matching fixed bulk upsert mutation. The renderer token is
separate from the MCP bridge token, so an installed provider child cannot reuse
renderer-cookie authority or change fee destinations. The MCP bridge has its
own exact active-app ad-management contract: list is read-only, while add/edit
require the literal `UPDATE_SWEET_ADS`, re-read the complete current category,
validate the final ordered collection through the same host normalizer, and call
only the existing fixed bulk upsert. MCP has no delete/reorder/app-switch tool.

The page and MCP both call exact views under
`/api/appstore/sweet-wallet-dashboard/`. Those routes delegate to
`lib/sweet-wallet-dashboard/client.ts`, which is the only module that holds the
fixed Sweet GraphQL documents, provider URLs, fee-vault address, Jupiter
program id, paging bounds, RPC calls, response normalization, and single token
refresh retry. The renderer and MCP cannot supply a GraphQL document, provider
URL, RPC method, contract, program, or claim operation. Responses from Sweet,
Relay, ParaSwap, public token lists, managed or overridden EVM/Solana RPCs, Jupiter,
deBridge, and Hyperliquid cross an untrusted external-data boundary.

The server fixes the GraphQL endpoint, validates four selectable app IDs, and derives
referral addresses only from Sweet `referralSettings`. Its default RPC set is generated
from the server-only `CORTEX_SWEET_ALCHEMY_API_KEY` variable or the user's own connected Alchemy key (`electron/alchemy-account-setup.js`; no bundled key). The renderer receives only blank/custom
RPC overrides plus provider/chain metadata, never managed URLs or their API key.
Profit-wallet addresses and ad records bypass the redacted RPC Configuration
contract and are exposed only through dedicated validated active-app routes;
they are Sweet-owned settings and are not stored as Cortex configuration.

`<CORTEX_PROJECT_DIR>/sweet-wallet-dashboard/` owns the owner-only `auth.json`
app/access/refresh session, RPC-only schema-v2 `config.json`, MCP bridge token,
renderer route token, stable random desktop device id, and short-lived OAuth
session/result.
The MCP process receives only the loopback route and bridge token; the host
route reads and applies Sweet credentials. It exposes six read tools plus
active-app ad list/add/edit, with mutation acknowledgement and no caller-supplied
app, endpoint, ids for creation, deletion list, GraphQL document, or token.
`sweet_dashboard_open` is the one tool that reaches Electron: the MCP route
calls a loopback bridge (`electron/sweet-wallet-dashboard-bridge.js`, URL and
bearer token in `ELECTRON_SWEET_DASHBOARD_BRIDGE_URL`/`_TOKEN`, inherited by the
Next server) with two verbs: `POST /open`, and `POST /sign-in`, used by
`sweet_dashboard_sign_in` after the agent asks the user to choose Google or
Apple. `/sign-in` accepts only a host-issued
`/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=…` path. Electron
shows the dashboard and hands that path to the system browser, exactly as the
page's "Continue with Google" link does. Apple returns `available:false` with
its reason until Sweet's Apple relay exists. The bridge carries no credentials
and cannot drive the page. `persist:sweet-wallet-dashboard` owns
only isolated browser storage/cache. Reset (Settings, native confirmation)
closes the window, clears that partition, and removes dashboard state; it does
not undo profit-wallet changes already saved to Sweet. No dashboard operation
signs, claims, submits a transaction, or changes provider/on-chain funds.

All seven local engines attach `sweet_wallet_dashboard` to every W3I session
(`ACTIVE_PRODUCT_ID === 'w3i'`); Cortex builds never attach it. Codex/Meta and
Local include its spec in the app-server pool key. Claude receives the same stdio server in its merged MCP config;
Antigravity and Grok temporarily merge/restore their private config files, and
Kimi receives the equivalent ACP stdio descriptor.

First-run onboarding (`components/sweet-onboarding/`) offers the dashboard once
per W3I data directory (`<userData>/sweet-onboarding.json`, owned by
`electron/sweet-onboarding-main.js`) unless Sweet is already signed in, and only
after the notification-permission dialog has closed. **Chat by text** opens an
agent draft and auto-sends a localized guide prompt; **J.A.R.V.I.S** opens the
draft and hands the composer a one-shot `LiveVoiceRequest`
(`components/chat/composer/useLiveVoiceRequest.ts`) that starts Live voice with
the Jarvis persona and appends the opening line once the call connects. The
popup reads Claude/Codex CLI sign-in state
(`components/sweet-onboarding/useAgentLogins.ts`) before any click.
`pickOnboardingProvider` decides which provider runs the guide. Jarvis always
needs Codex, because Live voice speaks through Codex realtime. Text uses the
selected provider when it is signed in, otherwise whichever of Claude/Codex is.
If the required provider is missing, a **connect** step says so and offers
"Sign in to Claude" / "Sign in to Codex" (Codex only for Jarvis, plus "chat by
text instead"). Choosing one switches the workspace to that provider. Like the
Council handoff, the titled draft opens only after the provider reset has run.
The draft's own `ClaudeCliLoginCard`/`CodexCliLoginCard` then starts through
`ProviderAuthCard`'s `autoStartLogin`, exactly as pressing its button would. The
guide continues once the draft can send and the target CLI is confirmed signed
in. Voice asks for a fresh click when the original gesture is too old for an
AudioContext. While the guide runs, the
renderer polls the side-effect-free `auth/signed-in` probe; on sign-in it sends
the follow-up turn to the onboarding chat (text) or appends it to the live call
(voice), so the assistant continues with the summary and the ads walkthrough.

### Web3 Accountant App Store boundary

Web3 Accountant is a hosted `native-app` backed by and reviewed against private upstream
`dopamineapp/report-web` commit
`3ff254bbd26a35bd7294e69de62a5668f8e257f5`; Cortex does not vendor or modify
that private source. Its desktop call path is Store card -> fixed `reportWeb`
preload namespace -> no-argument, sender-checked, subscription-gated IPC ->
`electron/report-web-main.js` -> the fixed
`https://report-web-mu.vercel.app/` origin. The dedicated BrowserWindow uses
`persist:report-web`, no product preload, Node disabled, context isolation,
sandboxing, web security, disabled DevTools, denied page permissions, and
same-origin top-frame navigation. HTTPS popups are denied in-window and handed
to the operating system. The install receipt records the reviewed upstream
commit and is invalidated when Cortex changes that record, but it does not
attest the bytes at the separately mutable hosted deployment.

Installed local sessions receive `web3_accountant` through
`lib/report-web-mcp.ts` -> `scripts/report-web-mcp/server.mjs`. Its only remote
calls are GETs to `/balance-mrl` and `/balance-mrl-sol` on the fixed hosted
origin. The MCP validates EVM/base58 public addresses, an eight-chain EVM
allowlist or Solana mainnet, real UTC dates with a ten-year maximum range, and
a 0-100 transaction-result bound. Redirects are rejected, the upstream JSON
body is capped at 8 MiB, and model-facing normalized output is capped at 24,000
characters. Codex/Meta/Local include the spec in their app-server pool key;
Claude merges it per turn, Antigravity/Grok serialize and restore temporary
provider config, and Kimi receives an ACP stdio descriptor. Neither the native
window nor MCP receives a wallet key or signing/mutation path. Web3 Accountant,
Moralis, Alchemy, Helius, Jupiter, and public-chain responses are untrusted
external-data boundaries.

### Crucix App Store boundary

Crucix follows Store card -> `/api/appstore/install` ->
`lib/crucix-installer.ts` -> pinned upstream checkout. Cortex does not patch the
AGPL checkout; `.env` is the only managed file inside it. A detached
`scripts/crucix-supervisor.js` owns the worker, restart backoff, private PID/log
state, secret-scrubbed environment, and browser-open suppression. The checkout
uses a non-dot-prefixed application-data path because upstream dashboard file
serving rejects paths with dot-prefixed components.

The runtime call path is Crucix loopback HTTP/SSE -> merged `data.newsFeed`
plus direct `data.tg.urgent`, `data.tg.topPosts`, and `data.who` arrays ->
`lib/crucix-bridge.ts` -> URL/hash-deduplicated news point events in
`lib/crucix-events.ts` ->
`lib/crucix-dispatcher.ts` -> ordinary new/resumed local-session routes ->
provider CLI transcript. Direct OSINT ingestion prevents the capped ticker from
crowding Telegram/WHO items out. The first observed combined snapshot is persisted as a
no-fire baseline. Source-health, collector, macro, and count deltas are not
dispatcher inputs. The bridge records the origin of the actual inbound Next
request; the dispatcher never guesses a port. A new subscription has no
conversation until its first new ticker item, which creates a dedicated cwd
under the Crucix workspace and persists the returned slug/session ID for reuse.

`lib/crucix-turn.ts` renders the originating sweep's market snapshot once per
turn (indexes, crypto, commodities, rates/credit, and VIX), followed by bounded,
single-line, fence-sanitized title/post text, identifier-sanitized provenance,
timestamps, and credential-free validated
HTTP(S) URL when available. Complete raw feed objects are bounded,
JSON-serialized, fence-sanitized, and also delivered as runtime memory.
The per-subscription permission mode is sent explicitly to both new and resumed
session routes; unattended approval requests outside Full mode are denied.

## Provider abstraction

`lib/engines/types.ts` defines the `Engine` contract:

- list projects;
- read a persisted conversation;
- run a turn;
- optionally manage native goals;
- optionally expose native context status/compression;
- optionally expose/delete the transcript file.

The seven engine adapters are selected by `lib/engines/index.ts`. Transcript
reading and turn execution are deliberately separate: a provider may run
through app-server or ACP while its UI readback comes from JSONL files. See
`PROVIDERS.md` for the full matrix.

`getEngine()` adds `lib/session-metadata/engine.ts` around the existing installed
app service wrapper. It preserves provider callbacks while capturing private,
write-once directory metadata and supplies metadata-first cwd on resume.
Open with and exact-session/fork lookup share the app/fork → engine metadata →
complete JSONL cwd priority; native Codex Realtime captures separately at its
durable adoption/resume boundary. Transcript storage remains provider-owned.
See [Session metadata](SESSION_METADATA.md).

Remote Claude.ai/ChatGPT/Gemini/Grok.com and Cowork sources do not implement
`Engine`. Their routes and data formats are separate and must not be forced into
local-session semantics such as cwd, permission modes, or Git baselines.

## Signed App Store package boundary

`lib/native-command.ts` resolves Windows npm/npx batch shims to the matching
Node CLI entry without enabling a shell. The shared engine, Dopamine and Chrome
DevTools installers use this argv boundary. Windows app-owned Git repositories disable
autocrlf and select LF locally; this preserves pinned source bytes and later
adapter patches without changing the user's global Git configuration.
Replacement and rollback select `removeInstallTree`, which preserves one-shot
removal on macOS and uses the existing bounded removal helper on Windows for
file-lock retries. The Chrome DevTools qualification child is reaped before its
staging directory is promoted on Windows, with a bounded cleanup deadline. Windows managed shutdown
refuses an unreadable live process identity and waits for the verified PID to
exit before removing files. Crucix and OpenMontage select dedicated native
Windows setup helpers instead of POSIX shell/Makefile commands. Other hosts keep
the existing setup, probe-completion and shutdown paths.
App-owned adapter fixes still require an owner release and registry signature;
a successful local-source test cannot qualify or rewrite a signed package.

Store lifecycle tools are hosted by the existing `cortex` MCP, with schemas in
`scripts/cortex-mcp/appstore-tools.mjs` and a fixed `/api/appstore/mcp` route.
`lib/appstore/lifecycle-{contract,catalog,jobs,service,backend}.ts` owns argument
validation, bounded discovery, process-local operation identity, approval and
existing-installer orchestration. It does not accept a user-supplied endpoint or
replace package verification. The provider receives only its existing turn
capability; native bridge credentials remain inside Next. Script/manifest work
uses `/api/appstore/install`, flag reconciliation uses Settings, and Builder
workspace preparation uses its existing route. Native AI Trader shares a small
`ai-trader-lifecycle.js` controller between renderer IPC and the token-gated host
bridge, preserving dialogs and shutdown/erase order. Ambiguous transport
outcomes cannot be reported as success or automatically retried.

App API 1.4 adds a shared, permission-gated AG-UI transport on each app's
existing private host socket. `lib/appstore/ag-ui/` selects the Cortex
default provider/model/reasoning and reuses the isolated, tool-disabled
Claude/Codex/Grok/Muse/Antigravity inference adapters. Application tools remain requests for
the app to execute; provider credentials and host tools do not cross into it.
`createAppAgUiGateway` is the single permission/bounds/concurrency/timeout/
cancellation/event/error boundary. Host-socket SSE, `llm.complete`, installed
HTML miniapp IPC and AI-icon generation all delegate to it. The miniapp's
launch-private Next route is only a native transport adapter; it adds no model
policy and persists no provider selection. Legacy `llmProvider` state is ignored.
The process-side SDK subpath `@cortex/app-sdk/ag-ui` is version 0.3.0.
The host transport captures its inference runtime when the module loads. Its
socket callbacks survive Next development route recompilations and must not
lazy-import runtime code through an old Webpack module table after HMR.
`getEngine()` returns one stable wrapper per canonical engine which prepares
managed services for installed MCP apps with `llm:invoke` before a turn.
Readiness failures remain app-local and Stop interrupts the wait. See
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md) for Vibe-Trading, its app-owned state and publication status.

Manifest API 1.3 keeps product behavior outside Cortex core. A managed app may
declare an app-owned Settings page and an app-owned window resolver
(`service` + `openPath`), plus subscribed host events. The generic runtime
manager starts one permission-scoped host bridge only when an app declares a
host permission, injects its ephemeral endpoint/token only into those supervised
app services, rotates that generation after a Cortex restart, and stops services
before revoking the bridge on update/uninstall. Permissionless services receive
the ordinary stack environment without an unused socket or token. On Windows,
verified shutdown also reaps helper processes whose command lines remain rooted
inside that app's installed directory before package removal.
`electron/app-surface-main.js` resolves either surface through the generic Next
route and opens a sender-bound sandboxed window; it contains no product IDs or
product lifecycle code.
API 1.13 lets a native launch service declare `activation: "on-demand"`:
installation retains its port and receipt without starting a process. Open
acquires the service and performs its first health check. Other managed
services keep the existing eager behavior.

API 1.17 lets a managed service declare `portAllocation: "host"`. Registry
packages receive a stable 16-port block inside the active product's production
Store range (Cortex `36000–36999`, W3I `38000–38999`); gated local checkouts use
the corresponding development range (`35000–35999` or `37000–37999`). The
product-owned lease survives update and reinstall. Manifests without the field
retain their declared absolute `portRange`, so previously signed packages keep
their original contract. Fresh Postiz, OpenBot, Comp AI CRM, Crucix and
Dopamine installs use deterministic reserved production blocks; an existing
generated environment or saved custom port is preserved rather than moving a
live service without its product's rollback transaction.

Successful turns publish a privacy-minimal `turn.completed` event to subscribed
installed apps. The payload is only event ID/type/time plus the absolute project
cwd. Apps consume the bounded queue through `@cortex/app-sdk`; prompts,
transcripts, provider names and session identities never cross this boundary.

For manifest-driven installs, `/api/appstore/install` resolves a package through
`lib/appstore/package-source.ts`: gated local checkout first, otherwise the
Ed25519-signed hosted registry. `CORTEX_APPSTORE_ENGINE=1` plus a
`CORTEX_APP_SOURCE_<ID>` absolute local checkout is the explicit development
override; registry, integrity, or signature failures never fall back to a
bundled package.
Cortex inspects every registry archive before extraction, permits only regular
files/directories with unique safe paths, and caps the tree at 4,096 entries
and 160 MiB expanded. These bounds admit the reviewed Next standalone product
runtime while still rejecting unbounded archive expansion.
Cortex App API 1.4 adds the `bundled` strategy for a self-contained runtime
already carried by the verified package archive. After staging, the engine
checks every declared `install.bundled.expectedInstalledPaths` entry before it
starts a service. It performs no secondary fetch, package-manager install, or
arbitrary build. Local-checkout staging always excludes the checkout's root
development `node_modules` and every undeclared nested dependency tree. A
self-contained bundled runtime may preserve a nested dependency tree such as
`runtime/node_modules` only when an expected installed path explicitly descends
through it; nested dependencies inside that approved tree are copied as regular
files and then covered by the existing expected-path/package verification.
Existing API 1.3 manifests remain compatible.

The artifact descriptor, size/hash-bound downloader, bounded tar extractor and
their filesystem guards are owned by `lib/appstore/` and
`lib/appstore/engine/`. Artifact extraction disables Electron's ASAR filesystem
interception while writing and validating an app-owned `app.asar`; integrity,
size, hash, path, link and entry-count checks remain unchanged.
The private CapForge repository publishes immutable v2.4.4 with its own
Developer-ID-signed/notarized Electron shell, prebuilt renderer, app-owned
runtime adapter, and deterministic registry package. The live Ed25519-signed
registry pins that private package and manifest by numeric GitHub asset URL,
size, and SHA-256, while `github-source-token` is scoped to only the CapForge
repository. Cortex's built-in registry key verified the live entry; an isolated
production-path run with no source override completed signed-registry package
resolution, private shell/renderer authorization, all 15 artifact installs,
native Open, a real Codex app-MCP call, uninstall, reinstall and cleanup.
The app manifest and server hash are the only CapForge runtime authority. The
app-owned MCP resolves the same active pointer and hash-bound CLI; Core retains
only the compatibility session preference and maps it to the generic installed
app id. There is no legacy card, resolver, provider capability or Core MCP
route.
Before an install, repair, or update replaces `current/`, the generic engine
stops the process-supervised services recorded by the installed manifest and
receipt, then retains the old tree as a rollback candidate while it qualifies
the replacement package, strategy, adapter, and health. This releases the prior
runtime and port before port selection, so an update cannot reuse an old process
while health-checking a newly chosen port. Compose-managed services are also
stopped from the installed contract and restoration is attempted on a caught
replacement failure. Successful restoration leaves the prior state installed,
with the target failure recorded for the Store to display; failed restoration
reports replacement_rollback_failed. This is same-process package rollback:
the engine also records an atomic install journal before each destructive phase.
Startup reconciles an interrupted replacement, tears down a partial Compose
target even for a fresh install, and restores materialized data from its
owner-only backup before retrying. A committed journal is cleaned after package
and data cleanup completes. A recovery failure leaves an explicit error state
and the journal available for retry.
Uninstall likewise uses the installed
manifest/receipt, so a newer caller cannot omit or rename an owned service to
avoid stopping it. Removing the derived app root uses bounded retries for
transient `ENOTEMPTY`/busy filesystem races, such as Finder recreating metadata
while a macOS uninstall is deleting the tree; lifecycle or permission failures
still fail closed.
Before stopping a process-supervised service for replacement or uninstall,
the engine probes its declared health endpoint on the recorded loopback port.
An optional bounded `shutdown` object (`schemaVersion`, `state`, `blocking`,
`recordingCount`) lets an app report active work; blocking activity returns
`service_busy` before SIGTERM, and an unhealthy probe returns
`service_shutdown_probe_failed`. Services that retain the ordinary health
response without activity fields keep the existing stop behavior.
An update or uninstall refusal caused by `service_busy` keeps the installed
manifest, current tree, service receipt, and installed state in place with
`lastError` set to that refusal. App Store Settings and surfaces can therefore
reconnect to the live service so the user can stop active work and retry; the
refused operation still reports an error and never claims success. Rollback
cleanup only stops a target service after replacement has begun, so a target
service id cannot signal the still-running old service during a pre-stop
refusal.
Every manifest must also declare `surfaces.settings`: `false` means the product
has no Settings page; an `{ entry, title, service }` object names a bounded HTML
document and its app-owned control service. Cortex starts that declared service
and redirects the Settings surface to its loopback origin. The package owns the
UI and its lifecycle/config actions;
Cortex retains validation, persistent state, and lifecycle authority.
When the App Store catalog opens, remote app cards make one disk-only update
read and derive installed state from the settled package receipt. A verified
registry app therefore stays installed after relaunch even when the older
`installedProducts` UI setting is absent or stale; network release checks still
need an explicit user action.
Legacy Builder, Dopamine, Crucix and Call Assistant use the same fail-closed
principle with their existing product-owned evidence rather than a generic
manifest receipt. `lib/appstore/legacy-install-evidence.ts` reconciles their
settings flags for the server-rendered page, `/api/status`, lifecycle MCP and
feature gates. The raw setting remains installer-owned and is not rewritten by
a read. Builder setup alone may temporarily use its provisional flag while it
creates the workspace; ordinary Builder routes and MCP attachment require the
finished checkout. Call Assistant likewise requires the installed guard on
macOS or the bounded setup receipt on Windows before either Next or Electron
applies its call grants.
`lib/appstore/registry.ts` bounds registry/archive bytes, restricts redirects to
signed hosts, verifies exact SHA-256 values and manifest identity/API range,
rejects links and unsafe tar paths, and promotes the package into a content-
addressed cache before the generic engine stages it. Installed state records
the trust source and signed archive receipt; runtime/MCP discovery remains
disk-only. A new registry-backed app therefore changes its app repository and
the signed registry data reviewed/deployed from the `thisiscortex` repository,
not Cortex core.

App API 1.18 adds an opt-in branch for unusually large or sensitive MCP
catalogs. A `surfaces.mcp` entry may declare `activation:"session"`, an explicit
local-provider allowlist, and bounded startup/tool timeouts. The installed
manifest remains the registry; the host intersects it with the server-owned
session setting before `installedAppMcpSpecs()` returns a spawn spec. Omitted
fields retain the existing installed/all-provider/no-timeout-override behavior.
REA originally introduced this branch. Current REA and Minecraft Market
packages use installed activation so a newly created supported local session
receives their guarded tools immediately after installation; other large or
sensitive apps may still use the explicit session activation contract.
The app shim starts the exact npm package from `current/node_modules`, uses
compact advertised input schemas, and never runs REA's global client setup.
The app proxy exposes the complete pinned upstream schemas and four dependency
management tools without globally requiring Android dependencies. The install
adapter checks bootstrap/catalog readiness; a supervised upstream worker starts
lazily. An operation-specific guard resolves dependencies before dispatch,
and the agent prepares an authorized task, polls its install job and continues.
Pinned runtimes/tools live under app `data/`, with component probes, digest
validation, atomic promotion and per-dependency process locks. The manager can
install JDK/JADX/Apktool, Python, ADB, Chromium, Ghidra, WABT and Frida on
qualified hosts; Linux-x64 pwntools has a locked wheel recipe. Paid engine
entitlements and unsupported OS/tool combinations remain explicit blockers.
The worker receives verified paths without changing global machine settings.
It is refreshed only after owned analyses/debug sessions are safely closed.
Before an environment-driven refresh, the proxy checkpoints complete Evidence
records and Unknown revisions. A candidate worker imports and re-exports them;
canonical digests, counts and identities must agree before the old worker is
retired. Failed restoration retains the old worker and private checkpoint.
App API 1.20 carries host turn permission mode; Plan or missing mode cannot
prepare installs. Live session/install leases refuse package removal instead
of orphaning owned work; stale owners are reported as interrupted.
For Codex, explicitly enabled session MCP specs are marked required. The
app-server adapter waits for each matching `mcpServer/startupStatus/updated`
`ready` notification before `turn/start`, fails closed on `failed` or the
manifest timeout, records the app-owned diagnostic, and bypasses the shared
Codex daemon because its process-level MCP configuration cannot be changed per
turn. The same required-spec branch enables app-server Code Mode before process
startup; this is the model-facing nested/deferred transport for catalogs too
large to fit the initial direct tool list.

API 1.4 optionally declares `lifecycle.beforeRemove`, an install-relative Node
entry invoked from the installed package before uninstall or replacement. The
bounded child receives only app paths, remove reason and minimal runtime env,
not a host token or inherited credentials. Failure preserves the old tree for
retry. Install/repair uses the previous manifest; uninstall rereads the installed
manifest so a newer registry manifest cannot omit cleanup. No lifecycle field
means the previous behavior. `engine/removal.ts` owns execution; the app owns
its external-file receipts and cleanup policy. This is not an OS sandbox.

`package-only` is the no-second-origin strategy. After the signed archive (or
explicit local checkout) is staged into `current/`, the engine performs no
source fetch, package-manager install, container start, or artifact download.
The app may still declare the ordinary no-stdin/no-host-token adapter to verify
its packaged catalog before MCP or guide discovery is enabled. This is the
correct boundary for redistributable skill and asset packs that must exclude
other content from a broader upstream repository.

App API 1.9 background-browser access keeps process ownership in Electron.
The installed MCP receives the same per-app host socket/token used by other host
capabilities; the host bridge maps `browser.background` to a fixed private
Electron action. Electron creates a `WebContentsView` page with
`active:false, background:true` in the existing persistent Internal Browser
partition, keyed by host-injected app ID plus the app's bounded session key.
Those pages never become the visible fallback tab. The fixed extraction script
returns bounded text/link metadata, while session cookies and the bridge token
remain in Electron/Next. Host-bridge close releases that app's hidden pages.
In Electron development the launcher reserves the Internal Browser loopback port
before either child starts and gives both children the exact URL/port, so a
concurrent Cortex/W3I launch cannot make Next call another product's bridge.

API 1.10 adds a separate `browser:interact` grant and
`browser.backgroundClick` method. The generic native helper
`electron/app-background-interaction.js` targets only a uniquely named non-form
button on an existing app-owned page after an exact-URL check. Website-specific
labels and contact extraction remain in the owning app adapter.

API 1.11 adds `browser:site-bridge` / `browser.siteBridge`. Next
(`lib/appstore/host-bridge/site-bridge.ts`) owns the trust decision: it takes
the origin and script only from the installed, verified package and forwards
them with the injected app ID over the private `app-site-bridge` action.
Electron (`electron/app-site-bridge-main.js`) owns tab selection and evaluation
in the persistent Internal Browser session — user tabs of that origin only,
never app-owned background pages — and returns bounded JSON. Site-specific
operations, confirmations and limits stay in the owning app.

A package whose release assets are not world-readable carries
`archive.authorization` inside that signed entry: scheme `github-source-token`
plus the `app_id` Cortex presents to `${SHOP_WEBSITE_URL}/api/github/source-token`,
the same short-lived installation-token boundary Cortex Builder uses. Because
the field is signed, no download server can demand a credential and no local
setting can redirect one to another app's id. Windows retains the token across
the first permanent GitHub repository-transfer redirect only when an HTTPS
`api.github.com/repos/.../releases/assets/<id>` request moves to the same
origin's numeric `/repositories/.../releases/assets/<id>` for that exact asset.
Queries, other paths/assets, later redirects and storage hosts drop it.
macOS keeps the original first-hop-only behavior. The release object store
never sees the credential. A missing entitlement
fails the install as an authorization error rather than being treated as
"registry unavailable", which would silently install bundled content instead.

The private `w3i-auction` repository publishes the complete API 1.4 package and
its proposed registry/listing records, but desktop support alone does not make
the product discoverable. Production activation additionally requires the
hosted `thisiscortex` deployment to sign and publish those records and map the
fixed `w3i-auction` app id to its repository for source-token issuance.

The private `w3i-one-tap-sell` repository uses the same immutable private-
release boundary with repository id `1351987545` and fixed asset
`w3i-one-tap-sell.tar.gz`. Its proposed listing and registry records are not
production authority until the historical Alchemy credential is rotated,
licensing is explicitly authorized, a verified immutable release is published,
and the hosted deployment signs the records and maps the exact app id to that
repository for source-token issuance.

### Retired bundled add-on: Travel Flights

Travel Flights used to ship as `addons/travel-flights` inside Cortex with a
legacy script installer that ran `npm install` in that folder — inside the
signed `Cortex.app` in a packaged build. Each Cortex update replaced the bundle
and its `node_modules` with it while `installedProducts['travel-flights']`
survived, so the Store said Installed and no turn received the MCP; Playwright's
Chromium was never downloaded at all. It is now the manifest app
`thisiscortex/cortex-app-travel-flights` (`package-only` + install adapter, MCP
name `travel-flights`), discovered like any other installed app through
`installedAppMcpSpecs()`; core has no Travel Flights wiring left.

Existing installs move over without a click. `GET /api/settings`, which every
UI launch performs, calls `startLegacyTravelFlightsMigration()`
(`lib/appstore/legacy-travel-flights.ts`). With the legacy flag set and no
engine install, it checks the entitlement, resolves the signed registry package
and runs the Store's own engine install in the shared operation slot, so an
open card shows progress and a concurrent Install is refused rather than raced.
Success leaves the engine-owned flag; failure clears the legacy flag and keeps
a `pending` marker for a retry on a later launch (five attempts). A missing
subscription or an incompatible package is `needs_user`: the Store's normal
Install flow, with its own messaging, takes over. Because it resolves from the
registry, the package must be published before a Cortex build without the
bundled add-on is released.

## Hosted App Store entitlement boundary

The desktop app never calls Whop directly and contains no Whop product, company,
plan, or API-key credential. `lib/appstore-subscription.ts` stores the
receipt-resolved Whop software license key in owner-only local state and calls
`${SHOP_WEBSITE_URL}/api/appstore/subscription` (default
`https://www.thisiscortex.com`). The hosted `thisiscortex` deployment creates a
checkout configuration with a Cortex completion redirect. After payment, the
local backend forwards the callback receipt ID; hosted code resolves the Whop
payment's membership, validates its product and access, and returns its
`license_key` only to that backend. Later status checks retrieve the membership
directly by that key and return renewal/access-end time. Opening the Store drawer
starts one forced status check and withholds cached active presentation and
renderer action reuse until it settles. A definitive invalid or wrong-product
key clears a recent active process verdict; transport failure remains distinct
but cannot grant through renderer storage. Hosted Cortex status and receipt
validation resolve product/company identity independently of checkout-plan
availability, while checkout alone requires the configured purchasable plan.
Checkout, receipt, status, and GitHub source-token requests all stamp the
running `ACTIVE_PRODUCT_ID` as `productType`. The hosted service selects its
separate W3I or Cortex Whop credentials and existing plan; browser input and
App Store app IDs cannot switch billing identity. W3I plan ambiguity or missing
configuration fails closed without falling back to Cortex.
For purchase recovery, `electron/whop-purchase-restore.js` checks the active
Browser partition's live root-scoped secure/HttpOnly access and UID cookies
before navigation. It opens Whop login when they are absent/expired, subscribes
to that same session's cookie events and polls every second, then returns the
owned page to its fixed product-specific license target. Each attempt has one
opaque id and page; late reads/cancellations cannot redirect a replacement
attempt. Page destruction, unrelated navigation, Browser Stop/data-clear, bridge
shutdown and timeout release listeners/timers. `components/appstore/
useWhopPurchaseRestore.ts` owns the formerly root-owned pending/capture refs,
private snapshot suppression and unmount/hide cancellation; the coordinator
keeps checkout receipt handling and cross-feature wiring. The cookie predicate
is a navigation hint, never a paid-entitlement decision.

After that preflight, W3I Browser opens Whop's fixed app launcher, pinned to
the active product's Software-app page, in its existing product-specific
persistent partition. A fixed
Electron helper accepts only `cortex` or `w3i`, only runs on that product's exact
`software.apps.whop.com` experience path, and supplies its own selectors and
product labels. It reads or copies license-key fields and returns bounded
candidate values. `SessionsApp.tsx` intercepts these snapshots before adding the page to
chat context and sends candidates to local `/api/appstore/subscription` action
`license`. The local backend adds the active `productType`, validates each key
through the hosted subscription service, and atomically persists only a valid
status/key pair. This path has no OAuth/PKCE, hosted restore endpoint, signed
claim, local verifier state, Redis, or restore-specific secret. Candidate keys
cross transient renderer memory during this fixed flow but are never stored in
renderer state, transcript, browser context, or logs.
Local flag and script installers force a fresh hosted check and fail closed on
inactive, expired, malformed, or unreachable entitlement responses. The
same rule applies to opening an installed paid product: Next launch routes
validate before starting local services, while native Accountant, Crucix, and
AI Trader IPC handlers call the Next subscription route before showing or
focusing their windows. The renderer's cached state is only a paywall UX
optimization and cannot grant install or Open access.

The hosted `thisiscortex` deployment also owns the GitHub App ID, installation
ID, app-to-repository mapping in `data/listings.json`, and private key. Its
source-token route repeats the active-license check, resolves the caller's
allowlisted `app_id` to the server-owned repository ID, creates a short-lived
RS256 GitHub App JWT, and asks GitHub for a fresh installation token scoped to
that single repository and `Contents: read`. It never accepts a repository ID
from the client, sends no GitHub secret to browser code, sets no-store response
headers, retains no token cache, and maps upstream failures to bounded safe
errors.

On Windows, `lib/callbot-installer.ts` instead runs an in-process task from
`lib/callbot-windows.ts` against the same repository: newest release carrying
`CallBot-Setup.exe` plus `callbot-release-windows-x64.json`, the same exact
manifest rules for target `win32-x64`, a streamed size/SHA-256 check, then the
per-user NSIS installer run silently into `%LOCALAPPDATA%\Programs\CallBot`.

`lib/callbot-updates.ts` adapts CallBot's separate release channel to the shared
App Store update status contract. Disk-only reads use the installed app's
`resources/app/package.json` (Windows) or `Contents/Resources/app/package.json`
(macOS), plus a channel-keyed cache. Only explicit checks and update requests
reach GitHub; draft/prerelease or platform-incomplete releases are excluded.
The selected Builder channel stays owner/tag/identity pinned. The lifecycle
route handles CallBot updates before signed-registry resolution and after the
subscription gate, rechecks the release and passes its exact tag to the existing
checksum/native-payload installer. It verifies the installed version afterwards.
macOS replacement stages app and HAL driver on their destination volumes,
retains old bundles until both moves succeed, and rolls both back on failure.
This is an ordinary failure rollback; a hard process kill or power loss during
replacement can leave backups requiring recovery. Windows reuses NSIS upgrade
behavior. Neither update removes the app's external userData directory. Prebuilt
CallBot installation/update does not require Xcode.

Callbot installation no longer crosses the hosted source-token boundary. After
the normal subscription gate, `/api/appstore/install` delegates to
`lib/callbot-installer.ts`, which runs Cortex's packaged `callbot-install.sh`
against fixed `thisiscortex/callbot-dist`. The script picks the manifest for the
Mac's hardware (`callbot-release.json`/`CallBot-arm64.zip` on Apple Silicon,
`callbot-release-x64.json`/`CallBot-x64.zip` on Intel, detected with
`hw.optional.arm64` so Rosetta cannot mislead it), resolves a release tag,
validates the exact manifest schema and prebuilt qualification, downloads the
declared app archive, and checks byte count, SHA-256, bundle identity, and the
matching-architecture app/helper/driver payload before writing `/Applications/CallBot.app` and
the packaged HAL driver. The credential-free channel intentionally has no
Developer ID or notarization requirement; quarantine is removed only after all
release checks pass. Source, a GitHub credential, npm, Swift, `xcrun`, and Xcode
never enter the end-user install child. The separate explicit Builder channel remains
owner/repository/tag pinned and accepts only the collision-safe development
identity; it cannot satisfy the fixed official prebuilt policy.

For pre-release testing on a developer Mac, start Cortex with
`CALLBOT_LOCAL_RELEASE_DIR=/absolute/dir`, where the directory holds the
manifest and archive produced by the CallBot repository's release packaging
(`scripts/package-macos-release-assets.js`). The installer then copies the
manifest and archive from that directory instead of downloading them, takes the
repository/tag from the local manifest, and runs every other check unchanged:
schema, qualification, app identity, size, SHA-256, and native payload. The
variable is inherited from Cortex's environment only; no UI sets it.

## Electron ownership

### Encrypted local chat lock

Electron main is the PIN/Touch ID key broker and focus/timeout owner.
`electron/chat-lock-main.js` keeps the device secret and biometric/recovery/PIN
attempt envelopes under the active product `userData/chat-lock/`, validates the
workspace top-frame IPC sender and calls only the bearer-authenticated private
Next route. The renderer never receives the device secret, private RSA key or
generation DEK. Development pre-seeds the launch bearer before its older Next
sibling starts; packaged Electron injects it into the managed Next child. Every
provider subprocess scrub removes the chat-lock bearer.

Next owns `lib/chat-lock/`: policy lookup, canonical artifact resolution,
streaming authenticated containers, encrypted manifests, read leases and
materialize/reseal transactions. The provider file exists in plaintext only
while a protected provider turn needs it or after explicit Remove lock.
The Electron broker keeps the existing RSA-3072 and scrypt parameters but uses
their asynchronous APIs so PIN work does not block main-process rendering or
IPC. A seal removes Memory records and then prunes attributable Knowledge Graph
source/entity contributions under the graph lock. New full and incremental
graph writes persist exact per-document contribution ledgers; legacy, edited or
corrupt notes fall back to a full graph rebuild before lock completion.
Normal quit asks Next to seal. Each unlocked policy also starts a detached,
public-key-only guardian from `electron/chat-lock-guardian.js`; if Electron main
dies, it waits for stable canonical files, seals them into a raw recovery
generation and removes plaintext without possessing the PIN/private key. A
`safeStorage` recovery descriptor lets the next launch repair that generation
before the workspace window is created. Physical packaging/Windows Job Object
survival remains a qualification gate. FileVault/BitLocker remains the sudden
power-loss boundary.

`electron/main.js` is the composition root. It should delegate substantial
subsystems to controllers:

- `electron/internal-browser-main.js`: browser tabs/views, diagnostics,
  context, recording/replay, extensions, wallet, popups, and bridge HTTP server.
  Its macOS full-screen extension action popups and sign-in popups are
  independent, non-fullscreenable floating windows; parenting them to the
  full-screen workspace (or letting them take their own full-screen Space) can
  leave its Space black after the popup closes.
- `electron/web-conversation-main.js`: fixed-host Gemini/Grok.com list, read,
  and existing-thread text-send requests through the native browser session.
  Gemini reads and sends use `Session.fetch`; the send form is constructed from
  Electron-only bootstrap values and canonical parent IDs without opening a
  Gemini page. Grok uses a fixed isolated-world same-
origin fetch. Responses are minimized before loopback and no arbitrary
fetch/eval API is exposed. Grok private requests are excluded from retained
browser diagnostic body capture. Their partition-sharing transport pages are
background-only and cannot replace the user's visible Browser tab.
- `electron/terminal-main.js`: PTY lifecycle and renderer events.
- `electron/computer-control-main.js`: loopback action proxy and Electron-side
  macro controller.
- `electron/native-automation-main.js`: persisted recurrence timers,
  wake/relaunch recovery, existing-session dispatch for manually attached
  schedules, and fresh-session dispatch for provider tool-created automations. It
  advances an occurrence before dispatch to prevent duplicate sends after a
  crash and watches the shared store for server-side tool mutations.
- `electron/task-notification-main.js`,
  `electron/task-notification-permission-main.js`, and
  `electron/task-notification-preferences-main.js`: own the metadata-only
  notification feed, focused in-app versus native routing, install/update OS
  permission state, and owner-only delivery/kind/sound preferences.
  The main process polls the feed every 3 s, also while every window is in the
  background, so idle windows do not keep the local Next server busy.
  The explicit Allow button calls a sender-checked native request. Chromium
  permission is only a derived security policy; it is never proof of OS consent.
  macOS uses the in-process Node-API adapter in
  `native/notification-permission/` to query/request UserNotifications under
  Cortex's own bundle identity. Passive checks never call Electron 42's
  `Notification.isSupported()`, whose macOS presenter requests authorization.
  Windows repairs a packaged app's own per-user Start Menu AUMID through
  `electron/windows-notification-shortcut.js` and registers its display name
  under HKCU `Software/Classes/AppUserModelId/<appId>`. WinRT cannot read an
  identity-less desktop app's setting before its first toast. Only an explicit
  Allow may recover `ERROR_NOT_FOUND` (`0x80070490`) by sending a popup-suppressed,
  silent, fixed-content probe, removing it immediately, then reading the real
  setting. Startup/delivery status checks never send that probe. All four SDK
  denial values stay denied and other errors stay unknown; neither registration
  nor Allow writes Windows notification preferences or Group Policy.
  Linux has no
  per-app authorization API and requires explicit Cortex consent. The default
  focused policy preserves exact-target suppression and sends other-session
  events to the visible focused workspace renderer as localized fixed-kind
  toasts. A focused popup/HUD uses native delivery so the alert cannot be lost
  behind a hidden/minimized workspace. Settings may suppress all
  focused events or include the same session, choose system presentation, gate
  each event kind, and choose bundled or opaque-id custom audio. Native
  notifications are silent; the renderer plays the selected sound once for
  either delivery path, while native permission is read lazily once per batch.
  In-app IPC carries the validated workspace label plus kind/provider data,
  never preformatted copy. Per-event delivery failures are consumed and the
  batch cursor advances, preventing already-presented events from replaying.
- `electron/chat-popup-main.js`: maps regular framed, sandboxed popup windows
  by canonical `provider + slug + sessionId`. Its own preload exposes
  ready/close/attention lifecycle methods and a narrow shared-composer bridge
  (dictation and macro permission, reveal, HTML preview); it neither hides the
  main workspace nor shares
  Chat HUD's always-on-top, capture, draft, or Computer policy. Popup close only
  drops that renderer and never Stops its provider owner.
- `electron/preload.js`: narrow, context-isolated renderer API.
- `electron/browser-preload.js`: inspected-element, console, click, and scroll
  events from embedded pages.
- macro HUD files: always-on-top record/replay status UI.
- `electron/pet-main.js`: singleton system-global desktop-pet window,
  multi-display position/edge-snap persistence, global-cursor feed,
  click-through arbitration, a bounded poll of the metadata-only
  `/api/session/running` snapshot, content-aware window resizing, and the
  `desktop-pet:*` IPC namespace. `electron/pet-context-menu.js` attaches the
  native Close Pet menu to that window and routes it through the existing
  persisted enabled setting; it explicitly dismisses native menus before
  capture or coordinate actions, including clicks outside the pet bounds. Its
  restricted `electron/pet-preload.js` exposes only readiness, pointer hit and
  press-drag requests, a no-argument workspace-recovery request, and
  display-only state events. Electron independently validates the pet top-frame
  sender, reads the global cursor itself, and owns both pet geometry and
  workspace recovery; the pet never receives the workspace preload. The Next
  active-turn registry remains the lifecycle owner. `app/page.tsx` routes
  `?cortexWindow=pet` to `components/pets/DesktopPetWindow.tsx` before the
  workspace mounts, so this renderer owns no provider, filesystem, browser,
  terminal, wallet, voice, or automation capability.
- `electron/main-window-recovery.js`: serialized restore-or-create helper for
  the main Cortex workspace. It restores minimized/hidden windows and prevents
  a Dock activation and a pet press from creating duplicate windows.
- `electron/desktop-overlay-arbitration.js`: composes Chat HUD and desktop-pet
  capture/click safety behind `computer-control-main.js`'s legacy arbitration
  option. Capture hides/restores all visible overlays; an absolute pointer
  action relocates every overlay covering the target and restores in reverse
  order, failing closed if any cannot move safely.
- `electron/chat-hud-main.js` (behind `CORTEX_CHAT_HUD`, plans/cortex-chat-hud):
  a second, same-origin renderer for an existing local session's chat surface
  or a provider-only new-session draft that adopts its durable identity after
  the first turn.
  The Next server remains the durable turn/session owner; this controller owns
  only the HUD `BrowserWindow`, its restricted preload
  (`electron/chat-hud-preload.js`), geometry, and the `chat-hud:*` IPC
  namespace. Hiding the main window to show the HUD is routed through
  `electron/attached-view-coordinator.js` rather than an unconditional
  `mainWindow.hide()`, so attached `WebContentsView` surfaces (internal
  browser, HTML preview, AI Trader) don't strand above it. A process-memory
  live-turn broker (`lib/live-turn-broker.ts`, `app/api/session/live-turn/route.ts`)
  lets this second renderer observe the one owner-held NDJSON turn instead of
  starting a second normal POST.
- `electron/chat-popup-main.js` uses the same bounded live-turn broker/reducer
  primitives for a durable local session, but has a separate one-window-per-
  identity policy, regular native chrome, and independent lifecycle. The popup
  renderer mounts `ChatPopupShell`, never `SessionsApp`; it discovers idle peer
  turns, follows a peer's one owner-held NDJSON stream, and returns to discovery
  after terminal reconciliation. Session/provider controls live in
  `usePopupControls`/`PopupComposerActions`; attachment upload precedes the
  existing session POST. `useSessionApprovalSync` reads the process-owned live
  registry for both workspace and popup, including after replay gaps, without
  taking provider ownership or consuming the Live voice approval owner.
- `electron/project-open-with.js` owns the workspace-only app allowlist,
  installed-app detection and fixed-argv directory launch. The project submenu
  resolves provider cwd before calling this bridge; it stores no preference.

Electron has `contextIsolation: true` and renderer Node integration disabled.
Do not bypass the preload boundary by enabling renderer Node access.

Native scheduled turns follow `ChatView` -> `window.claudeSessions.automations`
-> Electron main -> `POST /api/session/[slug]/[sessionId]` -> the selected local
engine. Electron starts the scheduler only after the local Next server is ready.
Timers are process-local, persisted state is authoritative, and startup/resume
reconciliation runs at most one overdue occurrence per task.

Interactive typed turns publish a bounded metadata-only notification edge to
`lib/session-completion-feed.ts`: one final success after a whole `/goal`
request, plus validated approval and shared question-approval edges when they
occur. `cortex_context.ask_user_question` posts its route-scoped turn identity
to `/api/questions/request`, which reuses the approval registry and emits an
`approval` event with `kind: 'question'`; valid legacy `AskUserQuestion` tool
events remain observed as a compatibility edge. It survives renderer disconnect
and excludes native automation; other existing notification owners remain
outside the feed. Electron baselines at launch. Native presentation requires
current OS authorization plus app consent, while focused in-app presentation
does not depend on the OS showing a frontmost-app banner. OS Do Not
Disturb/Focus remains authoritative for native presentation. Custom audio is
copied into Electron `userData` and served only through a restricted opaque-id
protocol; no selected source path crosses preload IPC.

`electron/task-notification-activation.js` focuses an existing pending owner
without closing the HUD or navigating a different main session. When no durable
owner is visible, it opens the regular chat-only observer to reconstruct pending
cards. First-turn notification ids are separate random identifiers, bound to
the live main/HUD sender and adopted to durable identities in a bounded
process-memory map.

The broker's observer-only `user_message` marks the current request's history
boundary, and `turn_finished` ends the outer request after all goal iterations.
The `approval_resolved` event clears peer cards after the registry decision.
Secondary renderers keep one cursor per request, reconcile unseen terminal
snapshots, and replace the current canonical tail instead of appending duplicate
live history. The HUD typed-send hook is owned by `useHudTypedTurn.ts`; popup
history fetching/paging belongs to `usePopupTranscript.ts`.

All typed local turns also register with `lib/live-turn-broker.ts` regardless of
the Chat HUD feature flag. The broker remains bounded process-memory
observability (16 MiB/20,000 envelopes per turn, 64 retained turns, five-minute
terminal tail), not a second owner or transcript store; publish failure and
observer disconnect cannot affect the owner stream.

Conversational Codex/Meta scheduling follows `thread/start.dynamicTools` ->
the provider-branded `codex_app__automation_update` or
`cortex_app__automation_update` -> app-server `item/tool/call` ->
`lib/codex-app-tools.ts` -> `native-automations.json`. Claude, Local LLM,
Antigravity, and Grok use the provider-scoped `cortex_automations` stdio MCP
server -> `native-automations.json`; each provider injects it through its own
CLI/app-server MCP configuration. Electron observes either mutation path and
arms the timer. A due fresh-session task uses `POST /api/session/new` with its
saved cwd/model/reasoning, so every occurrence receives a new rollout instead
of resuming the setup conversation.

## Sidecar processes

The desktop Google Account wizard prepares the user's project in an isolated
Electron console window. Google consent opens in the visible Cortex Internal
Browser and completes through PKCE plus a local callback. Settings closes when
the consent page opens so the embedded browser remains usable. Electron protects a local device key with
`safeStorage` and hands it to its Next utility process on the private parent
channel. The provider MCP is a loopback proxy that receives a host capability,
never the device key or a Google credential. Chat sends require a turn-bound
Cortex permission card showing the full reply and resolved recipient.
The MCP sends its host-owned workspace root beside that capability. Service
modules under `scripts/google-cloud-mcp/` enforce path containment, bounded
Google responses and no-overwrite writes beneath `google-downloads/`. The host
uses a declared per-tool read/write/always-approve policy; send, share and
trash actions always render the resolved operation card.

Gmail Auto-Reply uses Gmail History and sends matched replies via the local
Google grant, or, when the user picks the connector source, reads and replies
through the Gmail connector of their Claude or Codex account (one restricted
provider turn per call, checked afterwards). It keeps a durable processing ledger and addresses replies to
the original sender. The worker stays host-owned because the Google token never
leaves Cortex; the `gmail-auto-reply` App Store add-on (package-only, App API
1.23) gates it and contributes an MCP that calls `gmailAutoReply.status` /
`gmailAutoReply.control` on its host bridge, a first-party compatibility
contract like the messenger session map rather than a general mail permission. Accountant uses the same local grant for Drive, Sheets,
and Docs operations. Model inference receives bounded application data.

Release workflows build the same cross-platform `support.tar.gz` through
`scripts/build-support-bundle.mjs`. It stages tracked `bot/`, `subscriber/`,
launcher and script inputs plus the four required transcript build artifacts;
`scripts/` uses the standalone `shouldCopyScriptAsset` exclusion policy.
Pocket release weights remain separate; the bundled Jarvis clone and Pocket
configuration remain runtime inputs. The generated root `package.json` declares
four Core runtime packages at exact root-lock versions, retains dependency
overrides, and has no dev dependencies
or root postinstall hook. Bun normalizes the reduced lock at build time without
installing modules or running lifecycle scripts; the builder rejects any
changed transitive resolution. `support-runtime.json` inventories entrypoints
and imports and marks installed support directories. A source checkout's
`app/` plus `next.config.mjs` takes precedence over this marker in
`setup.command`; installed support uses `bun install --production
--frozen-lockfile` (npm fallback: `--omit=dev`), while source/postinstall and
unmarked legacy setup retain their previous install/skip behavior. Windows
setup uses the same `scripts/install-support-runtime.mjs` migration. It installs
into a marked sibling stage, checks inventory import resolution stays inside
the staged modules, and only then replaces the generated root `node_modules`.
The stage drops declaration files, standard JS/CSS source maps and the known
fluent-ffmpeg coverage report; runtime code/data/native binaries/licenses remain.
The previous tree is restored on activation failure and reclaimed on success;
stale marked stages and an interrupted rename recover on the next run. Source
checkouts and unmarked legacy directories retain their previous behavior.
Settings, credentials and messenger profiles are outside this migration.
Support setup failure is terminal for the macOS installer. Messenger worker
source, dependencies and browser provisioning remain in their App Store packages
and are not reintroduced into Core's support archive.

### WhatsApp bot

`lib/bot-manager.ts` owns one detached worker/process group per registered
WhatsApp account. Personal keeps the legacy paths; additional account identity,
derived paths and settings are owned by `lib/messengers/whatsapp-accounts.ts`.
Each client owns an isolated WhatsApp Web auth profile. Core owns account-scoped
contact-to-provider mapping writes over private parent IPC. Workers read
account-owned settings plus the shared host-written `sessions.json` and invoke
Claude/Codex only. Private child-process IPC also accepts the
one-shot account-scoped Accountant group-refresh command from
`POST /api/accountant/groups`; the command scans chats through the selected
already-connected client, appends observed group metadata to that account's
`bot.log`, and returns a bounded count to the route. Accountant entitlement can
enable any registered worker. Its company configuration, reminder receipt,
Google metadata and company workspaces are resolved below the selected account
root; only the canonical Accountant skill source is shared.
Stopping is a distinct lifecycle state: the manager keeps each sidecar owned
until it exits, asks it to destroy WhatsApp Web over its private IPC channel,
and prevents a new start while Chromium is closing. The sidecar runs in an
isolated process group; its exit handler terminates any remaining descendants
so a failed shutdown cannot leave the LocalAuth browser profile locked.
Development and packaged Cortex both require an installed runtime; there is no
checkout/provisioned Core bot fallback. `thisiscortex/cortex-messenger-runtime`
owns the clients, worker helpers, Accountant worker compatibility and dependency
locks. Two artifact manifests share a source repo but install separate trees:
Telegram does not include Chromium. WhatsApp ships a pinned browser. Install is
not Start; update/repair/uninstall fence Start and drain the owned process group
before replacing/removing files. Authentication, persona, company workspaces
and sessions stay under the existing state root and survive ordinary uninstall.
Private Cortex capability secrets are filtered from each worker environment;
Claude/Codex retain their existing CLI homes and flags. Provider subprocesses
remain in its supervised worker group. Closing a UI window never stops an
explicitly enabled automation. Bounded contact start/end IPC drives only the
retryable conversation-switch guard; expected-session comparison rejects a late
result after the owner selects another provider session. No transcript text
enters this control path.

`electron/accountant-main.js` owns the optional one-instance, independent
top-level Accountant management window, but not the bot. It loads the ordinary
local `/accountant?accountId=<bounded-id>` Next page in a sandboxed,
context-isolated `BrowserWindow`;
that page uses the existing `/api/bot`, `/api/bot/qr`, and `/api/accountant/*`
contracts. Its account tabs reuse the single window and scope every route read
and write to the selected account. Opening, focusing, or closing this window
cannot create, stop, or
move the sidecar's WhatsApp profile or its Cortex state root.
The sandboxed Accountant preload exposes the existing Google setup controller
(`start/status/show/acknowledge`) and one fixed `openGoogleConsent(url)`.
Electron accepts both only from that window's same-origin top frame, so the
Accountant shows Google connection state and connects inline. The consent URL
must be a Google OAuth URL; Electron focuses the main Cortex workspace and opens
it in that workspace's Internal Browser. The credential vault stays in main.

For non-Claude/Codex WhatsApp turns, the worker never receives a filesystem
path or provider launch configuration. `bot/shared/host-provider.js` sends a
bounded identity/message request over the worker's existing private IPC;
`lib/messengers/provider-broker.ts` re-derives the account, contact/company
workspace, prompt policy and current provider session in the host. The broker
owns timeout/Stop/worker-exit cancellation and publishes the returned session
with the same compare-and-swap fence as other messenger mappings. Provider
adapters are separately qualified and fail closed until enabled; the presence
of the broker alone grants no provider or tool authority.

### Telegram bot

`lib/telegram-bot-manager.ts` starts the installed App Store entry
`current/runtime/bot/telegram/index.js`, a second messenger
sidecar with its own auth, state files, and lifecycle — not a mode of the
WhatsApp workers, whose manager anchors an account-indexed process map on
`globalThis`. It speaks MTProto through `teleproto`, so it launches no
browser and the WhatsApp `SingletonLock` class of problem does not apply; what
replaces it is that one Telegram session allows a single live connection, so an
overlapping start is refused.

Its private child-process IPC carries the stop command and the two-step
verification password, which is used once and never persisted or logged. The
sidecar shares app-owned `bot/shared/` with the WhatsApp bot — settings, mapping IPC,
and the Claude/Codex turn — so provider behaviour has one implementation
rather than two that drift. `bot/accountant/` is not reachable from it.

### Sidecar orphan protection

ChatGPT web sends use a per-request `scripts/codex_send.py` child. Electron
startup and shutdown leave processes from the retired browser daemon and its
Chromium profile alone. Their command-line names do not identify which product
or installation owns a process.

`lib/sidecar-process.ts` is shared by both messenger managers. A detached
sidecar used to survive its app: nothing stopped it when the Next server died,
so it was re-parented to PID 1 and kept answering as the user's own account,
invisible to an app that no longer knew it existed, while a later start would
add a second one on the same login. Three layers close that — the sidecar's own
orphan guard (`bot/shared/orphan-guard.js`), the manager's parent-exit cleanup,
and a pid file reaped on the next start. `FEATURES.md` describes what each
covers. The manager hooks only `exit`, never SIGINT/SIGTERM: installing those
listeners would suppress Node's default termination for the whole server.

### Cortex Reflex subscriber

`lib/subscriber-manager.ts` registers the signed-in account and starts
`subscriber/index.js`. The sidecar listens for Socket.IO `session:resume`
events, serializes work per session, validates provider enablement, resolves the
session cwd, and resumes Claude directly or Codex/Local through the Cortex API.
Codex uses the session route with `permissionMode: default`, preserving the
app-server paginated-thread and writer ownership path. The subscriber does not
start a second Codex CLI writer or retry a failed HTTP turn through the CLI.
The subscriber script is provisioned runtime content, not a Next module. Its
manager resolves `child_process.spawn` from Node at runtime, so development
Turbopack cannot rewrite the worker path to a synthetic `/ROOT/` import. The
web and Electron launchers still remove Turbopack selectors inherited from a
packaged parent, then choose development Turbopack with an explicit CLI flag.

These processes may outlive a renderer navigation, so their managers anchor
process state on `globalThis` to survive Next hot reloads.

### Hosted account registration

The renderer's startup `/api/track` call resolves Claude/Codex emails locally
for the Cortex Reflex UI. `lib/subscriber-manager.ts` then best-effort registers
successful email/provider pairs with the hosted shop endpoint even when the
subscriber toggle is off. This is an external network boundary, not an internal
analytics event sink; its exact behavior is documented in `DATA_AND_STATE.md`.

## Data and state architecture

There are four broad persisted state owners:

- Provider-owned state: Claude, Codex, Antigravity, Grok, and Claude Desktop
  transcript/auth directories under the user's home.
- Cortex mutable state: settings, goals, approvals, uploads, local harness,
  recordings, logs, Knowledge Graph vault, and sidecar state under
  `CORTEX_PROJECT_DIR`.
- Electron user data: the native browser Chromium partition plus bounded
  history/action-recording JSON under `app.getPath('userData')`.
- Cortex extension storage: imported/runtime extension copies under
  `CORTEX_INTERNAL_BROWSER_DIR/extensions`, which can be relocated independently
  from Chromium/browser history state.

AI Trader is a product-scoped Electron app owned by
`electron/ai-trader-main.js`. App Store Open copies the reviewed upstream
`options.html` into `app.getPath('userData')/ai-trader-native-ui/` and loads
it as a normal local file in a dedicated `BrowserWindow`. The established UI
therefore remains a separate page and never uses a `chrome-extension://`
origin. `electron/ai-trader-native-bootstrap.js` maps the page's required
storage/runtime shapes onto sender-bound preload IPC; local state is written
atomically with mode `0600` to
`app.getPath('userData')/ai-trader-native-storage.json`. Reviewed job and chart
history images are written as mode-`0600` files under the mode-`0700`
`app.getPath('userData')/ai-trader-screenshots/` directory; the user never has
to select a filesystem folder.

The reviewed 1.0.148 background bundle is not loaded by Chromium's extension
system. `electron/ai-trader-engine.js` starts it in a dedicated Electron
`utilityProcess` through `electron/ai-trader-engine-process.js`. Startup
checks the pinned manifest version and bundle anchor, injects
`electron/ai-trader-worker-bridge.js` into that exact bundle closure, and then
evaluates it once with Node's default dynamic-import loader so any lazily loaded
reviewed signing/exchange modules still resolve inside the utility VM. The
bridge exposes a fixed dispatcher for exactly the 49
reviewed `Bd` message handlers; it does not reimplement or selectively remove
their trading behavior. Login/logout, exchange sockets, wallet state, job
queues, `START_SCRIPT`, global scheduling, Ask AI/token selection, chart-history
analysis, close/cancel/TP-SL actions, order construction, and the upstream
confidence/leverage/minimum-notional/position/order/recheck/partial-close rules
all continue through the version-pinned code.

The utility process supplies only the host facilities that previously came from
Chrome: storage delegates to the same Electron-owned file, alarms use bounded
Node timers, notifications use Electron notifications, and tab/chart capture
delegates to the pinned TradingView MCP. The two reviewed screenshot-write call
sites delegate to the private Electron screenshot store, and cleanup remains
connected to the reviewed job/cache lifecycle. Recurring scheduler alarms update
the persisted next-run timestamp even when a previous round is still processing
and the overlapping cycle is skipped. The reviewed scheduler's
`getSavedTabs()` seam now returns opaque symbol mappings synthesized from the
saved selection/jobs, while its page-DOM health seam validates that mapping;
the real readiness/error boundary is the following TradingView MCP capture.
AI Trader is excluded from
`ensureExtensionsLoaded()` and generic extension management, so it requests no
browser-tab or tab-capture permission and produces no extension-load warnings.
Storage mutations are routed through the utility engine so the unchanged
`chrome.storage.onChanged` consumers still run. A saved installed login starts
the utility engine and dispatches the reviewed `RELOAD_WEBSOCKET` handler even
when the product window is closed.

`electron/ai-trader-page-bridge.js` keeps the original page layout and
controls. It adds the `LLM source` selector plus raw OHLCV/chart-input controls
near the visible TradingView URL settings in Trade Setting, remounts them after
reviewed React re-renders, and redirects only Chrome-specific chart
opening/capture, screenshot-history persistence, and installation assistance to
Electron. The generated native copy replaces the single Start-page
directory-permission guard plus its history read/delete calls with this fixed
bridge; the reviewed source artifact remains unchanged.
The original `Start Trading`, Ask AI, scheduler, place/close/cancel order, and
settings actions retain their labels and reviewed message dispatch. In API-key
mode the reviewed inference client remains active. In Cortex CLI mode only the
`$n.AI` inference adapter is replaced: trade decisions, quality checks, token
selection, chart ranking, and history analysis call the bounded
`/api/ai-trader/legacy-infer` route, while all downstream schedulers and
deterministic trading/risk rules stay in the reviewed bundle. Provider and model
readiness calls allow 90 seconds, longer than the Electron client's 75-second
probe budget, so a slow CLI probe cannot be cut off by the page bridge.

`electron/tradingview-mcp-client.js` uses the installer-pinned Dopamine
Trading MCP checkout. It calls `tv_health_check`, reuses coordinated Desktop
recovery, assigns available panes, and opens overflow symbols in additional
Desktop tabs. Capture selects each requested chart, consumes a bounded transient
screenshot, converts it to JPEG, deletes the MCP source image, and restores the
available pane view. It captures the complete chart page because the pinned
Desktop build can expose a tiny helper canvas as the first chart-region match.
Each capture waits for the selected chart to render, is serialized across
reviewed jobs, and uses a process/UUID-scoped transient filename so concurrent
requests cannot change the symbol, truncate, or delete one another's source
image. These transport substitutions do not start the Dopamine
trading supervisor and do not change the reviewed AI Trader decision or order
logic.

The retained `/ai-trader` React dashboard and Electron-native
`ai-trader-native-runtime.js` remain available for the authenticated Cortex
session/MCP prepare-confirm path and as a rollback-safe implementation surface;
they are not the App Store Open target. Electron main still owns the memory-only
prepared-plan registry used by the session MCP path. That separate path obtains
a fresh Hyperliquid snapshot, applies deterministic native plan checks, binds a
hashed one-use token, consumes it before submission, and performs readback
without blind retry.

Electron main also owns the memory-only prepared-plan registry. It refreshes
Hyperliquid state, applies deterministic exposure/leverage/geometry/conflict
checks, hashes one-use tokens, binds them to account/network/risk/mode, consumes
before submission, and performs readback without blind retry. The installed
product MCP remains a compatibility path for ordinary sessions, but its
prepare/execute tools delegate to this same native registry rather than owning
tokens or calling execution directly.

Launch-time inference and execution rollback gates are independently enforced
in Electron main. Hyperliquid mainnet is an additional fail-closed gate checked
at connect, prepare, and execute; testnet is the default rollout environment.

`lib/paths.ts` centralizes server-side locations. Electron duplicates a few
paths because the main process is CommonJS and starts before the Next server;
changes must keep both owners aligned. See `DATA_AND_STATE.md`.

Renderer-only appearance/layout state is a fifth owner: theme, dock sizes,
View-menu visibility, browser device/tool layout, and Usage filters live in
Chromium `localStorage`. It is restored at different times depending on
hydration requirements and is not part of `settings.json`.
Mobile Emulator visibility is the exception: its legacy key is reset during
hydration and the pane starts closed every launch, while explicit View/header
toggles still work for the current run.

The desktop pet is an Electron-owned exception to renderer layout state.
`app.getPath('userData')/cortex-pet-state.json` contains only its enabled flag,
size, pointer-following preference, snapped coordinates, and display ID. The
current animation/activity, session context, and metadata-only active-turn
display snapshot remain process-memory only. Next owns the active-turn registry;
Electron owns the polling cadence, validation, geometry, and presentation.

## Trust and safety boundaries

- The app executes local provider CLIs and, in Full permission mode, may grant
  them broad filesystem/shell access. Default and Plan route write/command/tool
  actions through approvals where the provider supports it.
- Computer control and Obsidian are per-session opt-ins. The Computer MCP server
  and the Obsidian skills/sandbox socket access are attached only for selected
  turns.
- Browser pages and extensions are untrusted. Page data crosses into the app
  through sanitized context/diagnostic shapes and context-isolated preloads.
- Native app plugins are allowlisted by product-specific Electron controllers.
  AI Trader's broad host/data/financial effects are disclosed at installation;
  the main renderer can invoke only status/install/open/uninstall. The dedicated
  preload exposes fixed product operations, never either launch token or the
  utility-engine adapter. Internal provider routes and MCP bridge actions use
  separate per-launch tokens. The reviewed page retains the upstream scheduler
  and order behavior and can place real orders when the user configures it to
  trade. The separate Cortex-session MCP path remains stricter: it requires a
  fresh native plan, exact acknowledgement, consume-before-submit, repeated
  risk checks, exchange acknowledgement, and post-submit readback.
- Wallet submission is a two-stage prepare/submit flow with revalidation and
  an explicit popup/policy approval boundary. Never collapse it into an
  arbitrary automatic `eth_sendTransaction` path.
- Web provider auth uses local cookies/tokens and private APIs. Gemini/Grok.com
  list/read/send requests stay in Electron and require a per-launch token on the
  loopback bridge. Send targets and bodies are fixed/bounded, and canonical
  readback confirms completion. Do not expose credentials, bootstrap values, or
  provider-private request values to the renderer or logs.
- Local file-serving routes must keep their allow/containment checks; they are
  not general-purpose arbitrary file servers.
- Loopback bridges bind to `127.0.0.1`. Treat expansion beyond loopback as a
  security-sensitive architecture change.

## Performance boundaries

- Project/session discovery, model catalogs, usage scans, and parsed graph data
  use bounded caches. Invalidate them after writes rather than removing bounds.
- Codex conversation reads support message pagination; the renderer should not
  eagerly render every message in very large rollouts.
- Internal browser diagnostic, history, context, action, extension-log, and
  recording collections are bounded.
- Knowledge Graph full builds bound documents, LLM concurrency, nodes, edges,
  and rendered graph nodes. Incremental turn sync avoids rebuilding the vault.
- Tool payloads and generated diffs are truncated/bounded before UI display.

## Known architecture pressure points

- `SessionsApp.tsx`, `InternalBrowser.tsx`, `app/globals.css`, and
  `electron/internal-browser-main.js` are very large multi-feature files.
  Symbol-level navigation is essential, and new independent concerns should be
  extracted when practical.
- Several local/web APIs are private or CLI-version-dependent. Authentication
  and schema failures must degrade into explicit setup/error UI.
- Some feature matrices are asymmetric: Local cannot steer; Antigravity/Grok do
  not use the central MCP manager; usage covers Claude/Codex/Antigravity but not
  Local/Grok; web sources lack local-agent controls.
- There is no conventional unit-test suite. Focused verification scripts and
  real runtime smoke tests carry much of the regression burden.

## Manifest-app confirmation (App API 1.5)

`lib/appstore/host-bridge/approvals.ts` binds `approvals.request` through the
existing per-app socket and `approvals:request` permission. The app ID comes
from the host grant. `electron/app-approval-main.js` owns a private IPv4 loopback
listener and native Approve once/Cancel dialog; no renderer/API method can
provide the verdict. Request IDs are one-use until expiry. The exact operation
arguments are returned with the verdict. Disconnect, expiry and host shutdown
cancel pending requests; web-only Cortex returns an explicit unavailable error.
The development launcher allocates its port/token before Next and Electron
start; packaged Electron passes its own listener values to Next.

`ELECTRON_APP_APPROVAL_*` stays in desktop/Next. Provider environment filtering,
`lib/appstore/engine/run-command.ts`, and `process-supervisor.ts` remove it before
child execution. Apps receive only their existing permission-scoped host grant.
Fincept's native/controller implementation lives in its sibling repository; see
`APPSTORE_FINANCE_APPS.md`.

### AI Trader payload delivery (App API 1.16)

The reviewed 1.0.148 HTML/JavaScript/media payload is owned by
`thisiscortex/cortex-app-ai-trader`, not packaged in Core. Its manifest is a
`package-only` compatibility addon for the existing native AI Trader app card.
The native window/utility process, 49-handler bridge, TradingView, inference and
financial approvals stay in Core. `electron/ai-trader-package.js` resolves the
installed `appstore/ai-trader/current/runtime/` tree and verifies its bounded
hash inventory before execution. There is no bundled/development/legacy-copy
runtime fallback. The adapter validates unchanged payload bytes before the
engine commits installation; failed replacement uses engine rollback.

On Windows, the Core page bridge uses `input.labels` (or an enclosing label) when relabeling
exchange fields. Searching a shared form ancestor could select the same label
for two inputs and create an unbounded MutationObserver loop. The Chromium
bridge verifier checks distinct labels and that the renderer timer can run.
macOS retains the original container-based lookup. The platform-isolation
Chromium fixture compares that behavior with the frozen pre-fix source.

Existing native install disclosures remain authoritative. Native lifecycle
calls the UI-token/loopback-only `/api/ai-trader/package` endpoint; public
generic installer routes reject this id. Update/repair retain data, require
active trading to be stopped, fence native UI/MCP mutations, close the native
window/socket and await actual utility-process exit before changing files.
Ordinary window close retains the existing background-job behavior. Uninstall
still requires native confirmation and erases native account/settings/history
state. The payload-only route removes package files, never native userData.
Legacy native markers without a package produce Install/Repair guidance while
retaining their data. Core paths are wired from the active Cortex data root,
not Electron userData; the two state owners remain distinct.

The native browser retains Electron's original user-agent, including the
runtime/app product tokens, for the browser partition and federated popups.
`electron/internal-browser-main.js` does not rewrite the application's
user-agent fallback. Stripping the tokens into a stock-Chrome-shaped identity
can itself trigger Google's insecure-browser rejection after the identifier
step. Existing provider-specific compatibility overrides, such as Discord's
web-bundle selection, remain scoped to their owning provider.

Federated authentication popups are manual account surfaces: native window
creation explicitly disables inherited browser preload and matches the docked
opener's sandbox state, because Electron 45 severs `window.opener` on a mismatch.
The controller skips automatic browser-injection wiring and CDP diagnostics
for these popups, while retaining their existing partition/opener relationship
and lifecycle observation. This is an authentication-surface isolation measure,
not proof that Google accepts embedded authentication.

## CLI-Anything lifecycle boundary

`lib/cli-anything/` owns CLI-Anything catalog projection, trust pins, isolated
installation, receipts, command shims and installed-skill discovery. Hosted
registries are metadata only: their command, URL and package-manager fields do
not cross into lifecycle execution. The trust manifest currently pins three
Python harnesses to one exact upstream commit.

```text
About CLI Tools UI
  -> /api/cli-anything/catalog (explicit refresh only reaches upstream)
  -> /api/cli-anything/operations plan -> explicit UI confirmation -> start
  -> per-tool release/environment built at its final immutable path
  -> package version + entrypoint + help verification
  -> receipt.json -> active.json -> one shim in the shared shim directory
  -> /api/cli-anything/tools readback
```

Python console scripts embed absolute venv interpreter paths, so a release is
built at its final path and remains invisible until `active.json` switches; it
is not moved after verification. A failed release is removed before activation.
`instrumentation.ts` prepends only the Cortex-managed shim directory to the
server PATH. Provider configuration and provider-owned skill roots are not
rewritten.

Qualified packaged skills are merged by `lib/cortex-skills/registry.ts` after
bundled and installed-app guides, with collision rejection and the same compact
third-party name budget. The Cortex MCP module in
`scripts/cortex-mcp/cli-anything-tools.mjs` delegates only bounded catalog and
status reads to the host routes.

## Voice conversation persistence boundary

The realtime session records finalized speech through `history-service.ts`,
which routes normal sessions to `history-store.ts` and protected sessions to
ChatLock's encrypted manifest. `/api/voice/history` provides bounded read-only
pages. `useSavedVoiceHistory` fences requests by chat identity/generation and
clears on lock revocation. `history-merge.ts` projects saved speech into timeline
overlays and marks exact nearby provider matches, preserving provider array
length and transcript identities for transcript actions. The active call owns
its live overlay; persisted copies of that call are suppressed until it ends.
Readonly voice context can merge archived speech separately.
