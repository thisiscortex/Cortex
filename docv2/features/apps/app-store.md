# App Store

The App Store reads signed hosted listings, resolves product/profile eligibility
and drives install/update/uninstall lifecycle jobs. Installed UI state is a
projection of receipts, active pointers, engine/process state and product-owned
readiness; a flag or stale directory is not “installed”.

`legacy-install-evidence.ts` loads its readers with `require()`, so they may only
reach synchronous modules (`*-install-state.ts`, `cortex-develop-workspace.ts`).
Anything importing `ws` or `tar` is async under Turbopack and would make an
installed app read as not installed.

Owners: `lib/appstore/`, `app/api/appstore/`, `components/appstore/`, Electron
product controllers and app-owned external repositories.

Trust boundaries include signed registry keys, artifact source/auth, archive
paths/hashes, rollback, entitlements and mandatory confirmations. External apps
retain their own release/verification ladder.

Cortex Pass and Builder Pass have separate live pricing, checkout and restore
flows. Builder Pass includes Cortex access and gates App Store/Builder mutations
server-side; service outages fail open for workspace access. See
[`passes-and-access.md`](passes-and-access.md).

The `appstore_*` and `mini_app_*` routes authorize through
`lib/cortex-turn-authority.ts`. A voice call holds one approval turn while each
executor turn registers under its own id, so never require the two ids to match;
`lib/cortex-turn-authority-routes.test.ts` covers this.

Verify: focused App Store core/strategy/license/install-log/host-bridge tests,
typecheck, packaged asset inspection and live registry readback when publishing.

Current evidence is mixed: core engine, strategies, license, MCP, runtimes and
release-track checks pass; dev-install/registry cleanup and installed-evidence/
platform-isolation assertions remain non-passing. See the verification fix plan
before claiming the whole App Store ladder qualified.
