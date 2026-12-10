## macOS target architecture

Cortex/W3I use separate arm64 and x64 applications, not a universal bundle.
CI builds natively on `macos-15` and `macos-15-intel`; publication depends on
both builds, the architecture-independent support bundle and Intel installer
smoke. Releases stay drafts during upload and initially publish as prereleases;
promote only after the physical Intel acceptance in
`plans/intel-mac-support/TESTER_GUIDE.md`.

Mini App Builder selects its local release recipe from the server platform:
`dist:win` and an x64 NSIS EXE on Windows, `dist:mac` and the selected DMGs on
macOS. The Mac signing/notarization and optional Windows Actions flow stay on
the Mac path. Windows cannot run the DMG toolchain locally; a Mac/macOS runner
is required. Both use the trusted split driver and declared-artifact validation,
then inspect and launch the built app with disposable state before publishing.
The renderer cannot override the host or provide publisher commands/paths.

Local/Builder packaging builds Next once with Turbopack by default on macOS and
Windows, installs the original frozen Bun graph
without lifecycle scripts into `.next/target-modules/<arch>`, then packages each
architecture against its own modules. Missing native prebuilds trigger a
source rebuild with the installed Electron version in staging, never in dev
node_modules; required node-pty/uiohook addons must then pass target inspection. `electron/native-arch-policy.js` drops
foreign macOS packages/prebuilds and wrong-architecture `build/` natives so the
loaders use target prebuilds. Stale optional ws natives absent from the locked
target graph are dropped so ws uses its existing JavaScript fallback. `afterPack` replaces traced host sharp packages
with the target packages, checks required natives and excludes arm64 Call Audio
release assets from x64. Every application then passes the complete Mach-O,
bundle-budget and executable native/startup checks; an Intel host reports
arm64 as static-only. The dev dependency tree is never replaced by staging. The materialized
packaged server omits per-route `.nft.json` deployment traces; source trace
evidence and runtime manifests remain intact. Next's `.next/cache` is rejected
at trace pruning, standalone-copy and afterPack boundaries. Workspace render/startup and
native load are rechecked after packaging. Builder strips host
product/browser/state environment overrides so the selected fork owns its
Develop identity; the driver checks the actual packaged CFBundleIdentifier
against its compiled identity gate before upload.

Intel release qualification and W3I branch integration remain rollout evidence,
not implied by a passing typecheck or a Rosetta launch. Packaged smoke opts
into `CORTEX_MACOS_RELEASE_SMOKE_DIR` only for a marked, live-owner directory
under the OS temporary root; it isolates appData before product userData and
singleton initialization without stopping an existing user app.

