# Product variants

Product profiles select Cortex/W3I identity, state/userData/partition isolation,
ports, package artifacts, updater identity and extension seams before runtime
composition. Shared code never implies shared mutable state.

Owners: `products/`, `lib/product/`, Electron profile/extensions modules,
builder config and product workflows.

## Public W3I distribution

The W3I release commit owns the distribution repository in
`products/w3i/profile.json`. The source remote owns the code tag. Direct
macOS and Windows releases, manual workflows and installer defaults use
the profile destination. See [release routing and rename steps](../../../docs/RELEASE.md#14-w3i).
Cortex and personal Builder channels keep their existing routing.

The official W3I DMG and EXE embed their reviewed installer scripts.
Clients read public GitHub releases without credentials. The updater
selects a stable W3I tag with uploaded platform, script and support assets,
pins the script and payload to that tag and checks SHA-256 before execution.
An empty release listing and a failed access check are distinct from a
successful version comparison. Publishing still requires write access to the public
distribution repository. Clients through 1.1.3 may need a one-time manual
upgrade using the new installer to remove the GitHub CLI requirement.

For W3I 1.1.2, both the first lookup and the script download use the
installed GitHub CLI. A public repo cannot change code already installed.
Use the current branch installer once if that lookup fails. See the
[bootstrap instructions](../../../README.md#install). The installer replaces
the W3I bundle and retains its separate data directory.

## Shared runtime boundaries

Session fork/merge lineage is the narrow shared-state exception. Default branch
or cross-branch integration is never changed implicitly.

Verify: `bun run verify:product-platform`, typecheck/build and packaged
profile/artifact/state inspection for both products.

Webpack and Turbopack resolve the same workspace entry points for
`@cortex/chat-markdown` so builds use the workspace TypeScript and CSS
even when Bun copies the package into `node_modules`. The standalone server
can include the tracked `release-notes.json` traced by `/api/release-notes`.

Desktop ASAR packaging omits Zod's TypeScript sources for the opt-in
`@zod/source` export condition. Packaged runtime imports use the compiled
CommonJS and ES module exports. Verify the packaged macOS ASAR with
`scripts/verify-bundle-budget.mjs`.

For Cortex, the remote bootstrap works as follows.

The native macOS installer downloads the release script to a temporary file
before execution. A failed or empty download returns an error to the installer
window, and the temporary file is removed when the install command exits.

W3I keeps its compact extension install dialog with the publisher, version,
description and icon. The dialog reads the shared native locale and defaults
to Cancel for blocked extensions. App alerts keep the originating app name
in the title. Store compatibility prompts identify the active product while
retaining the shared Cortex App API name.

Cortex and W3I installers and updaters use anonymous public downloads on
macOS and Windows. Cortex resolves the old `thisiscortex/Cortex-AI` alias to
`thisiscortex/Cortex`. W3I uses `thisiscortex/w3i-dist`. Custom channels must
also be public. The installer drops `GH_TOKEN`, `GITHUB_TOKEN` and
`CORTEX_TOKEN` before setup. Publishing still requires write access.

When the macOS installer cannot replace the app bundle it restores and relaunches
the previous build. It reports the underlying `mv`/`ditto` error (naming App
Management for `Operation not permitted`), keeps the newest five
`install-failed-*.log` files in the data directory, and the automatic-update
popup shows the reason on macOS as well as Windows.
