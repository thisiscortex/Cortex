#### Application qualification

The Windows release path is a gate, not only a packaging command:

```powershell
bun run verify:windows
bunx tsc --noEmit
bun run build:standalone
node electron/write-app-manifest.mjs
bunx electron-builder --config electron-builder.config.cjs --win --dir --publish never
bun run verify:windows-unpacked
git diff --check
```

Windows release discovery skips newer macOS-only releases, drafts, prereleases,
and partial uploads. Publish the target architecture's `Cortex-win-x64.zip` or
`Cortex-win-arm64.zip`, plus `support.tar.gz` and `install.ps1`, together on a
stable public release to make it eligible. The app
update check and installer both paginate the GitHub Releases API; anonymous API
rate limits or network failures fail clearly instead of selecting an unverified
tag. `CORTEX_VERSION` still pins an exact release without fallback. The in-app
updater pins both its installer script and artifacts to the selected Windows
release. `bun scripts/verify-windows-app-release.ts` (also run by
`bun run verify:app-update`) covers mixed-platform releases, incomplete
uploads, pagination, API failures, and the PowerShell selector on Windows
without installing or replacing the app. Sync the updated raw `install.ps1`
through **Sync installers to dist repo** to update the executable installer's
bootstrap; existing app builds receive the updater change with their next
Windows release.

For a Windows-only qualification release, publish complete Windows assets with
`gh release create ... --latest=false`. Preserve the existing macOS latest
pointer; do not copy old Mac binaries under a new version. Qualify the fixed
starter once, publish a newer Windows target, then use the real automatic popup
and its install button. Require persisted installer completion plus the
reopened app's `/api/about` version, rather than treating a click or manual
recovery install as proof. `verify:app-update` includes the mounted Electron
popup and physical Windows PowerShell parent-exit tests; its POSIX regression
asserts that a normal background bootstrap exit is not an installer failure.
The native About fixture loads the production sandboxed preload and clicks
**See logs** before and after a reload, checking the exact persisted path at
the Electron IPC boundary. Packaged verification additionally requires a real
file-manager reveal from the native menu's About window.

`bun run verify:voice-windows-install` covers the trusted native action,
single-flight progress, staged environment rollback and model integrity.
For a real download/install proof, run
`bun run verify:voice-windows-install:live <absolute-packaged-scripts-dir> <absolute-Python-3.12-executable>`.
It creates fresh temporary environments, invokes actual native setup, verifies
Pocket PCM, and sends generated speech through the authenticated Whisper
bridge. Evidence is retained in its printed temporary root; this test does not
use the microphone or replace the user's installed voice environment.
The manual **Verify Update and Voice Compatibility** workflow runs the updater,
native artifact paths, voice policy, typecheck and production bundle on a real
macOS runner without publishing or moving any release pointer.

`release-windows-local.ps1` builds this host's architecture by default and takes
`-TargetArch x64|arm64` to cross-build another one; the script fails rather than
publishing a host-arch build under the requested arch's asset name. Publication
requires the target executable to run on the release host so the packaged gates
can pass. The output directory and the executable PE architecture must agree.
The Windows unpacked verifier supplies a marked live-owner temporary Electron
appData directory, so smoke can run alongside the installed Cortex application
without sharing its profile or singleton. Old packages lacking this isolation
must be rebuilt before they can pass smoke while the installed app is running.

Operator commands (`-BuildOnly`, `-PublishOnly`, parallel run with macOS) are in
[RELEASE.md](RELEASE.md); the internals below explain what the script checks.

The operator must already have the requested tag checked out. The script never
fetches, creates tags, or changes branches. It selects Node `>=22.12 <23` from
`CORTEX_RELEASE_NODE_BIN` (an executable or directory), PATH, or an existing
isolated `%LOCALAPPDATA%\cortex-release-tools\node-v22*` runtime. It does not
change the global Node default. Build mode requires the exact Bun version from
`packageManager`, supplies a minimum 8192 MiB Node heap while retaining larger
limits and other Node options, sets `CI=1`, and uses an empty temporary
HOME/USERPROFILE so Next tracing avoids real profile junctions and state.
The heap options are removed for packaged Electron smoke, whose runtime rejects
the Node build flags, and restored for subsequent Node build commands.
PowerShell 5.1 and 7 are supported; built-in Utility and Archive modules are
loaded before building, including when a PS5 child inherits a PS7 module path.
Use `pwsh -NoProfile -File` where Windows PowerShell execution policy blocks
local scripts; the release script does not modify machine execution policy.

Only an unstaged `version.json` matching the generated four-field release stamp
schema is permitted in an otherwise clean tracked tree. All other tracked edits,
including staged version edits, block the release. The stamp's original bytes,
caller directory and every changed process environment variable are restored on
success or failure. `.cortex-run/windows-release.lock` prevents concurrent local
release builds. Publication credentials are withheld from build subprocesses,
and Electron packaging always passes `--publish never`.

Before any asset replacement, the script runs the Windows unpacked application
smoke, the packaged transcript worker with its parser oracle enabled, packaged
trading safety, and `verify-windows-release-artifacts.mjs`. The archive gate
checks exact tag/commit/publication repository, baked product identity, executable
architecture, ZIP entrypoints and standalone state policy, shared support bundle
Unix line endings, and installer checksums. `-PublishOnly` reruns these gates
against existing output and skips dependency installation/building; it requires
the matching unpacked application as well as the archives. `BUILD_EXE=1` also
binds the optional installer to its checksum declaration.

GitHub repository access and the shared draft release candidate (see Release
notes) are opened before a full build: the script joins the draft the macOS run
created or creates it, and refuses a tag already published with Windows assets
or a draft from another source commit. Uploads require matching GitHub SHA256,
size and uploaded state, including a metadata readback; identical existing
assets are reused. A `support.tar.gz` already on the release (normally the macOS
bundle) is kept rather than replaced. The checksum declaration is published
last, then the release candidate publishes the release if macOS has finished
too; otherwise the macOS run publishes it. The ZIP is written entry by entry
with `/` separators, because Windows PowerShell 5.1's `Compress-Archive` stores
`\` paths that the archive gate rejects. Keep the distribution repository's raw installers
synced through **Sync installers to dist repo**, as described above; this script
publishes release assets and does not change that repository's source branch.

`bun run verify:windows-local-release` runs the actual entrypoint in temporary
fixtures with substituted build commands and GitHub responses, plus real ZIP/tar
mutation cases. It covers restoration, interrupted stamps, failed build/smoke
gates, foreign releases, joining and publishing the release candidate, upload
integrity and publication resume without real publication. Run the PowerShell fixture separately under
Windows PowerShell 5.1 when qualifying that host. These fixtures supplement the
real packaged gates; they do not claim a new production build or publication.

`verify:windows` covers setup qualification, portable provider fixtures,
line-ending/path behavior, updater selection, private ACLs, PTY and
computer-control lifecycle, browser-skill parsing, the offline conversation,
turn-control, steering, and realtime handoff gates, and explicit fail-closed
CapForge/CuaDriver/Comp AI CRM results. `verify:realtime-relay` remains a
manual release smoke because it requires an authenticated Codex live turn.
Browser UI checks run against an owned Next server in Windows CI and discover
`CHROME_PATH` first, then installed Chrome or Edge. The unpacked verifier starts a deterministic loopback
Ollama-compatible fixture and launches `Cortex.exe`; the packaged application
must load its root/status routes, discover a model, traverse the real local LLM
adapter for one response, reach both native bridges, create/resize/exit/recreate
a PTY, inspect required assets, shut down, and leave no packaged process behind.

The smoke is not a substitute for hardware checks. Real microphone,
display-capture exclusion/click-through, wallet approval, signing, and branded
installer behavior require their corresponding manual environment. Windows
publication depends on `.github/workflows/verify-windows.yml`; shared launcher,
process, dependency, typecheck, and build regressions run separately on macOS
without changing signing/notarization.

Release dependencies are deliberately pinned to Next 15.5.21, tar 7.5.22, and
ws 8.21.3, with direct-version parity enforced across both lockfiles. The
reviewed `npm audit --omit=dev` exceptions are Next 15's exact PostCSS and Sharp
lines (a fix requires the separately scoped Next 16 migration), Puppeteer's
unfixed `extract-zip` browser-provisioning path, and nut.js/Jimp's unfixed
`file-type` malformed-media denial of service. Release CI rejects critical
runtime advisories; `plans/windows-release-readiness/04-dependencies-and-security.md`
records dependency paths, reachability, and mitigations for the current
high/moderate exceptions.

