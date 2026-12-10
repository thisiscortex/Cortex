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

