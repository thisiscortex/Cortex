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

W3I keeps its compact extension install dialog with the publisher, version,
description and icon. The dialog reads the shared native locale and defaults
to Cancel for blocked extensions. App alerts keep the originating app name
in the title. Store compatibility prompts identify the active product while
retaining the shared Cortex App API name.
