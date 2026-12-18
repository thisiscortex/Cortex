# Upstream pin

- Project: [lymvista/DeskDive](https://github.com/lymvista/DeskDive)
- Release tag: `v0.3.0` (commit `2512eef6fbc2303199fb542af449004656607241`)
- License: `MIT OR Apache-2.0` (`LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`,
  `licenses/` are copied verbatim from that tag and ship next to the binary).
- Artifacts: the unmodified upstream release archives. `sha256` and `bytes` in
  `runtime-descriptor.json` come from the release's `SHA256SUMS` and asset sizes
  and were re-hashed locally on 2026-12-18.

## Verification levels

- `runtime-verified`: executed on a real machine (`doctor`, MCP over stdio,
  pointer/keyboard actions, physical-takeover pause, run as a child of
  `Cortex.app` with Screen Recording, Accessibility and Input Monitoring).
  See `plans/deskdive-integration/00-phase0-results.md`.
- `version-probed`: archive hash verified, Mach-O architecture inspected and
  `deskdive --version` run (x64 under Rosetta). No desktop actions were run.
- `static-inspected`: archive hash verified and layout/architecture inspected,
  never executed. A release that bundles one needs its own physical proof.

## Bundling model

Not downloaded by users. `scripts/prepare-deskdive.mjs` fetches the pinned
archive at build time, verifies size and sha256, extracts the single binary
into `build-resources/deskdive/<target>/` and electron-builder ships it in the
app's resources. electron-builder re-signs it with the app identity, so the
packaged binary's hash differs from the pinned archive: integrity is proven at
build time, and at runtime by the code-signature check and a `--version` probe.
