## §11 How a release works

- Builds run on the owner's machines, never in GitHub Actions (no credits; do
  not wait on it). Pushing a `cortex-v*` tag matches
  `.github/workflows/release.yml`; with no credits it does not run. If credits
  return, check `gh run list --workflow release.yml --limit 3` and ask the
  owner whether to cancel it.
- The dist repository holds only installers and built assets, so GitHub's
  automatic "Source code" archives contain no Cortex source.
- **The tag is the version.** There is no version file to bump or commit:
  `package.json` stays `1.0.0`; each script writes tag, commit, build time and
  `publishRepo` into `version.json` only for the build and restores it.
- **Draft release candidate** (`scripts/release-candidate.mjs`): each full run
  opens the candidate before building; the first creates a draft named
  `<tag> (release candidate)`, the other joins it (two simultaneous drafts
  converge on the oldest). The draft body carries
  `<!-- cortex-builder-source <source-repo>@<commit> -->`; a run from another
  commit is refused. `install.sh` (macOS) and `installer-artifacts.json`
  (Windows) are each platform's last upload and mark it finished. `finalize`
  publishes the draft as Latest only when every platform in
  `CORTEX_RELEASE_REQUIRE` is complete, including both installers. Drafts are
  invisible to `releases/latest`, the updater, the install scripts and the
  Drive links.
- `support.tar.gz` is shared: the first upload wins, the other run keeps it,
  and `finalize` rewrites only that checksum in `installer-artifacts.json`; any
  other checksum mismatch blocks publication.
- A release already published but not Latest (an old Windows script created it
  directly) is marked Latest once both platforms are on it, unless a newer one
  already is.

| Platform | Assets (the last one marks the platform finished) |
| --- | --- |
| macOS | `Cortex-arm64.zip`, `Cortex-x64.zip`, `support.tar.gz` (shared), `Cortex-Installer.dmg`, `install.sh` |
| Windows | `Cortex-win-x64.zip`, `support.tar.gz` (shared), `install.ps1`, `Cortex-Installer.exe`, `installer-artifacts.json` |

`BUILD_DMG=1` and `BUILD_EXE=1` are defaults; never turn them off for a
production release, or the draft never publishes.

Platform requirements. macOS: Apple Silicon with Rosetta 2, Developer ID
Application identity, `~/signing` (`notary.env` + `.p8`; the DMG is built with
`REQUIRE_NOTARIZATION=1`), `SENTRY_AUTH_TOKEN_CORTEX` in the release clone's
`.env.local`, a GitHub credential (`GITHUB_TOKEN` or the Keychain). Windows:
Node `>=22.12 <23` (PATH, `CORTEX_RELEASE_NODE_BIN`, or
`%LOCALAPPDATA%\cortex-release-tools\node-v22*`), Bun as pinned in
`packageManager`, .NET 8 SDK, Developer Mode or an elevated shell (symlink
checks), `GITHUB_TOKEN`/`GH_TOKEN` or the git credential helper, a GitHub URL
`origin` (the Windows script does not follow local-path origins; otherwise set
`SOURCE_REPO`), and the token in that checkout's `.env.local`. The EXE is
unsigned unless `SIGN_PFX` + `SIGN_PFX_PASS` or `SIGN_THUMBPRINT` is set there
(`build-installer.ps1`); SmartScreen warnings are expected today.

The macOS and Windows standalone steps default to Next Turbopack inside
`scripts/next-build-low-memory.mjs`; `--webpack` remains a local diagnostic fallback.
The desktop wrapper prunes trace manifests before standalone copying, removes
machine-local direct copies immediately afterward, injects matching Sentry Debug
IDs once, and then runs the existing asset/package gates. A fallback build is not
permission to continue a release after the normal Turbopack path fails: stop and
diagnose the failed preflight/build gate.

If trace-stash restoration reports `paths were recreated: .next-dev`, a dev
server recreated output while the build ran. The build wrapper now keeps the
active `.next-dev` and preserves the previous copy in a logged
`.<checkout>.next-dev-preserved-<uuid>` sibling, including on stale-stash
recovery. Do not delete the original stash to unblock a release. Source fixes
still require a new version under §15; do not move an existing pushed tag.

macOS signing skips individual timestamps only for the reviewed static-resource
extensions in `electron-builder.config.cjs`; the enclosing app signature still
seals them. The per-architecture Mach-O gate rejects ignored executable/native
code and runs strict deep signature verification.

