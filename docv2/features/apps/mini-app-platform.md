# Mini App platform and session apps

Local projects can expose Cortex, installed Mini Apps and development apps from
one session toolbar. The toolbar owns app discovery, current-app display,
collapse state, run/restart, remove, native setup, Builder release and
confirmation dialogs. Chat-driven Mini App tools call the same host owners; a
model cannot nominate arbitrary filesystem paths, executables or grants.

Native Electron/Tauri setup separates source inspection, dependency progress,
build output, installation and debug state. The managed workspace preserves one
package-manager family; npm, pnpm and Yarn locks must never be mixed. Windows
Rust/Tauri installation has a host-owned repair/progress path.

The standalone `@cortex/miniapp-cli-sdk` is now an external pinned package. Its
supported provider set and persistence semantics remain distinct from Cortex
Engine sessions. Hosted previews may use the vetted CLI bridge without gaining
the Cortex host bearer.

Current merged-main evidence: session Apps, Mini App MCP and Builder Store
verifiers pass. The native-storage live gate currently stops before build
because its test plan omits the required `identityHash`; this is stale fixture
evidence, not proof that cold-launch storage works or fails.

Owners: `components/session-apps/`, `lib/mini-app-agent/`, installed-app local
runtime modules, `app/api/mini-apps/agent`, installer Mini App kit and Builder
Mini App release/store modules.

Verify: installed-app, Mini App agent/MCP, native install/storage/dependency,
Builder package/store and physical Windows/macOS package gates.
