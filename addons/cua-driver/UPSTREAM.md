# Upstream pin

- Project: [trycua/cua](https://github.com/trycua/cua), `libs/cua-driver`
- Release tag: `cua-driver-rs-v0.19.3`
- Upstream commit: `a1672e7b11951275ecfba3384264d4530185d0db`
- Product version pinned in `runtime-descriptor.json`: `0.19.3`
- License: MIT (Cua AI, Inc.)

## Verification performed

Artifact URLs, byte sizes, and sha256 digests in `runtime-descriptor.json` were
read directly from the GitHub Releases API
(`https://api.github.com/repos/trycua/cua/releases/tags/cua-driver-rs-v0.19.3`)
and cross-checked against the release's own `checksums.txt` and
`release-manifest.json` assets. The macOS `arm64` and `x64` archives were
downloaded and independently re-hashed locally; `codesign -dv` on the
extracted `CuaDriver.app` confirmed `Identifier=com.trycua.driver`,
`TeamIdentifier=YCK386LBJ7`. Linux `minimumOs` reflects the `manylinux_2_31`
tag on the release's Python wheel (glibc 2.31 baseline).

## Known gap

Windows ships this release as `.zip`, not `.tar.gz`. `win32-x64` is marked
`coming_soon` in the descriptor until zip extraction is added alongside (or
instead of) the tar.gz-only path in `lib/cua-driver/archive.ts`.
