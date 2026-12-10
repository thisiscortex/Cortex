# Cortex Call Audio macOS driver scaffold

This directory is a clean-room source and build scaffold for the optional
`CortexCallAudio.driver` Core Audio HAL plug-in. It is not an installer,
release artifact, signed binary, or proof of a usable call-audio route.

## What it builds

The bundle advertises four canonical directional virtual endpoints at 48 kHz,
stereo float PCM:

| Device | Stable UID | advertised Core Audio direction |
| --- | --- | --- |
| `Cortex AI Voice` | `com.local.cortex.call-audio.ai-voice` | output |
| `Cortex Phone Mic` | `com.local.cortex.call-audio.phone-mic` | input |
| `Cortex Call Output` | `com.local.cortex.call-audio.call-output` | output |
| `Cortex Call Capture` | `com.local.cortex.call-audio.call-capture` | input |

The names and UIDs deliberately match the TypeScript Call Audio contract in
`lib/local-concierge/call-audio-runtime.ts`. In its normal build the driver
refuses to start I/O with `kAudioHardwareNotReadyError`; it has no helper,
process tap, mixer, network capability, or Phone/FaceTime control. That
refusal is intentional: installing a source scaffold must not silently turn an
ordinary call into silence or claim that a realtime bridge is live.

The endpoints form two one-way SPSC routes in the explicit development-live
build. Chromium/Realtime selects `Cortex AI Voice` as its exact output while the
user selects `Cortex Phone Mic` as Phone's microphone. The user selects
`Cortex Call Output` as Phone's output while Chromium uses exact-device
`getUserMedia` from `Cortex Call Capture`. This requires no Phone UI automation
and does not change a default device. The original two names and UIDs remain
compatible.

The HAL object tree is explicit: the plug-in owns the four devices, every
device owns its single directional stream in global and matching directional
scope, and streams own no children. `OwnedObjects` honors class qualifiers,
each device reports itself in `RelatedDevices`, and all four devices are
visible (`IsHidden == 0`). Streams begin active and expose the standard
settable `IsActive` enable bit independently of `DeviceIsRunning`; changing it
does not bypass the normal fail-closed `StartIO` gate or alter live-build client
ownership.

## Build and verify

On a Mac with Xcode's macOS SDK installed:

```sh
make verify
```

The verifier runs `plutil`, compiles and links an unsigned temporary `.driver`,
loads it with a local object-tree/property contract probe, and removes the
temporary artifact. It never installs to `/Library/Audio/Plug-Ins/HAL`, launches Phone/FaceTime,
changes an audio device, requests a privacy permission, or emits a package.

For a local inspect-only bundle, use:

```sh
make build OUT_DIR=/absolute/temporary/output
```

`OUT_DIR` must be an explicit disposable path outside a release workflow. The
bundle remains unsigned and must not be copied into the system HAL directory.

For a development-live bundle and its hermetic lifecycle/PCM probe:

```sh
make verify-live-dev
make build-live-dev OUT_DIR=/absolute/temporary/output
```

This build is compile-gated with the sole live/release switch
`CORTEX_CALL_AUDIO_LIVE_IO=1`. Legacy `CORTEX_CALL_AUDIO_EXPERIMENTAL_*`
inputs are rejected instead of silently producing an ambiguous artifact. It owns
a bounded registry of up to 64 Core Audio Host clients per endpoint so passive
observers do not block the real media client. Exactly one registered client can
own started I/O on an endpoint; other registered clients cannot start, stop, or
enter that owner's callback path. Adding or removing a passive observer does
not reset or interrupt a running route. Removing the active owner force-stops
the endpoint while retaining other registrations. Mismatched lifecycle calls
fail closed, the monotonically increasing odd/even lifecycle epoch defeats
stop/start ABA, and every actual I/O ownership transition resets transient PCM.
Audio callbacks are allocation-free and never take the control mutex. It is
still unsigned, uninstalled, and the build rejects system-owned output paths.
All four devices use one monotonic host-time anchor and zero-timestamp grid;
timestamp polling never advances time and route peers share the same seed.

`scripts/build.sh` writes bundle versions before any signing boundary. An
ordinary local build is always `CFBundleShortVersionString=0.0.0` and
`CFBundleVersion=0`. A versioned build must provide both explicit inputs:

```sh
CORTEX_CALL_AUDIO_RELEASE_VERSION=1.2.3 \
CORTEX_CALL_AUDIO_BUILD_NUMBER=42 \
CORTEX_CALL_AUDIO_LIVE_IO=1 \
./scripts/build.sh /absolute/temporary/output
```

The release pipeline uses that exact contract; it must not patch a signed or
about-to-be-signed bundle after the build.

For an explicitly authorized local test Mac, a separate developer command can
wrap that live build in an unsigned Installer package without touching the HAL
directory itself:

```sh
make build-dev-package \
  PKG_PATH=/absolute/scratch/CortexCallAudioDevelopment.pkg
```

The command builds in a private temporary directory, ad-hoc signs the driver,
verifies that signature, and emits an unsigned `.pkg`. It never runs
`installer`, copies into `/Library`, restarts Core Audio, or opens Phone. The
operator must open the package in macOS Installer and approve the system change,
then restart the Mac. This path is development-only and is not a substitute for
the Developer ID, notarization, receipt, update, and uninstall work below.

## Production release pipeline

The credentialed, fail-closed release path is documented in
`release/README.md`. `make build-release` requires explicit matching Developer
ID Application and Developer ID Installer identities, exact Team ID, and an
authenticated `notarytool` keychain profile. It builds the live driver, uses
hardened runtime and timestamping, emits a script-free component package,
notarizes/staples/validates it, and publishes SHA-256 plus release receipt
metadata only after every gate succeeds. It never installs or removes the
driver.

The release policy can be checked without credentials or mutation:

```sh
make verify-release-pipeline
```

This does not make the current source automatically releasable. The checked-in
manifest remains `releaseAllowed: false`, and a real release additionally
requires the product-level controlled-call proof below.

## Remaining product release work

1. Complete real-HAL latency, drift, device-loss, echo, and simultaneous-route
   testing for the implemented development-only SPSC/ownership/epoch foundation.
2. Make the HAL driver and helper work together without a client-HAL call from
   the plug-in process. The Core Audio header explicitly restricts plug-ins
   from calling the client HAL API.
3. Have the Electron-owned installer validate the emitted package receipt,
   hashes, bundle, code signature, and device UIDs before and after mutation.
4. Implement the authenticated, in-use-aware uninstall lifecycle specified in
   `release/README.md`; no unsafe root removal script is shipped here.
5. Obtain a real controlled-call proof before enabling any GPT Realtime route.

No source, binary, patch, identity, or license from BlackHole, WhatsApp/WA,
CallBot, or another installed virtual-audio driver is used by this directory.
