# CapForge and local voice release handoff

> **CapForge portion superseded (2026-11-26).** CapForge externalization and
> Core legacy removal completed with app release v2.4.4; see
> `plans/capforge-externalization/README.md`. The local-voice evidence below
> remains historical release context and is not a current CapForge checklist.

Last updated: 2026-09-29. This is the continuation checklist for a macOS
machine that has a usable **Developer ID Application** identity. Run it from
checkouts already on their intended branch; this handoff does not authorize a
branch, worktree, tag, or release operation by itself.

## Proven starting point

The following `main` commits are pushed and are the source baseline:

| Repository | Commit | Proven locally |
| --- | --- | --- |
| `thisiscortex/Cortex-AI` | `33e4df2476fd09a9c65eb020fedf7e7f8b4a9ed9` | Typecheck, production Next build, CapForge Store/CLI/provider verifiers, browser bridge verifier, App Store card through Computer Use |
| `thisiscortex/cortex-app-capforge` | `1c6c4a176845ff847d1dbef1858054154c61958d` | App-owned shell, renderer r10, MCP bundle, headless activation, persisted-job recovery, playback, word seek, SRT/VTT export through Computer Use |
| `thisiscortex/cortex-voice-runtime` | `103f9b4578293095a7dea3d5e15805ebc76b0317` | Separate STT/TTS source plus macOS 14/15 qualification workflow and local candidate documentation |

On the release machine, fetch and fast-forward each existing checkout, then
confirm `git rev-parse HEAD` matches the table. Preserve any dirty files; do
not stash, reset, or commit unrelated work to make the checkout appear clean.

## Inputs that must exist outside Git

- A keychain identity whose name begins with `Developer ID Application:` and
  whose Team ID is the intended release team.
- Exactly one notarization credential strategy. Prefer an existing
  `notarytool` keychain profile; never put its password, API key, `.p8`, or
  keychain material in either repository.
- GitHub write access to the private CapForge repository and the public voice
  runtime repository.
- The App Store registry Ed25519 private key, stored outside the repositories
  with owner-only permissions.
- An explicit decision for the CapForge production version. The current
  development identity is `2.4.0-cortex.1`; the production registry flow
  requires the manifest version and `v<version>` tag to use the supported
  release version syntax. `2.4.1` is the suggested next version, but do not
  apply it without confirming that release number.
- An explicit redistribution decision for the Jarvis clone. Either document
  the right to redistribute it, publish a separately licensed voice pack, or
  keep clone creation user-provided. Do not upload the current clone merely
  because local PCM verification passed.

## Voice: published macOS 14 and 15 candidates

The immutable `v0.1.1-macos14-15` release is now a final, non-prerelease
GitHub Release. Its four archives and four adjacent metadata files match the
byte counts and SHA-256 values below. Core selects the exact macOS 14, 15, or
26 artifact; the real target-OS microphone/playback matrix remains required
before the fallback can be removed.

The four archives and their adjacent `.release.json` files are ignored build
outputs, not Git files. On the machine where they were qualified they are under
`/private/tmp/voice-ci.CtsOPY/voice-macos-{14,15}/`; transfer all eight files
to durable encrypted storage before that temporary directory is lost. If the
successful GitHub run `36522319321` still retains its artifacts, downloading
those exact artifacts is equivalent. Do not rebuild and silently reuse these
hashes.

| Asset | Bytes | SHA-256 |
| --- | ---: | --- |
| `cortex-voice-stt-0.1.1-darwin-arm64-macos14.tar.gz` | 283213475 | `6cf17a2d015540c0ac217afbd2e9493b3de8a8f0271c31939522ee84febff0c4` |
| `cortex-voice-tts-0.1.1-darwin-arm64-macos14.tar.gz` | 207124985 | `24f17878263082548fcee6d16d9e5b2cd44f34aed2b3a8f268a9044d71ecb826` |
| `cortex-voice-stt-0.1.1-darwin-arm64-macos15.tar.gz` | 283208555 | `de19d4cb1e25edc09abb00bfd27db4dc4ce48e44b815f23aeb3fb52141c252e6` |
| `cortex-voice-tts-0.1.1-darwin-arm64-macos15.tar.gz` | 207127906 | `0ebf224de4f242b814021cab2b734abe0944a90e4aa28371b81f6126fc0619f0` |

From `cortex-voice-runtime`, verify every archive before publishing:

```sh
npm run verify
node scripts/verify-release.mjs /absolute/candidates/cortex-voice-stt-0.1.1-darwin-arm64-macos14.tar.gz
node scripts/verify-release.mjs /absolute/candidates/cortex-voice-tts-0.1.1-darwin-arm64-macos14.tar.gz
node scripts/verify-release.mjs /absolute/candidates/cortex-voice-stt-0.1.1-darwin-arm64-macos15.tar.gz
node scripts/verify-release.mjs /absolute/candidates/cortex-voice-tts-0.1.1-darwin-arm64-macos15.tar.gz
```

Only after the user explicitly authorizes the tag operation, create the
immutable tag `v0.1.1-macos14-15`, push that tag, and create a non-draft,
non-prerelease GitHub Release containing the four archives and four metadata
files. Read the release back with `gh release view --json assets,isDraft,isPrerelease,url`
and compare every remote asset name and byte count with the table.

After the release exists, update and commit these Cortex files together:

- `electron/voice-runtime-install.js`
- `electron/voice-runtime-install.test.js`
- `scripts/verify-voice-runtime-installer.mjs`

The selector must choose the exact macOS 14, 15, or 26 artifact and must leave
macOS 13, Intel macOS, Windows, missing releases, and failed downloads on the
existing fallback. Do not merge a pin to an unpublished tag. Minimum checks:

```sh
node --test electron/voice-runtime-install.test.js
bun run verify:voice-passive-capability
bun run verify:realtime-voice
bun run verify:realtime-voice:packaged
bunx tsc --noEmit
bun run build
```

On real macOS 14 and 15 Apple Silicon machines, additionally install the exact
release through `scripts/verify-voice-runtime-installer.mjs`, complete one real
microphone turn, produce local TTS PCM with the approved voice profile, exercise
Stop during work, and confirm the worker exits after idle. A simulated UI or a
macOS 26 compatibility run is not target-OS proof.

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

## Private registry and production ladder

The hosted `thisiscortex` project must map app id `capforge` to the numeric
repository ID returned by:

```sh
gh api repos/thisiscortex/cortex-app-capforge --jq '.id'
```

The previous deployment of that mapping was blocked; fix the deployment before
changing Cortex Core. The signed registry entry must use the private GitHub API
release-asset URL, exact bytes/SHA-256, allowed redirect hosts, and
`authorization: github-source-token` for `capforge`. Sign with the external
Ed25519 key, run the registry and GitHub-source-token verifiers, deploy, then
read back both live endpoints. A local file or successful Vercel build is not
live registry proof.

Continue the remaining production ladder with no
`CORTEX_APP_SOURCE_CAPFORGE` override. Step 1 and a native-health/CLI-read/final
uninstall subset of steps 4–6 have passed in an isolated production-path run;
the real UI/provider/update cases remain pending:

1. Clean signed-registry install.
2. Open from the Store and complete one real WhisperX transcription.
3. Playback, word seek, transcript edit, SRT/VTT export, close/reopen, and
   checkpoint recovery.
4. Headless MCP list/read plus an approval-gated mutation from a real provider
   turn.
5. Same-version repair, N to N+1 update, busy-job refusal, failed-update
   rollback, restart, Deactivate, reinstall, and final uninstall.
6. Confirm jobs and user exports follow the declared retention policy and that
   shell, daemon, sockets, and ports are gone after idle/uninstall.

## When Core legacy code may be removed

Do not remove the bundled voice fallback or legacy CapForge installer, native
host, MCP route/script, packaging assertions, or state readers until the live
release ladder above passes. Before deletion, promote the final state migration
and rollback behavior into `docs/ARCHITECTURE.md`, `docs/INTERFACES.md`,
`docs/DATA_AND_STATE.md`, `docs/FEATURES.md`, and `docs/CODEBASE_MAP.md`.

The extraction is complete only when a clean packaged Cortex build contains no
CapForge product source/runtime and no local STT/TTS helper/model/profile,
text-only startup creates no related process, independent app/runtime updates
work without rebuilding Cortex, and the signed production install, rollback,
uninstall, microphone, playback, provider-tool, and idle-process proofs all
pass.
