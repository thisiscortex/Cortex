# Product variants

Product profiles select Cortex/W3I identity, state/userData/partition isolation,
ports, package artifacts, updater identity and extension seams before runtime
composition. Shared code never implies shared mutable state.

Owners: `products/`, `lib/product/`, Electron profile/extensions modules,
builder config and product workflows.

Session fork/merge lineage is the narrow shared-state exception. Default branch
or cross-branch integration is never changed implicitly.

Verify: `bun run verify:product-platform`, typecheck/build and packaged
profile/artifact/state inspection for both products.

Desktop ASAR packaging omits Zod's TypeScript sources for the opt-in
`@zod/source` export condition. Packaged runtime imports use the compiled
CommonJS and ES module exports. Verify the packaged macOS ASAR with
`scripts/verify-bundle-budget.mjs`.

The native macOS installer downloads the release script to a temporary file
before execution. A failed or empty download returns an error to the installer
window, and the temporary file is removed when the install command exits.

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
