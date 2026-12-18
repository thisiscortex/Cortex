# Product variants

Product profiles select Cortex/W3I identity, state/userData/partition isolation,
ports, package artifacts, updater identity and extension seams before runtime
composition. Shared code never implies shared mutable state.

Owners: `products/`, `lib/product/`, Electron profile/extensions modules,
builder config and product workflows.

## Private W3I distribution

The W3I release commit owns the distribution repository in
`products/w3i/profile.json`. The source remote owns the code tag. Direct
macOS and Windows releases, manual workflows and installer defaults use
the profile destination. See [release routing and rename steps](../../../docs/RELEASE.md#14-w3i).
Cortex and personal Builder channels keep their existing routing.

The official W3I DMG and EXE embed their reviewed installer scripts.
W3I uses the user's GitHub CLI login to read private assets. The updater
selects a stable W3I tag with uploaded platform, script and support assets,
pins the script and payload to that tag and checks SHA-256 before execution.
An empty release listing and a failed access check are distinct from a
successful version comparison. Private distribution requires every client
to have read access. Existing public-only clients need a manual upgrade.

## Shared runtime boundaries

Session fork/merge lineage is the narrow shared-state exception. Default branch
or cross-branch integration is never changed implicitly.

Verify: `bun run verify:product-platform`, typecheck/build and packaged
profile/artifact/state inspection for both products.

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

The official Cortex macOS installer downloads releases anonymously from
`thisiscortex/Cortex`, including for older builds configured with the
`thisiscortex/Cortex-AI` alias. GitHub credentials in the environment do not
change that choice. Custom private distributions keep their authenticated
installer flow. The official W3I installer on `w3i-main` uses GitHub CLI
authentication for `thisiscortex/w3i-dist`.
