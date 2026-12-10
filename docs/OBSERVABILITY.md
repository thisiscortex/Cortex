# Cortex error reporting

Cortex reports filtered errors to the `cortex` project in Sentry organization
`test-comp-sg` (EU region). Public ingest configuration belongs to
`products/cortex/observability.json`; its DSN is not an administration credential.
W3I has no reporting destination and does not inherit Cortex's configuration.

## Runtime ownership and coverage

Electron main owns preferences, the private loopback reporting listener, durable
delivery, release metadata and process-health observation. It initializes after
product `userData` selection, before feature-controller imports. Ordinary runtime
failures in monitoring do not prevent workspace startup. Failures before the
product/state boundary is established remain outside this initialization.

`@sentry/electron@8.1.0` and `@sentry/nextjs@11.4.0` share Sentry core 11.4.0.
Main enables the Electron uncaught-exception integration, retaining Electron's
normal error-dialog behavior. Node rejections/uncaught errors are observed by
`error-observer.js` without adding a rejection listener that changes default
termination. The SDK's mandatory SpanStreaming integration may be present, but
the custom transport forwards only projected error events.

The renderer has one Next/browser SDK owner. Its transport uses the fixed
preload reporting API instead of Sentry's unrestricted renderer scope/IPC bridge.
The context-isolated workspace preload has its own error/rejection listeners.
Sandboxed pet, HUD and chat-popup preloads expose only reporting status/submission;
they gain neither Node access nor reporting-preference authority.

Next initializes through `instrumentation.ts`; its private HTTP transport shares
the Electron host's consent and delivery policy. A webpack pre-loader wraps
API method exports: thrown errors and returned 5xx failures are observed without
reading request/response bodies or changing route settings/arguments. New and
existing session routes explicitly report caught failures after HTTP 200/NDJSON
start. Per-request AsyncLocalStorage and error-object deduplication avoid double
reporting a caught failure and its enclosing 5xx response.

Additional boundaries cover Cortex's handled `console.error` failures (error
objects/call sites only, never log text), thrown IPC errors and failed IPC DTOs,
transcript-worker failure/exit/deadline/protocol outcomes, messenger process
boundaries, and failed same-origin `apiClient.fetch` transports. Global renderer
handlers cover render/async errors; `app/global-error.tsx` reports root failures.
Expected Stop/steering and worker cancellation are excluded. Known auth, missing
CLI and dependency/disk/permission codes are operational failures, not code defects.
Unexpected native `session_open`, portable-fork and active-chat handoff failures
also report through this boundary while their separately bounded self-debug
incident is frozen in local memory. Reporting and local recovery are parallel:
opt-out, offline delivery or an unavailable destination never gates the user's
diagnosis/self-fix choices. Approval denial, source busy, missing login and
unsupported provider pairs remain local operational outcomes rather than Sentry
defect events.
Unexpected terminal provider-CLI update and Council receipt failures follow the
same parallel rule through `/api/cortex-tools`: filtered Sentry metadata and the
allowlisted local feature record finish independently. Approval denial, Stop,
busy/external ownership and cancellation remain local. CLI command/output/path,
Council query/answers/roster text, tooling inventory contents and updater logs
are never reporting fields.

Computer Use live preview reporting is similarly parallel to local self-debug.
An invalid provider-observed image or unexpected cache exception reports a fixed
allowlisted code (`computer_use_preview_invalid_image` or
`computer_use_preview_cache_failed`) from the Next source location. Screenshot
bytes/base64, MIME payload, AX text, typed text, window title, tool arguments and
the diagnostic UUIDs are not event fields. Ordinary TTL expiry, LRU eviction,
404 readback and a provider-declared capture failure remain local operational
outcomes and do not emit Sentry events. A route exception still uses the generic
instrumented API 5xx boundary.

Trusted renderer crash/load/unresponsive events, abnormal child-process exits and
a Next liveness probe produce health events. An independent Node worker observes
main event-loop stalls; it emits metadata without claiming a native stack. OS
suspend/resume and deliberate app quit suppress normal health transitions. A
generation-owned launch marker can report a previous unclean run on relaunch;
this cannot distinguish a native crash, forced quit, power loss or OS shutdown.

Silent successful fallbacks, arbitrary wrong results and errors hidden inside
third-party provider/native implementations are not automatically diagnosable.
See `plans/sentry-integration/coverage.md` for proof and explicit gaps.

Completed-turn Speak is an explicit exception to the silent-fallback gap. The
Read Aloud route's 5xx responses use the instrumented Next boundary; renderer
peer, missing-audio, playback, and final fallback failures use the filtered
handled-client boundary. Reports retain only runtime/route/status and trusted
code frames, never answer text, SDP, audio, or operation identity. MCP manager
requests use the browser-safe filtered `observedFetch`: renderer transport failures and instrumented-route 5xx
failures are covered, while expected 4xx/provider-state outcomes remain local.

## App Store app failures

Installed App Store apps are observed by the host; an app writes nothing and
receives no DSN or SDK. Electron reports an app window's render-process crash,
unresponsiveness and main-frame load failure (`app-surface-main.js`). Next
reports an unexpected exit or spawn failure of a supervised service and a health
timeout (`lib/appstore/engine/process-supervisor.ts`, `runtime-manager.ts`), via
the private listener's `/app-event`. A Cortex-initiated stop and a clean exit
(on-demand services may idle out) are not failures. MCP servers are spawned by
the provider CLI, so Cortex cannot observe their process exit directly. API 1.19
instead lets a permissioned MCP report only the fixed `mcp_startup_failed` or
`mcp_runtime_failed` code through its app-scoped host bridge. The app receives
no DSN and cannot submit messages, stacks, paths, prompts or tool arguments.

`electron/observability/app-policy.js` rebuilds each app event from host-owned
metadata only: app id and installed version from the install record, the signed
manifest's service id, surface/operation/reason enums, a bounded exit/load code
and the observing Cortex release. Messages, stacks, logs, URLs, ports, paths and
arguments are never carried, and an app event cannot be labelled as Cortex or the
reverse. Windows NTSTATUS crash exits are classified as crashes.

App events share the `cortex` project and keep the Cortex release; the app version
is the `app_version` tag, so app versions never enter Cortex's release ordering or
"resolved in next release". Filter them with `runtime:app` / `app_id:<id>`; alert
rules meant for Cortex defects should exclude `runtime:app`. An `apps.dsn` in the
product observability config (or `CORTEX_SENTRY_APPS_DSN` for staging) moves them
to a separate project with release `<appId>@<version>`. A product reports app
failures only if it reports at all, to its own project (W3I has none today). App
events carry the `product` tag and use the same consent and
opt-out, their own signed queue, and a per-app limit of 30 events a minute with a
content-free drop summary. The initial `errors.report` surface is deliberately
limited to the two MCP fatal codes above; general app-authored error events and
app stack frames remain unimplemented.

## Data policy

`electron/observability/policy.js` reconstructs every event from an allowlist in
the sender and again before persistence/upload. It keeps fixed runtime/operation,
category, canonical provider, static API route/IPC channel, approved error codes,
bounded status/attempt/exit/drop counts, error type and app-code file/line/column.
SDK-generated event IDs and app-artifact Debug IDs support ingestion/symbolication.

Free-form error/cause messages become `Error details withheld`. Exception causes
are bounded. Machine/project prefixes, unknown files, arbitrary function names,
request/header/cookie/body/query data, prompts/transcripts/tool arguments, provider
output, console strings, user/email/session identifiers, DOM, screenshots, voice
media and extra contexts never enter the queued report. Only trusted source names
and recognized compiled artifacts are retained as `app:///...` frames. Stack/cause
projection avoids custom getters; EPIPE stacks skip the source mapper.

Native minidump/screenshot/replay/context/console/network/AI-capture integrations
are disabled. Non-error envelope items and attachments are not forwarded. The
host stamps build-owned release/environment/dist and static SDK metadata with
`infer_ip: never`; network infrastructure still observes connections normally.
This is error reporting, not an LLM transcript or general logging service.

Build-time source maps are uploaded only through the dedicated CI credential.
Windows production server and client maps retain module, source-file and line mappings
while omitting embedded source content and column mappings; this bounds the
Windows compiler graph at the cost of source-context and column-level
symbolication detail. They are not runtime user files or error attachments.
Bundler telemetry is disabled; SDK capture restrictions do not rely on server-side
scrubbing alone.

## Preferences and persistent state

Packaged Cortex with a configured DSN defaults to reporting enabled, with disclosure
and an opt-out in Settings → Privacy → Error reporting. Development defaults off;
set `CORTEX_SENTRY_ENABLED=1` and `CORTEX_SENTRY_ENVIRONMENT=staging` for an intentional
development run. Missing/invalid destinations produce no Sentry requests. A saved
boolean overrides the initial default; malformed preferences fail closed.

State stays under the product's Electron `userData/observability/`:

| File | Owner and lifecycle |
| --- | --- |
| `preferences.json` | Schema 1, boolean `enabled`; atomic owner-only writes |
| `queue/<event-id>.json` | Only projected events with signed metadata; 64 KiB/event, approximately 5 MiB total, maximum age 24 hours |
| `queue/.integrity-key` | Owner-only random HMAC key; never uploaded; rotated on opt-out so canceled records cannot be resurrected |
| `launch.json` | PID and random generation marker; removed only by that generation's clean quit |
| `queue-apps/` | App Store app reports under the app policy; same record format and key rotation, approximately 2 MiB total |

Delivery retries on a bounded timer/timeout; corrupt, symlink/hardlinked or expired
records are rejected. Old events retain their signed original release across app
updates. The first occurrences of an identical storm are retained, later repetitions
are rate limited and a content-free drop summary is emitted. Opt-out gates transport,
aborts the host's pending upload and purges/invalidates queued reports. Already
transmitted bytes cannot be recalled. No state belongs in Git, a release, or a
support archive; host reporting grants/build credentials are scrubbed from ordinary
provider, messenger, Muse and subscriber environments.

## Interfaces

The workspace's `window.claudeSessions.observability` exposes `status()`,
`setEnabled(boolean)` and `submit(projectedEvent)`. Only the exact trusted workspace
top frame may change preferences. Trusted Cortex top frames may submit; cross-origin
pages and subframes are rejected. Status contains configuration/consent/activity,
environment and `nativeDumps: false`, never DSN, credentials or state paths.

The private Electron listener binds IPv4 loopback only. `GET /status` and
`POST /event` require the per-launch bearer token; Origin-bearing requests are
rejected, paths/methods/content type/body size are fixed, and events are reprojected.
`ELECTRON_OBSERVABILITY_URL/TOKEN` reach only the coordinated Next host. In dev,
the launcher pre-seeds the sibling listener port/token. A failed listener startup
is reported locally and leaves the app usable with reduced server coverage.

`GET /api/observability/health` is a content-free, token-authenticated native-host
liveness probe; it is not a production test-error endpoint. Fatal errors in the
packaged Next utility process can send a projected event through its existing
parent port before asynchronous SDK flush, with an independently observed exit.

## Build, CI and operation

`build:observability-inventory` regenerates trusted source/route/channel inventories
from repository source plus the explicitly owned new feature files. Run it when
adding/moving an owning file. The webpack loader targets API route source only.
It preserves the existing NextIntl plugin, development distDir isolation and
private-state tracing policy. Main's SDK is also in the minimal Electron manifest.

Release IDs derive from product/tag/commit in immutable `version.json`, with
`<platform>-<arch>` dist. Next uses the same release. Windows builds generate
private maps, then a deterministic post-Next Sentry CLI step injects Debug IDs
into the original server/static artifacts after the compiler graph has been released.
It mirrors those injected server bytes into the standalone subset and validates
that both copies carry matching IDs before hashes/signing. macOS keeps the
existing Sentry webpack injection. Runtime
paths are normalized consistently in frames and debug images. The later upload
step is read-only and never injects or rebuilds signed artifacts.

Before signing, `electron/observability/package-assets.js` removes maps only from
the packaged `.next/server` and `.next/static` copy. Original build maps and
post-build injected JS Debug IDs stay unchanged for CI upload. The packager copies complete
Sentry core runtime modules because Next tracing can omit dynamically required
files. Fatal projection reads matching build Debug IDs synchronously; canonical
server paths survive repeated sender/queue/upload projection.

The Windows webpack diagnostic fallback keeps `@sentry/nextjs` in the compiled
integration boundary but treats `@sentry/core`, the Node/server/OpenTelemetry
Sentry packages and `@opentelemetry/api` as server runtime externals. Default
desktop Turbopack builds do not apply this override. Turbopack receives the
same API-route observability loader and private server/browser maps through its
own Next configuration; an unpacked/standalone launch is required after changing
either bundler path.

CI uses `bun run sentry:upload-sourcemaps --required` with `SENTRY_AUTH_TOKEN` scoped
only to that step. The secret is configured in `thisiscortex/Cortex-AI`; optional
`SENTRY_ORG`/`SENTRY_PROJECT` override the organization and project baked in
`products/<id>/observability.json`. A product reports, builds hidden source maps
and requires a release upload only when it has that file; products may share one
Sentry project, since every event carries the host-set `product` tag and a
`<product>@<tag>+<commit>` release, and structured fingerprints start with the product. Never put the token in a
renderer/public env, shipped env file or provider process. A local build needs no
upload token; a telemetry release requires upload before promotion. Upload only
`.next/static` and `.next/server`, never a mutable state/root wildcard. For local
release preparation, run the same upload command against the exact final artifacts.

The direct macOS local release driver requires a Sentry token for a published
Cortex release: `SENTRY_AUTH_TOKEN`, or else the product's `SENTRY_AUTH_TOKEN_<PRODUCT>` line in the
gitignored `.env.local`. It removes that variable from the build environment,
then passes it only to the source-map uploader after the final dual-architecture
build and before any release assets are uploaded. A single-architecture debug
build may omit the token; if provided, it also uploads its maps. GitHub's Actions
secret cannot be read back into a local shell.

The Windows local release driver accepts the same `SENTRY_AUTH_TOKEN` process
environment variable, or else the same `.env.local` line.
A normal direct release of a product with a baked Sentry configuration requires it, removes it before
dependency installation/build/packaging, and exposes it only while uploading
the exact `.next/static` and `.next/server` artifacts. `-BuildOnly` may omit the
token or uploads when one is provided; `-PublishOnly` assumes the matching build
already completed its upload. The driver clears the token before returning.
Find incidents by release, runtime, route/channel and category. Diagnose using the
retained code location, then reproduce with a disposable profile. Disable reporting
in Settings for local opt-out; disable the Sentry client key/revert the baked
destination for deployment rollback. Revalidate queue delivery and symbolication
after SDK upgrades. Native dump collection and additional tracing require their
own data-policy and platform qualification; they are not enabled by this feature.

## Verification

- `bun run verify:observability`: policy/canary/getter, durable queue/tamper/opt-out,
  route/IPC/console, Node exit semantics, independent stall observer and actual Next
  SDK transport fixtures.
- `bun run verify:appstore-app-reporting`: app policy/canary, Windows exit classification,
  separate queue/destination/release, opt-out purge, per-app limit, `/app-event`, and real
  child processes for an unexpected exit, a deliberate stop and the no-bridge case.
- `bun run verify:appstore-mcp-reporting-runtime`: real Node Unix-socket/Windows
  named-pipe host bridge, strict fixed-field rejection and self-debug readback.
- `bun run verify:observability:electron`: disposable real Electron main, isolated
  preload and bundled renderer capture with an in-memory recipient. `--live` sends
  synthetic filtered errors to staging; inspect Sentry readback as separate proof.
- Typecheck/build, product/steering/system-prompts/private-state and touched feature
  regressions remain required. Packaged launch, bundle budget, all-platform source
  map readback and native crash/quit qualification must be recorded separately.
- `node scripts/verify-observability-packaged.mjs <Cortex.app> [--live]` exercises
  the actual packaged main/preload/browser/Next, invalid JSON/IPC errors, opt-out
  and a disposable workspace renderer crash. Fault probes require the existing
  validated release-smoke temporary root and live owner marker. Ordinary app
  launches expose no fault endpoint. The probe uses a filtered memory recipient
  by default; `--live` sends only synthetic staging events. Its independent stall
  observer is tested separately, rather than competing with deliberate faults.
  Release-isolated launches skip legacy global Codex browser-daemon cleanup.
- The manually dispatched `Verify Sentry packaged reporting` workflow builds and
  uploads maps before staging faults, using the existing CI secret. It publishes
  no release and permits readback from the exact CI artifact without copying a
  credential back out of GitHub.

Project alerts (Sentry → Monitors → Alerts, configured 2026-10-14): "Send a
notification for high priority issues" requires `runtime` not equal `app`, so App
Store app failures never page as Cortex defects. "Cortex native crash" (production
only, 30-minute throttle per issue) notifies on every event with `operation`
`process_crash` and `runtime` not `app`, or `operation` `previous_run_unclean`.
The latter is also a forced quit, power loss or OS shutdown; it cannot be told
apart from a native main-process crash.

Project Security & Privacy additionally has default scrubbing and Prevent Storing
of IP Addresses enabled. Additional sensitive fields include user/geo/IP,
city/country/region/subdivision/coordinates, email, authorization/cookie/token and
prompt/completion. These are defense in depth against server-side enrichment;
they apply to new events and do not retroactively rewrite old staging fixtures.

The local Electron smoke on macOS arm64 uses Electron 42.4.1 / bundled Node 24.16.0;
development/build remains on the repository's Node 22.x contract. Sentry staging
received the initial main/preload/renderer fixtures as CORTEX-2/CORTEX-1/CORTEX-3,
with masked error values and zero user identifiers. This does not qualify physical
Windows/Intel operation or every possible failure in a third-party helper.

On 2026-10-13, the standalone build, focused verification (17 tests plus actual
Next SDK transport), typecheck and source-map validation/upload passed locally.
The `org:ci` organization token is saved as the GitHub Actions secret, with no
token persisted in repository files. The uploaded local release is
`cortex@dev+local`; production release readback still requires its own artifact.
Earlier development Electron launches stalled before ready. The actual packaged
macOS arm64 probe subsequently passed main/preload/browser/Next capture, API/IPC
faults, opt-out and workspace renderer crash on 2026-10-13. Its receipt is
`cortex-reporting-packaged-OqT0KJ/reporting-result.json` in OS temporary evidence.
Mounted Settings themes/locales and physical Windows/Intel remain separate gates.
A fresh staging privacy fixture had its private canary removed and geography
filtered (event `70f28ded441441608aac0aec2baaacb3`). Exact-build production map
readback uses the dedicated CI workflow.
The messenger lifecycle verifier also requires its absent owner source checkout.
