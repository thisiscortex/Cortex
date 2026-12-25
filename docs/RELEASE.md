# Release runbook (Cortex macOS + Windows)

This is an executable runbook for an agent (Codex, Claude) or a person. Run the
steps in order. Each step has the commands, what to **expect**, and when to
**stop**. There is one default flow; do not improvise another. The runbook
(§0–§10) comes first; reference material (§11–§16) comes after it.

Every command matches `release-macos-local.sh`, `release-windows-local.ps1`,
`release/windows-local-common.ps1`, `scripts/release-candidate.mjs` and
`scripts/release-preflight.mjs`. If this page and a script disagree, the script
wins; fix this page in the same change.

## STOP RULES (read before anything else)

Stop and ask the owner, **before any long build**, when:

1. `bun run release:preflight` prints any `FAIL` (missing Sentry token unless
   the owner explicitly requested `CORTEX_RELEASE_SKIP_SENTRY=1`, signing
   material, Developer ID, `gh` auth, a used tag or release, wrong Bun).
2. The owner did not say which version to release and the next number is not
   obvious (§1 prints the highest pushed tag).
3. Nobody can run the Windows step now (§5b). A Cortex release needs both
   platforms; do not start macOS alone without the owner's OK.
4. Any step's output differs from its **expect** line.

Never, unless the owner explicitly asked for it in this conversation:

- run build-only (`CORTEX_BUILD_ONLY=1`, `--arch`, `-BuildOnly`) — it publishes
  nothing, and on macOS it must be redone as a full 20+ minute build;
- move, delete, reuse or retry a pushed tag that has a release (take the next
  version);
- publish, rename, edit or delete a release or draft by hand;
- read, print, copy or ask for secret values in chat (tokens, passwords).

Git: the owner's request to release authorizes exactly the git operations in
this runbook (the release clone `../cortex-release`, the Windows checkout, and
creating and pushing the tag). In the shared main checkout never check out,
pull, stash or switch branches (AGENTS.md branch policy).

## Graphical installers are required

Every Cortex and W3I production release includes a macOS DMG and a Windows x64
EXE, in addition to the ZIPs and command-line installers. This requirement also
applies while the distribution repository is private. A release is complete
only after both graphical installers have been tested and their uploaded
SHA-256 digests match the tested files.

- For a public repository, use the full release scripts with `BUILD_DMG=1` and
  `BUILD_EXE=1`.
- For a private repository, the standard scripts publish the ZIPs and
  command-line installers first. Build the graphical installers separately
  from the same tagged source with `build-installer.sh` and
  `build-installer.ps1`. Configure them for the correct product and
  distribution repository. Use the tag-specific `install.sh` release URL and
  `INSTALL_PIN=1` for the DMG. The EXE uses the product's latest complete
  stable Windows release, so verify its selected tag during qualification.
  After testing, add the DMG and EXE to that release. Preserve its tag, ZIPs,
  and existing assets.

For macOS, verify the mounted app's Developer ID signature, notarization and
stapled tickets, and both architecture slices. For Windows, verify the embedded
payload hashes and report Authenticode status. Open both installers on their
target platforms and test install, first launch, and cleanup in a disposable
environment. While the repo is private, test the authenticated downloads
and verify that an anonymous denial is reported as an error. Record the full
anonymous install as pending and run it after the repository becomes public.

## Release notes (the "What's new" popup)

Before tagging, add an entry to `release-notes.json` at the repo root, keyed by the bare version
(`"tag": "1.0.216"` for `cortex-v1.0.216`). Each item has a `kind` (`new` | `improved` | `fixed`) and
`text` in `en`, `vi` and `fr`. The file ships inside the app (the `/api/release-notes` route imports
it), so it is read offline and always matches the running build.

- After an update, the app shows only a small corner notice ("Updated to vX" with a "See what's new" link).
  Clicking the link opens the full notes dialog: the notes newer than the last version the user saw (stored
  in `<data>/whats-new.json`, which updates never replace), newest first, at most three. Closing either
  the notice or the dialog records the version, so it never shows again.
- A build with no entry in the gap shows nothing and just records the version, so skipping notes on a
  small build is fine. First installs, dev builds (empty tag) and rollbacks never show the popup.
- The popup waits while the installer is still running. `bun run verify:release-notes` checks the
  file (valid entries, en/vi/fr complete, unique tags) and the show-once logic.

## §0 Inputs

- `VERSION`: `X.Y.Z` from the owner, otherwise highest pushed tag + 1 (§1).
- `TAG` = `cortex-vX.Y.Z`. W3I is a different flow: read §14 first.
- Main checkout: `<repo-root>`.
- Release clone (macOS build): `<release-clone>`.
- Cortex retains its existing channel defaults. W3I publishes only to the
  public repository selected by the W3I release profile (§14).

Below, replace `X.Y.Z` everywhere.

## §1 Pre-flight (read-only, about 30 s)

```bash
cd <repo-root>
git fetch -q origin
bun run release:preflight cortex-vX.Y.Z
```

The script changes nothing and prints no secret. It checks: the release commit
(`origin/main`), the highest pushed tag, that the tag is not on origin and has
no release/draft in the dist repo, `gh auth`, `SENTRY_AUTH_TOKEN_CORTEX` in
`.env.local` of the main checkout and of the release clone,
`~/signing/notary.env` (`NOTARY_P8`, `NOTARY_KEY_ID`, `NOTARY_ISSUER_ID`) and
the `.p8` key, a `Developer ID Application` identity in the keychain, Rosetta 2,
the pinned Bun, `verify:release-candidate`, and whether `ssh windows` answers.
The preflight derives its checkout from `import.meta.url` through Node's
`fileURLToPath`; `verify:release-candidate` includes a Windows regression that
rejects duplicated drive roots such as `C:\\C:\\...` and proves Git can spawn
from the resolved checkout.

- **Expect:** last line `PRE-FLIGHT PASSED`. `WARN release clone` (first
  release on this Mac) and `WARN ssh windows` are allowed.
- **If any `FAIL`:** stop; report each FAIL line to the owner (§10 format) and
  wait. For a missing token, ask the owner to add
  `SENTRY_AUTH_TOKEN_CORTEX=<token>` to `.env.local` (not `.env`: the scripts
  never read `.env`, and a plain `SENTRY_AUTH_TOKEN` line there is ignored).
  When the owner explicitly asks to skip Sentry for this release, set
  `CORTEX_RELEASE_SKIP_SENTRY=1` for preflight and both platform scripts. This
  skips only the exact-build source-map upload; it does not remove observability
  from the app.

## §2 Tell the owner and confirm the Windows operator

Send one message: version, commit (short SHA and subject from §1), pre-flight
result, and who will run the Windows step now (§5b). Proceed when the owner has
confirmed the version (or asked for "the next version") and a Windows operator
is available.

## §3 Tag locally and typecheck in the release clone (5–10 min)

First release on this Mac only — create the clone and its `.env.local`:

```bash
git clone -q <repo-root> <release-clone>
grep '^SENTRY_AUTH_TOKEN_CORTEX=' <repo-root>/.env.local \
  > <release-clone>/.env.local
```

(It must be a real clone: the script needs a `.git` directory, so a worktree
does not work.)

Every release:

```bash
cd <repo-root>
git tag cortex-vX.Y.Z origin/main
cd <release-clone>
git fetch -q --force --tags origin
git checkout --detach cortex-vX.Y.Z
git status --short --untracked-files=no
PYAUTOGUI_PYTHON=/nonexistent bun install --frozen-lockfile
bunx tsc --noEmit
```

- **Expect:** `git status` prints nothing; `bunx tsc --noEmit` exits 0 with no
  output.
- The root `postinstall` sets `SETUP_SKIP_INSTALL=1`. Both setup scripts skip
  writes to the installed app config and checkout `.env` in this mode, including
  during the local SDK fallback. Keep explicit setup out of the release clone.
  Leave `CORTEX_BUILDER_RELEASE` unset for direct releases because it changes
  release behavior.
- **While `thisiscortex/cortex-miniapp-sdk` is private**, `bun install` answers
  404 (bun sends no token for a GitHub dependency), here and inside
  `release-macos-local.sh`. Replace the install with
  `scripts/install-with-local-sdk.sh <path-to-cortex-miniapp-sdk-checkout>` (the
  checkout must be clean and at the commit `bun.lock` pins; it leaves
  `package.json` and `bun.lock` untouched) and start the release with
  `CORTEX_RELEASE_SKIP_INSTALL=1` so the script reuses that `node_modules`.
- **If the typecheck fails:** the tag is still local only. Run
  `git tag -d cortex-vX.Y.Z` in the main checkout, report the first errors to
  the owner, and stop. The fix goes on `main`; then restart at §1.

## §4 Push the tag

```bash
git -C <repo-root> push origin cortex-vX.Y.Z
git -C <repo-root> rev-parse 'cortex-vX.Y.Z^{commit}'
```

- **Expect:** the push prints `* [new tag] cortex-vX.Y.Z -> cortex-vX.Y.Z`.
  Record the full SHA; the Windows handoff needs it.
- From here the version is burned: any later source fix needs a new version.

## §5 Start macOS and hand off Windows at the same time

Do both immediately after §4, in the same minute. Never wait for macOS to
finish before handing off Windows: the platform that finishes **last**
publishes, and running them one after another doubles the wall time.

### §5a macOS build (background, 20–40 min)

```bash
cd <release-clone>
./release-macos-local.sh cortex-vX.Y.Z > /tmp/cortex-release-X.Y.Z-macos.log 2>&1
```

Run it as a background job and watch the log. No environment variables are
needed (defaults: production channel, `SIGNED=1`, `BUILD_DMG=1`,
`CORTEX_SIGNING_DIR=$HOME/signing`, 8 GB heap, matched SDK,
`CORTEX_RELEASE_REQUIRE=macos,windows`, dist repo inferred from origin).
If the owner explicitly requested no Sentry source-map upload, prefix the
command with `CORTEX_RELEASE_SKIP_SENTRY=1`.

- **Expect, in order:** `CORTEX_RELEASE_TOOLCHAIN=...`,
  `CORTEX_RELEASE_SOURCE=.../cortex-release@<SHA from §4>`,
  `CORTEX_BUILDER_PHASE=Opening release candidate` within the first minutes,
  then `Installing dependencies`, `Building Cortex`,
`afterPack: verified cortex-git-review-provider-query-v1` for every packaged
architecture,
  `Uploading exact-build Sentry source maps`, `Packaging release assets`,
  `Building DMG installer` (notarization; several minutes),
  `Uploading to release candidate`, `Publishing GitHub release`, and finally a
  release URL plus `CORTEX_BUILDER_RESULT={...}`.
- **If it exits early** (`A Sentry token is required`, `Signed DMG requires
  ...`, `HEAD must point at`, `tracked working tree is not clean`, `A draft
  release for ... was made from another commit`): stop and report; §12 explains
  each. Do not retry with build-only.

### §5b Windows handoff (send now)

How to reach the Windows PC `WINDOWS-PC`: the repository documents no remote
control. The owner's Mac has an SSH alias `windows` in `~/.ssh/config`, but it
is not verified for release use (it timed out when this page was written) and
the PC's checkout path is not recorded here. **Default:** send the block below
to the owner (or to an agent running on that PC) and ask them to run it now.
Once the owner confirms a working remote path and checkout, record both here.

Fill in `X.Y.Z` and `<SHA>` and send verbatim:

````text
Cortex release cortex-vX.Y.Z — Windows step, please start now (macOS is already building).
Tag: cortex-vX.Y.Z   Commit: <SHA>
In PowerShell, in the Cortex checkout on WINDOWS-PC:

git checkout main
git pull --ff-only
git fetch --tags --force
git checkout --detach cortex-vX.Y.Z
git rev-parse HEAD                          # must print <SHA>
git status --short --untracked-files=no     # must print nothing (an unstaged version.json stamp is tolerated)
pwsh -NoProfile -File .\release-windows-local.ps1 cortex-vX.Y.Z -TargetArch x64
(if scripts are blocked: powershell -NoProfile -ExecutionPolicy Bypass -File .\release-windows-local.ps1 cortex-vX.Y.Z -TargetArch x64)

Within a few minutes it must print "CORTEX_BUILDER_PHASE=Opening release candidate".
If it does not, stop it: the checkout has an old script that publishes directly.
Needs: Node >=22.12 <23, bun 1.3.14, .NET 8 SDK, Developer Mode (or elevated shell),
a GitHub credential, and SENTRY_AUTH_TOKEN_CORTEX=<token> in that checkout's .env.local.
For x64 also install stable Rust (MSVC), Visual Studio C++ Build Tools, the Windows SDK
and CMake. The Windows afterPack hook builds Skyreverse from Cargo.lock. Check the
packaged executable and follow docv2/verification/skyreverse-windows.md before release.

If the owner explicitly requested no Sentry source-map upload, set
`$env:CORTEX_RELEASE_SKIP_SENTRY='1'` before the release command.

When it ends, send back:
1. the last 15 lines (including the CORTEX_BUILDER_RESULT line, or the error);
2. the output of:
   git rev-parse HEAD
   Get-FileHash .\Cortex-win-x64.zip, '.\dist-win\Cortex AI Installer.exe' -Algorithm SHA256 | Format-Table Hash, Path
If it failed during upload, do not rebuild; tell me and I will send the -PublishOnly command.
````

- **Expect back:** `CORTEX_BUILDER_RESULT` with the same `commit` SHA and either
  `"published":true` or `"published":false,"waitingFor":["macos"]`.
- **Cross-check the hashes** against the checksums Windows declared on the
  release (`Cortex-win-x64.zip` and `Cortex-Installer.exe` must match,
  lower-cased):
  `gh release download cortex-vX.Y.Z --repo thisiscortex/Cortex-AI -p installer-artifacts.json -O -`

## §6 Watch the release candidate

```bash
gh release view cortex-vX.Y.Z --repo thisiscortex/Cortex-AI \
  --json isDraft,isPrerelease,assets --jq '{isDraft,isPrerelease,assets:[.assets[].name]|sort}'
```

- **Expect:** a draft appears once either run passes `Opening release
  candidate`. The first platform to finish logs `Release candidate
  cortex-vX.Y.Z stays a draft until <other> finishes (missing ...)` with
  `"published":false` — normal, not a failure. The second logs
  `Published cortex-vX.Y.Z as the latest release.`
- Report each platform's upload to the owner as it happens (§10).

## §7 Verify Latest

```bash
gh release view cortex-vX.Y.Z --repo thisiscortex/Cortex-AI \
  --json tagName,isDraft,isPrerelease,assets \
  --jq '{tagName,isDraft,isPrerelease,assets:[.assets[].name]|sort}'
```

- **Expect:** `tagName` `cortex-vX.Y.Z`, `isDraft:false`, `isPrerelease:false`.
  The completed release must contain `Cortex-arm64.zip`, `Cortex-x64.zip`,
  `Cortex-win-x64.zip`, `install.sh`, `install.ps1`, `support.tar.gz`,
  `installer-artifacts.json`, `Cortex-Installer.dmg` and `Cortex-Installer.exe`.
  W3I uses the corresponding `W3I-*` filenames (§14). On a private repository,
  verify the graphical installers again after the separate upload described
  above.
- **Latest:** `gh release view --repo thisiscortex/Cortex-AI` (no tag) must show
  the newest Cortex release. W3I owns Latest in its separate public repository.
- **If it is still a draft or Latest is the old tag:** §15 "Draft stuck".

## §8 Smoke-check the install command (private repository)

Anonymous download links do not work for a private repository. Check the command
users run, with a token that has read access:

```bash
export GH_TOKEN=<token with Contents: read on thisiscortex/Cortex-AI>
curl -fsSL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/thisiscortex/Cortex-AI/contents/install.sh?ref=cortex-vX.Y.Z" | head -5
```

- **Expect:** the first lines of `install.sh`. A user installs the newest Cortex
  release with the same command piped to `bash` (see the header of `install.sh`;
  pin a tag with `CORTEX_VERSION=cortex-vX.Y.Z`). Without a token the same URL
  returns 404.

## §9 Done

Send the final report (§10) with the §7 asset list and §8 results. Leave the
release clone as it is; the next release re-fetches it.

## §10 Report format (every milestone)

```text
cortex-vX.Y.Z @ <short SHA> — FULL release (or: BUILD-ONLY, nothing will be published, no draft)
Tag: local | pushed     Draft: none | open | published as Latest
macOS:   not started | <phase> | uploaded | failed: <error line>
Windows: not handed off | handed to <who> | <phase> | uploaded | failed: <error line>
Next / need from owner: ...
```

Milestones: after §1 (always, and immediately on any FAIL), after §4/§5 (tag
pushed, both platforms started), when the first platform uploads ("draft
waiting for <platform>"), at §9, and on any failure.

---

## §11 How a release works

- Production builds run on the owner's machines. Release workflows are manual.
- Windows can also run on GitHub Actions when the owner asks for it:
  `gh workflow run release-windows.yml --ref w3i-main -f tag=w3i-vX.Y.Z` runs
  `release-windows-local.ps1` from the tag (§14). Add `-f build_only=true` to
  build and verify without touching any release. Publishing needs the
  `DIST_REPO_TOKEN` and `SENTRY_AUTH_TOKEN_W3I` secrets.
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

`BUILD_DMG=1` and `BUILD_EXE=1` are the production defaults for public
repositories. On a private repository, use the separate graphical-installer
build and upload described at the start of this runbook.

Platform requirements. macOS: Apple Silicon with Rosetta 2, Rust (`cargo`, from
rustup; a signed build compiles and bundles the arm64 Skyreverse binary and
fails without it), Developer ID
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

## §12 Build-only vs full release

| | Full release (default) | Build-only |
| --- | --- | --- |
| macOS | `./release-macos-local.sh <tag>` | `CORTEX_BUILD_ONLY=1 ./release-macos-local.sh <tag>`, or any `--arch arm64\|x64` run |
| Windows | `.\release-windows-local.ps1 <tag> -TargetArch x64` | `... -BuildOnly` |
| Opens/joins the draft | yes, before building | **no**; no GitHub access |
| Sentry token | required; source maps uploaded | optional; uploaded only if present |
| macOS DMG + notarization | built and uploaded | **not built** (exits after zipping apps) |
| macOS `support.tar.gz` | built and uploaded | not built |
| Publishes | yes, when the last platform finishes | never |

- **macOS has no publish-only.** Publishing after a macOS build-only run means
  the full script again: a complete rebuild (20+ min) with DMG and
  notarization. Nothing is reused.
- **Windows has `-PublishOnly`.** It skips install/build, re-runs the packaged
  gates on the existing `dist-electron/win-unpacked`, zip, support bundle,
  checksum file and EXE, then joins the draft, uploads and finalizes. It needs
  that build output in the same checkout at the same tag, and it does not
  upload source maps (a `-BuildOnly` build uploads them only if the token was
  present).

Early exits: `A Sentry token is required` → token missing (STOP rule 1).
`Signed DMG requires a signing folder` / `Signed DMG requires notarization` →
`~/signing` incomplete. `HEAD must point at` → wrong checkout state; redo §3.
`tracked working tree is not clean` → release clone edited; inspect
`git -C <release-clone> status`. `already published with
macos assets; use a new tag` → version used; new version. `made from another
commit` → §13.

## §13 Traps

- **Pushed tags are permanent.** Never move one; the candidate refuses a draft
  from another commit (`A draft release for <tag> was made from another
  commit`). Ask the owner, then delete that draft
  (`gh release delete cortex-vX.Y.Z --repo thisiscortex/Cortex-AI`)
  or use a new version.
- **Type errors abort `next build` mid-release** (cortex-v1.0.180 was lost to a
  missing WebSocket type package). §3 typechecks before the tag is pushed.
- **`.env` is not `.env.local`.** Only `.env.local`, only
  `SENTRY_AUTH_TOKEN_CORTEX`, only in the checkout that runs the script (the
  release clone, the Windows checkout). An exported `SENTRY_AUTH_TOKEN` works
  for one run.
- **Old Windows script.** Before the release candidate existed, the Windows
  script published directly. Always pull first and check for `Opening release
  candidate`.
- **The Windows checkout is left detached** at the previous tag; `git pull`
  there fails until `git checkout main`.
- **Release clone origin is the local main checkout**: the tag must exist there
  before `git fetch --tags` (§3 creates it first). `SOURCE_REPO` is followed
  through that checkout's GitHub `origin` (`thisiscortex/Cortex-AI`).
- **Session state must not ship.** v1.0.147–v1.0.161 shipped repository-root
  session state via Next file tracing (fixed in `01b0912e`;
  `electron/standalone-state-policy.js`). If the standalone state policy or
  bundle-content verification fails, investigate the traced path; never weaken
  the state policy. `verify:bundle-budget` reports bundle sizes without hard
  limits; ASAR/unpacked size alone does not block a release.
- **One Windows run at a time**: `.cortex-run/windows-release.lock`.
- `products/cortex/profile.json` `release.distributionRepository` is not read by
  the release scripts: they publish to `PUBLISH_REPO`, which defaults to the
  GitHub origin (`thisiscortex/Cortex-AI`). The in-app updater and the Windows
  installer still read the profile, so they are not yet aligned with it.

## §14 W3I

W3I releases from the **`w3i-main` branch**, whose script copies default to the
W3I profile; `main` cannot release W3I (its identity check rejects it). Read
the `w3i-main` copies of the scripts before a W3I release.

| | Cortex | W3I |
| --- | --- | --- |
| Branch / tag | `main` / `cortex-vX.Y.Z` | `w3i-main` / `w3i-vX.Y.Z` |
| Release repository | Existing Cortex channel defaults | W3I profile, public (Latest) |
| Assets | `Cortex-*` | `W3I-arm64.zip`, `W3I-x64.zip`, `W3I-Installer.dmg`, `W3I-win-x64.zip`, `W3I-Installer.exe` + shared names |
| Token | `SENTRY_AUTH_TOKEN_CORTEX` | `SENTRY_AUTH_TOKEN_W3I` |
| Release clone | `../cortex-release` | `../w3i-release` (tag with `git tag w3i-vX.Y.Z origin/w3i-main`) |
| macOS CORTEX_RELEASE_REQUIRE default | macos,windows | macos,windows |

Source tags and commit provenance stay in the source repository. Both platforms
stamp the same public distribution channel. The tag in the distribution repo
points at its own main branch. Only installers and built assets go there.

To change the W3I owner or repository, edit the single owner/name in
`products/w3i/profile.json` under `release.distributionRepository` on w3i-main.
Run `node scripts/release-repository.mjs --sync` and review the generated
standalone defaults and README. Commit these together. Preflight reads the
profile from the selected release commit, even when launched from main.
The destination must be public, writable and initialized on main. Redirects
and conflicting PUBLISH_REPO values fail the direct release. Builder's personal
distribution repositories remain separate.

Use the local scripts for production. Both wait for the other platform by
default. Build both graphical installers with BUILD_DMG=1 and BUILD_EXE=1.
Confirm Latest with `gh release view --repo "$(node scripts/release-repository.mjs)"`.
Smoke-test the README commands on clean machines and with stale GitHub tokens.
Confirm both platforms fetch the uploaded release scripts anonymously, verify
the selected tag and checksums, then install and relaunch. Test an empty
listing and an API failure separately. The DMG embeds the reviewed install.sh.
Use INSTALL_PIN=1 and INSTALL_TAG to qualify the intended W3I tag. Verify
both graphical installers separately as above.

Manual Actions on w3i-main require DIST_REPO_TOKEN with Contents write access
on the public distribution repository. The source token alone is insufficient.
The Windows and installer jobs attach to an existing W3I release. The optional
sync job only copies the two installer scripts. No workflow publishes W3I
assets to the source repo. When releasing both products, finish Cortex first.

## §15 Recovery

Say which case applies and get the owner's OK before any deletion.

- **macOS upload failed midway.** Rerun §5a for the same tag. It rejoins the
  same draft, replaces same-name assets and keeps an existing
  `support.tar.gz`. This rebuilds (no publish-only).
- **Windows upload failed midway.** Do not rebuild. On the PC, same checkout:
  `pwsh -NoProfile -File .\release-windows-local.ps1 cortex-vX.Y.Z -TargetArch x64 -PublishOnly`.
  Identical assets on the draft are reused after a size/SHA256 check.
- **A build failed for an environment reason** (disk, network, notarization
  timeout): fix it and rerun that platform for the same tag; the draft waits.
- **A build failed because source must change:** fix on `main`, start again at
  §1 with a new version, and (with the owner's OK) delete the old tag's draft.
  Never move the old tag.
- **Draft stuck.** §6 shows which platform's finishing asset (`install.sh` or
  `installer-artifacts.json`) is missing; rerun that platform. If `finalize`
  reported a checksum mismatch other than `support.tar.gz`, rerun Windows with
  `-PublishOnly` (or a full run if its build output is gone).
- **A bad release is Latest.** Ask the owner. The normal fix is a new version.
  To point Latest back meanwhile:
  `gh release edit cortex-vPREV --repo thisiscortex/Cortex-AI --latest`.
  Users who already updated keep the bad build. Never delete a published
  release without an explicit owner instruction.

## §16 Further reading

[DEVELOPMENT.md](DEVELOPMENT.md): “Dual macOS build and Intel release gates”,
“Windows release qualification” (script internals, gates, `-PublishOnly`
details), “Release notes” (Builder flow). [OBSERVABILITY.md](OBSERVABILITY.md):
source-map upload. [PRODUCT_VARIANTS.md](PRODUCT_VARIANTS.md): Cortex/W3I
identity.
