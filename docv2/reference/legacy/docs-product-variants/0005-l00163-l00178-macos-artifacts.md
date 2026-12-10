## macOS artifacts

Both profiles declare `macArm64Artifact` and `macX64Artifact`: Cortex uses
`Cortex-arm64.zip`/`Cortex-x64.zip`, W3I uses `W3I-arm64.zip`/`W3I-x64.zip`.
The shared release workflow selects W3I for `w3i-*` refs and uses the selected
profile's names/dist repository; the W3I branch must receive this shared change
with its own installer/extension code before W3I release qualification. No
branch operation is implied by implementation or testing on `main`.

Publication requires both zips plus support and Intel smoke; releases are
prereleases until repository variable `INTEL_MAC_RELEASE_QUALIFIED=true` is set
after physical acceptance. Inspect identity/state/extension natives on both
architectures. `verify:macho-arch` rejects any foreign-architecture Mach-O in
the app, including unpacked/standalone dependencies. Local W3I packaging uses
`APP_PRODUCT_ID=w3i`; this does not bring W3I-only extensions into `main`.

