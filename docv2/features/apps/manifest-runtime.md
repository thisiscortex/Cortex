# Manifest app runtime

A manifest app declares reviewed surfaces, install strategy, runtime/services,
MCPs, skills and host capabilities. Core validates the signed package, stages
and atomically activates an install, then launches only the declared bounded
runtime. Session MCPs are attached by provider/session settings and turn
capabilities, not by renderer prose.

Owners: `lib/appstore/manifest.ts`, `lib/appstore/engine/`,
`lib/appstore/host-bridge/`, `packages/app-sdk/`, App Store lifecycle routes.

App API versions and confirmations are additive contracts. An app bearer never
reaches an untrusted preload/page. MCP/AG-UI/`llm:invoke` remain distinct paths.
Install commands and managed services do not inherit the desktop host's
command-scoped `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_*`, `GIT_CONFIG_VALUE_*` or
`GIT_CONFIG_PARAMETERS`; user Git files and unrelated Git environment remain
untouched.

Verify: app-owned checkout/archive/registry ladder plus shared manifest,
artifact, session-MCP, host-bridge and SDK verifiers; real provider/native
proof before release.

## Native dependencies on macOS

The packaged Node runtime loads native add-ons built by app packages. Local
bundles preserve Node's upstream library-validation entitlement so
verified App Store packages can load add-ons such as Rollup and better-sqlite3.
Set `CORTEX_LOCAL_CODESIGN_IDENTITY` to a Keychain identity with
`CSC_IDENTITY_AUTO_DISCOVERY=false` when running `bun run dist:dir` to sign
a local build using that identity. The build skips notarization.
The node-gyp shim is executable on Unix because pnpm invokes it directly.

## Uninstall on Windows

Uninstall stops declared services and app host bridges before removing the
app-owned root. Lifecycle removal is asynchronous and gives Windows `EPERM`
sharing violations a longer retry window because Git packfiles can remain
scanned or memory-mapped after a checkout. Yielding keeps status polling and
process-close callbacks alive during that wait. A failed removal remains an
error; installed flags and durable app references are cleared only after the
root is actually gone.
