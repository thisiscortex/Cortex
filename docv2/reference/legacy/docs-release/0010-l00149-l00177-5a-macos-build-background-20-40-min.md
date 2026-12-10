### §5a macOS build (background, 20–40 min)

```bash
cd <release-clone>
./release-macos-local.sh cortex-vX.Y.Z > /tmp/cortex-release-X.Y.Z-macos.log 2>&1
```

Run it as a background job and watch the log. No environment variables are
needed (defaults: production channel, `SIGNED=1`, `BUILD_DMG=1`,
`CORTEX_SIGNING_DIR=$HOME/signing`, 8 GB heap, matched SDK,
`CORTEX_RELEASE_REQUIRE=macos,windows`, dist repo inferred from origin).
If the owner explicitly requested no Sentry source-map upload, prefix the
command with `CORTEX_RELEASE_SKIP_SENTRY=1`.

- **Expect, in order:** `CORTEX_RELEASE_TOOLCHAIN=...`,
  `CORTEX_RELEASE_SOURCE=.../cortex-release@<SHA from §4>`,
  `CORTEX_BUILDER_PHASE=Opening release candidate` within the first minutes,
  then `Installing dependencies`, `Building Cortex`,
`afterPack: verified cortex-git-review-provider-query-v1` for every packaged
architecture,
  `Uploading exact-build Sentry source maps`, `Packaging release assets`,
  `Building DMG installer` (notarization; several minutes),
  `Uploading to release candidate`, `Publishing GitHub release`, and finally a
  release URL plus `CORTEX_BUILDER_RESULT={...}`.
- **If it exits early** (`A Sentry token is required`, `Signed DMG requires
  ...`, `HEAD must point at`, `tracked working tree is not clean`, `A draft
  release for ... was made from another commit`): stop and report; §12 explains
  each. Do not retry with build-only.

