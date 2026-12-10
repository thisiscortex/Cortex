# AXe packaging provenance

Cortex uses the AXe helper only for the macOS iOS Simulator pane.

- Upstream: <https://github.com/cameroncooke/AXe>
- Tag: `v1.8.0`
- Commit: `30f4bfa9bc81817906a60fadedbc913d7314b7e1`
- License: MIT (`LICENSE.AXe`)
- Third-party notices: `THIRD_PARTY_LICENSES.AXe`
- Build source: the universal `bundled/axe` and its exact `bundled/Frameworks`
  dependency tree distributed in the locked `mobilebuildmcp@2.7.1` npm package.

`scripts/verify-ios-simulator-packaging.mjs` verifies the package pin, binary
version, SHA-256, architectures and notices. `electron/copy-assets.mjs` copies
only these reviewed bytes into the standalone tree on macOS. `after-pack.js`
thins the helper/framework binaries to the build target, removes upstream
signatures plus development-only Headers/Swift Modules, reconstructs standard
runtime framework symlinks, and leaves Electron to sign the application.

Cortex does not copy MobileBuildMCP's Node server or telemetry runtime into the
packaged application, and packaged runtime resolution never falls back to a
mutable global AXe or MobileBuildMCP installation.
