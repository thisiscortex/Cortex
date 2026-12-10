# Install, update and release

Installers create reviewed app/support/state footprints and record recoverable
ownership. Updaters replace release-owned support while preserving user/provider
state. Uninstall removes only validated owned paths and optionally retains data.

Release work has a mandatory owner procedure: read `docs/RELEASE.md`, run
`bun run release:preflight <tag>` and stop on any FAIL before a long build.
Release notes target the upcoming patch after the highest pushed Cortex tag.

Owners: `install.sh`, `install.ps1`, `uninstall.sh`, `uninstall.ps1`,
`electron/copy-assets.mjs`, `electron/after-pack.js`,
`electron-builder.config.cjs`, release scripts/workflows and updater components.

Verify: release-candidate/uninstall/platform local-release checks, build,
packaged launch, signing/artifact contents and physical Windows/macOS gates.
