### Dual macOS build and Intel release gates

`bun run dist:dir:both` builds Next once, prepares locked arm64/x64 dependencies
in `.next/target-modules`, then packages and signs both architectures at the
same time, each from its own `.next/electron-app-<arch>` staging directory
(`CORTEX_MACOS_PARALLEL_PACKAGING=0` packages them one after another). The
architecture, bundle-budget and launch checks still run per app; the launch
smokes run one at a time after packaging, because the Rosetta x64 smoke timed
out while competing with signing. `node
scripts/build-macos-architectures.mjs --arch arm64|x64` packages one architecture
for debugging; `release-macos-local.sh <tag> --arch arm64|x64` never publishes a
single-arch debug result. Default local/Builder releases require both.

The macOS signer ignores only the reviewed non-executable resource extensions
declared by `electron-builder.config.cjs`. Electron's signer otherwise treats
binary-looking locale packs, images, fonts, model weights and WebAssembly as
individual code and timestamps them one by one; the final app signature already
seals those bytes. `afterPack` removes accidental executable bits from exactly
that static allowlist. `verify-macho-arch` rebuilds the ignore match set for
every bundle, rejects ignored Mach-O/native containers or executable files,
samples every ignored extension for an accidental individual signature, and
runs strict deep signature verification when the app is signed.

Run `bun run verify:intel-mac`, then `node scripts/verify-macho-arch.mjs
<app> <arch>` and `node scripts/verify-bundle-budget.mjs <app> --arch <arch>`.
`node scripts/verify-macos-app-smoke.mjs <app> <arch>` loads PTY/sharp under the
packaged Electron ABI, uses a marked temporary `CORTEX_MACOS_RELEASE_SMOKE_DIR` to isolate appData,
launches its own app/state/port and checks About, then
allows managed Node/npm probes and the first workspace render up to three
minutes under Rosetta, and reaps
only its own process group. An Intel host can only statically verify
arm64; Apple Silicon needs Rosetta for the x64 native/startup probes. This does
not prove Intel hardware performance, TCC permissions or provider auth.

CI uses native `macos-15`/`macos-15-intel` runners, Node 22, Bun 1.3.14 and an
8 GB Next heap. `smoke-intel` installs the local release assets and exercises
the packaged path before either repo is published. Support is generated once
and checked to contain no Mach-O. Both zips must exist before upload; private
source then public distribution releases are staged as drafts, uploaded fully,
then made visible as prereleases until the maintainer sets repository variable
`INTEL_MAC_RELEASE_QUALIFIED=true` after physical acceptance. Subsequent tag
releases are stable but retain every dual-architecture/smoke gate. Existing published tags must not be retried
in place. Promote the first Intel prerelease after the physical tester guide
passes; keep the two-architecture gate for future stable releases.

The macOS SDK and the linker must come from the same toolchain. The macOS 27
SDK declares an `arm64e.x1` target that older linkers reject (`tapi error:
malformed file … unknown architecture`), so Xcode 26.5's `ld` cannot link
against the Command Line Tools 27 SDK. Use one matched pair: for SDK 27 set
`DEVELOPER_DIR=/Library/Developer/CommandLineTools` (Command Line Tools 27,
`ld-27037`) and leave `SDKROOT` unset; Xcode 26.5 with its own 26.5 SDK also
works. Both build, launch-smoke and notarize arm64 and x64. The Command Line
Tools 27 Swift toolchain no longer ships x86_64 slices of the
`libswiftCompatibility56`/`libswiftCompatibilityConcurrency` back-deploy shims,
so `build-installer.sh` compiles the installer with
`-runtime-compatibility-version none`; it uses no Swift concurrency, so the
shims only added unused task-API overrides. Do not hardcode an SDK path in
production scripts.

