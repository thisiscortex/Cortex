# Cortex Call Audio release policy

`scripts/build-release.sh` is the only production artifact path. It is
deliberately separate from `build-dev-package.sh`: the latter remains an
unsigned, ad-hoc, local-test package and can never satisfy these release gates.

## Required release inputs

All values must be explicit; the script does not discover, guess, or fall back
to an ad-hoc identity:

```sh
export CORTEX_CALL_AUDIO_RELEASE_VERSION=1.0.0
export CORTEX_CALL_AUDIO_BUILD_NUMBER=1
export CORTEX_CALL_AUDIO_TEAM_ID=ABCDE12345
export CORTEX_CALL_AUDIO_APPLICATION_IDENTITY='Developer ID Application: Example Corp (ABCDE12345)'
export CORTEX_CALL_AUDIO_INSTALLER_IDENTITY='Developer ID Installer: Example Corp (ABCDE12345)'
export CORTEX_CALL_AUDIO_NOTARY_PROFILE=cortex-call-audio-notary
export CORTEX_CALL_AUDIO_RELEASE_DIR=/absolute/private/release-output
make build-release
```

The keychain profile must already have been created by a release operator with
`xcrun notarytool store-credentials`. Do not place Apple ID passwords, app
passwords, API private keys, or issuer credentials in repository files or
environment variables consumed by this script.

The pipeline authenticates the notary profile before building, compiles the
live four-endpoint driver, writes the declared bundle/build versions, signs it
with hardened runtime and a secure timestamp, verifies its exact bundle ID,
Team ID, version, and Developer ID Application authority, builds a script-free
component package, signs it with the exact Developer ID Installer authority,
submits it to Apple, requires `Accepted`, staples and validates the ticket, and
requires Gatekeeper assessment. Only then does it publish:

The package component policy makes the bundle non-relocatable, requires its
strict bundle identifier, compares versions, and uses atomic `upgrade`
replacement rather than merging stale files into the new driver.

- `CortexCallAudio-<version>.pkg`
- `CortexCallAudio-<version>.pkg.sha256`
- `CortexCallAudio-<version>.release.json`

The JSON is release receipt metadata. It records the package receipt ID,
signing policy, notarization submission ID, hashes, install path, and all four
canonical device names, UIDs, and directions. The checked-in
`manifest.template.json` remains `releaseAllowed: false`; it is a policy
template, never evidence that an artifact passed release.

The emitted schema is version 1. `package` includes exact file, identifier,
version, Team ID, SHA-256, and notarization submission ID. `driver` includes
exact bundle ID, bundle version, short version, Team ID, fixed install path,
executable SHA-256, and `Info.plist` SHA-256. `receipt` repeats the exact package
ID/version and script/ownership policy. `canonicalDevices` is an ordered array
of the four exact name/UID/direction triples. This manifest is intended to be
embedded and protected as a code-signed application resource; a loose manifest
download is not trusted release policy. No detached signature is emitted yet,
because there is no separately managed manifest-signing key or verified
runtime trust path in this scaffold.

`receipt.schema.json` is the machine-readable JSON Schema for this contract.
Consumers must still enforce cross-field equality: top-level release version,
package version, driver short version, and receipt package version must match;
top-level build number and driver bundle version must match; and every Team ID
field must match the Team ID pinned by the signed application.

`scripts/build-release.sh --preflight` validates every required input, exact
identity role and Team ID, release/build version, output safety boundary,
notary profile name, and required Apple tool without reading the keychain,
using the network, building, or writing anything. A normal release repeats
those checks and then authenticates both identities and the notary profile.

Run `make verify-release-pipeline` without credentials to test the rejection
policy. It proves empty, ad-hoc, unsigned, wrong-role, wrong-team,
non-hardened-runtime, untrusted-package, and non-Accepted notarization fixtures
cannot pass. It performs no keychain, network, package, or system mutation.

## Update and uninstall ownership

Updates must continue to use package receipt ID
`com.local.cortex.call-audio.pkg`, bundle ID `com.local.cortex.call-audio`, and
the exact destination
`/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver`. A release must never use a
second receipt to overwrite the bundle, install beside it, or adopt a foreign
driver. The package has no preinstall/postinstall scripts, so installation is
owned by macOS Installer and its receipt/BOM rather than arbitrary shell code.

No production uninstall script is shipped. Safe removal needs an authenticated
app-owned flow that does not exist in this native scaffold: it must verify the
receipt, exact path, bundle ID, Team ID, and on-disk hash; prove no Core Audio
client is using any endpoint; obtain explicit administrator authorization;
remove only files owned by that receipt; restart/reload Core Audio through a
reviewed lifecycle; verify the endpoints disappeared; and forget the receipt
only after successful removal. Shipping a root shell remover before those
checks exist would turn a narrowly owned driver update into an unsafe system
mutation boundary.
