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

The official Cortex macOS installer downloads releases anonymously from
`thisiscortex/Cortex`, including for older builds configured with the
`thisiscortex/Cortex-AI` alias. GitHub credentials in the environment do not
change that choice. Custom private distributions keep their authenticated
installer flow. The official W3I installer on `w3i-main` uses GitHub CLI
authentication for `thisiscortex/w3i-dist`.
