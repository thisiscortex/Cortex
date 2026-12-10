## CapForge: v2.4.2 published and live-registry pinned

The first `v2.4.1` candidate exposed an app-owned receipt mismatch: the outer
package version advanced while `install-manifest.json` and `active.json` kept
the legacy runtime version. Its immutable tag and draft remain unpublished and
must not be reused. The adapter fix binds receipts to the generated package
manifest while retaining the reviewed legacy r8 payload identity.

Final `v2.4.2` is non-draft and non-prerelease at commit
`993e45119fabd3c5665e0767d69a1753b70f4f65`. The signed/notarized shell,
renderer, deterministic package, manifest, release metadata, and notes all
read back from GitHub with their expected byte counts and SHA-256 values. Apple
notarization submission `f2fd412a-0011-4765-a5f5-ec008f1bd9f0` was accepted;
stapler, Gatekeeper, and deep codesign verification passed.

The live hosted listing and signed registry publish CapForge 2.4.2. Cortex's
built-in Ed25519 key verifies the live 33-package registry, and the live
source-token endpoint mints a `Contents: read` token scoped only to repository
`1392603517`. A clean isolated run with no `CORTEX_APP_SOURCE_CAPFORGE`
override completed registry/private-package resolution, all 15 artifact
installs, native health, CLI read, uninstall, and cleanup.

The commands below remain the reproducible operator procedure for the release.

Use a new absolute scratch root outside the repository. First verify the
release identity and notarization profile:

```sh
security find-identity -v -p codesigning
xcrun notarytool history --keychain-profile "$CAPFORGE_NOTARY_PROFILE"
```

From `cortex-app-capforge`, build from the pushed source:

```sh
npm ci
npm run verify
npm run build:renderer -- --output "$CAPFORGE_RELEASE_ROOT/renderer-r10"
CSC_NAME="$CAPFORGE_DEVELOPER_ID_APPLICATION" npm run build:shell
npm run verify:shell -- "$PWD/dist/shell/mac-arm64/CapForge.app/Contents/MacOS/CapForge"
codesign --verify --deep --strict --verbose=2 "$PWD/dist/shell/mac-arm64/CapForge.app"
```

Confirm `codesign -dv --verbose=4` reports the intended Developer ID authority,
Team ID, hardened runtime, and secure timestamp. Zip only for notarization,
submit with the preconfigured profile, staple the `.app`, then require all
three checks to pass:

```sh
ditto -c -k --keepParent --sequesterRsrc "$PWD/dist/shell/mac-arm64/CapForge.app" "$CAPFORGE_RELEASE_ROOT/CapForge-notary.zip"
xcrun notarytool submit "$CAPFORGE_RELEASE_ROOT/CapForge-notary.zip" --keychain-profile "$CAPFORGE_NOTARY_PROFILE" --wait
xcrun stapler staple "$PWD/dist/shell/mac-arm64/CapForge.app"
xcrun stapler validate "$PWD/dist/shell/mac-arm64/CapForge.app"
spctl --assess --type execute --verbose=4 "$PWD/dist/shell/mac-arm64/CapForge.app"
```

Run `build-shell-package` only after stapling, so the uploaded shell archive
contains the exact notarized app. Its manifest requires numeric GitHub API
release-asset URLs. A bootstrap run may use placeholder numeric IDs only to
produce the two initial archives; never publish that bootstrap package. Upload
the shell and renderer archives to a draft release, read their real asset IDs,
then rerun `build-shell-package` with:

```text
https://api.github.com/repos/thisiscortex/cortex-app-capforge/releases/assets/<real-id>
```

Use that final shell package as input to `build-app-package`. Verify the output
with the Core `verify:capforge-shell-package` and `verify:capforge-app-package`
commands documented in `docs/DEVELOPMENT.md`.

The app-owned deterministic release packager and guarded publisher now produce
the final registry archive, metadata, and notes. The tarball contains explicit
directory entries and only the generated package tree; rebuilding with the
numeric package/manifest asset IDs leaves the archive SHA-256 unchanged.

Tagging the CapForge release is also a ref operation and needs explicit user
authorization. Never reuse or replace an existing tag or release asset.

