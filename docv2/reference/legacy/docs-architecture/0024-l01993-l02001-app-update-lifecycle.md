### App update lifecycle

The macOS graphical installer resolves release-specific bootstrap URLs through
the configured distribution repository's `releases/latest/download/install.sh`
endpoint. Its embedded build tag is informational and is not passed as
`CORTEX_VERSION`, so a previously built DMG installs the latest release at run
time. Raw development bootstrap URLs remain unchanged.

When automatic app updates are enabled, the renderer checks `/api/update` on
