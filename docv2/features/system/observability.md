# Observability

Configured Cortex builds report a filtered error envelope to Sentry with user
opt-out. The envelope retains bounded app/version/error/code-location metadata
and excludes conversation text, credentials, private paths, media and native
memory dumps. W3I does not inherit Cortex's destination.

Owners: `lib/observability/`, `electron/observability/`, observability UI/APIs,
instrumentation entrypoints and source-map scripts.

Development stdio is a separate failure boundary. Next's dev child absorbs a
dead stdout/stderr pipe to prevent recursive `EPIPE` logging. Electron main is
not yet covered by that preload, so closing its parent terminal/tool session can
turn a later `console.error` into the main-process dialog documented in
[`../../verification/incidents/electron-dev-epipe.md`](../../verification/incidents/electron-dev-epipe.md).

Verify: server/renderer/Electron observability suites, app-reporting, typecheck/
build, opt-out/relaunch and privacy envelope. Live symbolication/native crash
coverage needs separate packaged evidence.
