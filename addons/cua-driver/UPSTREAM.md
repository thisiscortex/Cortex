# Upstream pin

- Project [trycua/cua](https://github.com/trycua/cua)
- Release [cua-driver-rs-v0.76.8](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.8)
- Upstream commit `afa160b60648a5f5bca5a78b4eff3ad8cdb3ad99`
- Runtime descriptor `cua-driver-0.76.8-r1`
- Node SDK `@trycua/cua-driver@0.76.8`
- License MIT. The distribution includes third-party notices.

## Verification

For both macOS architectures, Linux x64 and both Windows architectures,
the downloaded archive sizes and SHA-256 digests matched the GitHub release
assets, `checksums.txt` and `release-manifest.json`. The Cortex archive
extractor verified all five archives and their expected paths on macOS.
The arm64 macOS distribution reports bundle ID `com.trycua.driver` and team
`YCK386LBJ7`. Native lifecycle and embedded SDK tests ran on macOS arm64.
Archive verification alone does not qualify another operating system.
