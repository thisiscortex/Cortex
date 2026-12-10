## App approval and Fincept state

App API 1.5 desktop approval tokens and seen/pending request IDs are in-memory
only. `ELECTRON_APP_APPROVAL_URL` and `ELECTRON_APP_APPROVAL_TOKEN` are shared by
Electron/Next for one launch, filtered out of providers, app installers and
managed services, and never written to renderer settings. App host grants retain
their existing owner-only socket/token boundary.

Fincept owns its job receipts/result files under managed app data `jobs/`: input
hashes, operation/status/outcome metadata and redacted results, not raw inputs
or provider credentials. Its wrapper limits history to 256 jobs/48 hours and
results to 1 MiB each. Native preparation/confirmation capabilities are memory
only and expire after four minutes. Broker identity and Auto/Semi-Auto mode are
part of the review binding. Uninstall deletes managed app data but preserves
Fincept's dedicated `cortex` profile and shared Python runtimes under its own
Application Support root. Interrupted writes require native/broker readback.

