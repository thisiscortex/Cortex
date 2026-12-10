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

