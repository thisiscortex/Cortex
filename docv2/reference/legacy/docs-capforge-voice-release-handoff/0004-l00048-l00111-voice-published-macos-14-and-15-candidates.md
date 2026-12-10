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

