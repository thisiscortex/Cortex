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

