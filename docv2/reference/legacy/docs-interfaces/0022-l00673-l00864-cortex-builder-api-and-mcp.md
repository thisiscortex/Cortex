## Cortex Builder API and MCP

Cortex Builder runs inside Cortex. Its renderer uses exact-field loopback Next
routes backed by `lib/builder/*`; there is no standalone Builder preload, second
Electron process, or cross-application assistant bridge.

| Route | Method | Purpose |
|---|---|---|
| `/api/builder/status` | GET | Safe aggregate auth, repository, workspace, candidate, preflight, confirmation, job, and overlay-request state. |
| `/api/builder/rust-toolchain` | GET, POST | Installed-Builder-gated Windows x64 setup. GET returns path-free `{toolchain:{phase,version,downloadedBytes,totalBytes,lines,error?}}`; phases: `missing`, `downloading`, `installing`, `ready`, `error`, `cancelled`. Same-origin studio-only POST accepts exactly `{action:"install"\|"cancel"}`. Install coalesces a host-owned pinned download/install; Cancel aborts that shared setup. No caller-supplied path, command, version, URL, project execution, publication or license bypass. Mini App release GET additionally returns server-owned `runtime` (`electron` or `tauri`) for panel visibility. |
| `/api/builder/targets` | GET, POST | List the compiled-in Builder targets and select one exact validated target id as active. It never accepts a path, URL, repository, or command. |
| `/api/builder/auth` | GET, POST, DELETE | Read safe auth state, connect with supported GitHub credentials, or disconnect; tokens never reach the renderer. |
| `/api/builder/repositories` | GET, POST | List bounded authorized repositories, select an exact returned repository, or create/select the default account-owned source repository. |
| `/api/builder/source-sync` | POST | Commit and force-push the Develop checkout through Builder's own GitHub credential. |
| `/api/builder/miniapps/release` | GET, POST | Mini app packaging. GET `?key=` returns `{ job, repo, synced, arch, platform, head, dirtyFiles }`; `platform` is server-owned, never a client-selected target. Jobs record `miniappHostPlatform` (historical absent values mean macOS) and optional `miniappWindows` cloud state. POST (studio clicks only, never the MCP) takes `{ action, key, buildWindows?, kind?, signed?, macArch? }`: `sync` stages and pushes the app source; `candidate` returns the next version; `preflight` checks the native host and options; `publish` builds a Windows x64 EXE locally on Windows, or macOS DMGs on Mac with optional Windows Actions build. `signed`/`storePackage` require Mac; Windows rejects them rather than silently dropping them. `retry-windows` is the Mac release's cloud retry; Windows starts a new local release. `stop` terminates the owned build tree. |
| `/api/builder/upstream` | GET, POST | Keep the Develop source current with the target's official upstream. GET fetches upstream and reports how far behind the source is, the new commits and the files both sides changed. POST `merge` three-way merges upstream into the user's history as one commit (the checkout's history is squashed, so Builder records the upstream base commit inside `.git/cortex-builder-upstream.json`, never pushed, and estimates it from the first commit date for older checkouts); it needs a clean tree unless the body sets `commitLocal: true` (the studio's Update button), which first commits uncommitted work locally. Conflicts leave markers and a pending state that blocks source sync until `finish` (refuses while markers remain) or `abort` (resets to the previous commit). Nothing is pushed here. `/api/builder/source-sync` accepts `overwriteRemote`; without it, the force-push is refused with `REMOTE_HAS_OTHER_COMMITS` when GitHub holds commits the local source lacks, and the result carries an `upstream` status. With `overwriteRemote`, GitHub's current head is first kept as the branch `builder-backup/<UTC date-time>` (returned as `backupBranch`); if that branch cannot be created, nothing is pushed (`BACKUP_FAILED`). `/api/builder/release` accepts `macArch` (`both`, `arm64`, `x64`) on preflight and publish; a retry keeps the failed job's own `signed` and `macArch`. `/api/builder/status` adds `retryBlock` (`{ reason: 'source-moved', commit }` when the last failed job's commit is no longer the synced one) and per-target `singleMacArch`. Two source flows exist (`lib/builder/source-mode.ts`, recorded per checkout as `mode` in that same `.git` file): **private** (above; the official repository is private, cloned with a thisiscortex-minted token and squashed) and **fork** (only targets with `source.forkWhenPublic`, chosen for new installs and source cleans when an anonymous `GET /repos/<officialRepo>` reports it public, or forced by `CORTEX_BUILDER_SOURCE_MODE=fork\|private`). A fork checkout is cloned anonymously, keeps upstream history, drops `origin`, and commits the development identity on top; the user's source repository is a fork named `release.sourceRepoName` (`POST /api/builder/repositories {action:"create-source"}` or the first source sync forks it, refusing with `SOURCE_NAME_TAKEN` when a non-fork already has that name) and Builder stars the official repository as soon as a GitHub account is connected (`completeConnect` in `lib/builder/auth.ts`, in either source flow; a private official repository just refuses it); a starring failure never blocks the connect or the fork. Fork upstream merges use git's merge-base and record upstream as the merge's second parent; the sync's force-push guard additionally allows rewinding fork commits that are all upstream's. `GET /api/builder/status` reports `sourceMode` (`null` while probing) and `officialRepo`. Existing private checkouts never switch flow. |
| `/api/builder/actions-usage` | GET | GitHub Actions minutes of the account that owns the active target's source repository, shown under the opt-in Windows build checkbox and as an advisory `GitHub Actions minutes` preflight row when `buildWindows` is set. `state`: `free` (public repository), `ok` (`usedMinutes` weighted Windows ×2 / macOS ×10, `includedMinutes` from the legacy billing answer or the plan, `remainingMinutes`, `paidMinutes`), `no-access` (the token cannot read billing: needs `user` scope, fine-grained "Plan: read", or `admin:org` for an organization; `grantHint` says how), `error`. `windowsBuildMinutes` is measured from the last Windows run's wall time ×2, else 40. Cached five minutes; `?refresh=1` re-reads. Read-only. |
| `/api/builder/miniapps/store` | GET, POST | A mini app's App Store submission. GET `?key=` returns `{ published, appName, preflight, submission }` (`preflight` only while it describes the last release; `?refresh=1` re-reads the review status). POST (release-studio click only: `isUserInterfaceRequest`) takes `{ action: "preflight", key }`, which verifies the published store assets, installs them into a scratch folder and starts the app (one run at a time per app, `STORE_PREFLIGHT_RUNNING`), or `{ action: "submit", key, listing: { tagline ≤60, shortDescription ≤48, description 20–300, category ≤30, free, priceUsd, contactEmail } }`, refused with `preflight_required` without a passing preflight of the latest release. The hosted payload is the `/api/builder/submission` one plus `store` `{ appId, version, tagline, shortDescription, category, releaseUrl, packageSha256, manifestSha256, signing, teamId, platforms, minCortexApi }`, with a tag-pinned DMG link; the hosted Apps Script files rows with `store` on the "App Store submissions" tab. `/api/builder/miniapps/release` preflight and publish accept `storePackage`. |
| `/api/builder/submission` | GET, POST | "Submit to the Cortex App Store" in the Publish step. GET `?targetId=` returns the target's last `submission` (or null) from `submissions.json` (0600) in the Builder state dir, with its review `status` (`pending`, `approved`, `rejected`, `published`, `canceled`) and `reviewNotes` re-read from `GET <hosted>/api/app-submissions?id=` at most once a minute (`?refresh=1` now; a failed read keeps the last status). POST (release-studio click only: `isUserInterfaceRequest`, else 403) takes `targetId`, `appName` (≤60), `description` (20–2000), `free` / `priceUsd` (0.99–999 USD), `macDownloadUrl` / `windowsDownloadUrl` (at least one; https `github.com/<last published repo>/releases/…`), `contactEmail`; needs a published release. Forwards them with `releaseRepo`, `tag`, `githubLogin`, `cortexVersion` (never a token) to `CORTEX_APP_SUBMISSIONS_URL` or `<SHOP_WEBSITE_URL>/api/app-submissions`, which appends a `pending` row to the team's Google Sheet and returns its `id`. A resubmit sends `replacesId` (the previous id); the sheet marks that row `canceled` when it has the same release repository. |
| `/api/builder/ci` | GET, POST | GitHub Actions setup, MCP-driven only (no renderer UI). GET reads workflow, secret and credential readiness with ordered `nextSteps`; POST `prepare` copies Builder's `installer/ci` workflows into the Develop source and removes every other workflow file. Source sync adds those two workflow files itself (separate commit; other workflow files are removed) and, if GitHub refuses workflows for the credential, pushes the source without them and reports `workflows.pushed: false` with `WORKFLOW_PUSH_REFUSED`. Builder renders the user's own distribution repository into both templates (`__CORTEX_BUILDER_DIST_REPO__`; never the official one from `products/<id>/profile.json`, which would become the build's update channel), and after the push reads `actions/permissions` and `actions/workflows` and reports `workflows.github` (`actionsEnabled`, each workflow registered/active, `problems`). The macOS `Release` workflow is only ever started by the user on GitHub. `Windows Release` is also dispatched by Builder itself after a confirmed local publish (see `/api/builder/job`). Builds are unsigned and mirror to the distribution repository only when the repository has a `DIST_REPO_TOKEN` secret. |
| `/api/builder/source-clean` | GET, POST | MCP-only read/request/confirm/cancel boundary for resetting the active compiled target's Develop checkout to its fixed official repository/branch. A request does not mutate files; confirmation is destructive. |
| `/api/builder/cortex-app` | GET, POST | Cortex's row in the session toolbar's app list, same-origin user click only (403 `CORTEX_APP_UI_ONLY`; the MCP uses `develop-run`). GET returns `{app:{name,path,run,otherTargetName}}` with the tail-free progress of the Cortex target's development app; `?chat=1` returns `{chat}`, the newest chat in the checkout or null. POST accepts only `{action:"select"|"start"|"restart"|"stop"}`: `select` makes Cortex the active target, the others run the Cortex target without changing it (`stop` also clears a failed run that has already exited). |
| `/api/builder/develop-run` | GET, POST | Status/start/restart/stop boundary for the active target's manifest-declared development command and bounded port range, open to the Builder MCP and to the user's same-origin click in the Builder session panel (`isUserInterfaceRequest`); any other caller gets 403 `DEVELOP_RUN_REQUIRES_CONVERSATION`. It accepts only `{action:"start"|"restart"|"stop"}` and never accepts a cwd, command, port, or arguments. The MCP gets `{run}` with the log tail; a click gets the tail-free `{progress}`. Start and restart answer once the fresh app is launching; the MCP and the panel each poll to `running` or `error`. |
| `/api/builder/release` | POST | Calculate/preflight a candidate, request publish/retry, or stop the release job. A request only parks confirmation. `buildWindows` (default false) adds the GitHub Actions Windows build; preflight then also checks the source repository's Windows workflow. On a Windows host it replaces the local Windows build. `buildMacos` (default false, Windows host only) adds the GitHub Actions macOS build of the same commit beside the Windows build; preflight then checks that the source has `release.yml` and that the file at the release commit takes the `builder_source_release` input (older templates need a source sync). |
| `/api/builder/pass` | GET, POST | Builder Pass status (`?refresh=1` re-checks; works before Cortex Builder is installed). POST is a Builder-studio click only (`BUILDER_PASS_REQUIRES_STUDIO`) and takes `{ action: "checkout" }` (a Whop checkout URL for the Builder Pass product) or `{ action: "license", licenseKey }` (a key found by Whop purchase recovery) or `{ action: "receipt", receiptId }` (redeems the receipt into a saved key, verified by thisiscortex `POST /api/builder-pass`, `BUILDER_PASS_VERIFY_URL` overrides). There is no license-key entry. A successful receipt redemption also asks thisiscortex (`POST /api/appstore/subscription` `{action:"cancel_cortex_renewal", licenseId, builderLicenseId}`) to stop a held Cortex Pass renewing; best effort. An unreachable service is `BUILDER_PASS_UNAVAILABLE`. |
| `/api/builder/publish-channel` | GET, POST | Read a validated App Store own-build channel by product id or explicitly toggle one compiled target's `useOwnBuild` flag. A target merely existing never redirects installs. |
| `/api/builder/confirmation` | GET, POST | Read the pinned target; confirm or cancel it either from the Builder release studio (a same-origin click, see `isUserInterfaceRequest`) or through the authenticated MCP bridge after a later explicit user turn. |
| `/api/builder/job` | GET, POST | Authoritative bounded/redacted release job readback, including `buildWindows` and `windows`: the GitHub Actions Windows half of a Cortex release that asked for it (started with the macOS build; its assets join the release once macOS is published) (`dispatching`, `queued`, `running`, `publishing`, `completed`, `failed`, `quota` when the account has no Actions minutes, `unavailable` when the source has no Windows workflow, `canceled` when the user cancelled it), with its run URL, the Windows assets in the distribution release (`Cortex-Installer.exe` when the source supports it, `Cortex-win-x64.zip`, `install.ps1`) and a PowerShell install command for a public release. `result.assets[*].browser_download_url` is the published tag URL. POST `reveal-log` shows the log in Finder; `retry-windows` dispatches the Windows build of the last published release again, or, when the run already succeeded (`windows.built`) and only copying its assets into the release failed, copies them again without a new run; `cancel-windows` (the lane's Cancel once the release itself stopped running; while it runs, `POST /api/builder/release` `stop` cancels the Windows run too, with `windows.cancelPending` until a not-yet-created run appears) cancels the GitHub Actions run while it is `queued` or `running` (not before GitHub created the run, not while `publishing`) and marks it `canceled`, which later polls never overwrite. A dropped copy (curl network errors) is retried up to four times, deleting any unfinished upload first. On a Windows host with `buildMacos`, `macos` is the mirror image (`lib/builder/macos-cloud.ts` on the shared `lib/builder/cloud-build.ts` engine): `release.yml` is dispatched on the Builder pin tag `builder-macos/<tag>` with `builder_source_release` set to that pin, so the run publishes `<App>-arm64.zip`, `<App>-x64.zip`, `install.sh` and `support.tar.gz` only to that pin's prerelease in the source repository (a stale one from an earlier attempt is deleted before dispatch) and never mirrors to the distribution repository; Builder copies them into the release once the Windows release is published (`support.tar.gz` only when the release has none) and reports a Terminal install command. POST `retry-macos` / `cancel-macos` behave like their Windows counterparts. |
| `/api/builder/workspace` | GET, POST | Inspect, download/repair, or hand the Develop checkout to Cortex-owned project/terminal surfaces. |
| `/api/internal-browser` `setup-github-pat` / `cancel-github-pat-setup` | POST | Desktop only. Starts or stops Builder's fixed GitHub token flow in Cortex Browser; on capture main sends `internal-browser:github-pat-created {token}` to the main window once (preload `onGithubPatCreated`). The caller supplies no URL, selector or script. |
| `/api/builder/overlay` | POST | Create a short-lived in-memory request for the active Builder ChatView to open the in-app overlay; cannot sync, publish, or confirm. |

The product-scoped `cortex_builder` MCP exposes the first-run orchestration as
`start_github_sign_in`, `list_repositories`, `select_repository`, and
`create_source_repository`. Starting sign-in checks the machine's GitHub CLI
(`install_github_cli` runs `brew install gh` when it is missing), connects an
existing `gh` login at once, or runs `gh auth login` hidden through
`POST /api/builder/auth` (`gh-login-start`, `gh-use-existing`, `gh-install`,
`gh-refresh-scopes`, `gh-login-cancel`) and then creates one short-lived overlay
request carrying only the fixed
`https://github.com/login/device` URL. `SessionsApp` consumes that request once,
opens the URL through Electron's external-browser bridge, and leaves the Builder
overlay closed. The sticky ChatView Builder status continues polling the same
state and reports the connection stage; GitHub authorization itself remains a
user action. `wait_for_github_sign_in` then polls that safe status once per
second, for at most 15 minutes, and returns on connected, a gh error, or
timeout. `grant_github_permissions` adds missing scopes the same way. The agent keeps the originating turn open and updates the user from
that result without requiring a follow-up message. Repository creation is
available only after authentication and uses Builder's credential and fixed
naming policy.

The bundled `cortex_builder` server uses newline-delimited MCP JSON-RPC over
stdio and calls only those authenticated loopback routes. The bridge URL and
owner token are injected into the child environment, never provider-visible
configuration. Tool schemas reject extra fields; responses are bounded and
redact credentials, paths, and long job logs.

The tools are `list_targets`, `set_active_target`, `get_status`, `open_builder`, `start_github_sign_in`,
`wait_for_github_sign_in`, `install_github_cli`, `grant_github_permissions`, `list_repositories`, `select_repository`,
`request_source_sync`, `request_clean_source`, `get_clean_source_confirmation`,
`confirm_clean_source`, `cancel_clean_source`, `run_electron_dev`,
`restart_electron_dev`, `get_electron_dev_status`, `stop_electron_dev`, `get_release_candidate`, `run_preflight`,
`request_publish`, `request_retry`, `get_confirmation`, `confirm_publish`,
`cancel_publish`, `get_job`, and `stop_job`. Turns that run with this MCP attached also receive
`CORTEX_BUILDER_SYSTEM_PROMPT` (`lib/cortex-builder-mcp.ts`), which routes every
push through `request_source_sync` and forbids `git push`, `gh`, and any other
machine credential. Publish/retry confirmation is available only after a later
explicit user text or voice message: the agent must read the pending target,
verify its target id/repository/tag/commit, then call `confirm_publish` or
`cancel_publish`. The user can instead decide with a click in the Builder UI:
`POST /api/builder/confirmation` accepts a request only from the MCP bridge or from
the release studio itself (`isUserInterfaceRequest`: same-origin `Sec-Fetch-Site`,
loopback `Host`, `x-cortex-builder-ui: 1`, no MCP token), never from another page.
`confirm_publish` keeps its MCP call open while polling the authoritative job to
a terminal state (bounded to fifteen minutes), allowing progress steering during
the build and returning the pinned install curl with a successful result.
Confirmations expire after five minutes. On a later explicit confirmation,
`confirm_publish` may atomically refresh and consume an expired capability only
when the target, repository, tag, and commit are unchanged; the initial release-request
turn can never self-confirm.

Source cleaning uses a separate five-minute in-memory confirmation. The request
returns the target-pinned workspace, repository, branch, current commit, dirty-file
count, and destructive summary without changing the checkout. Only a later
explicit user turn may confirm the same id. The server then obtains the
short-lived hosted source credential, fetches the compiled target manifest's
official repository/branch, hard-resets its configured Develop workspace,
removes untracked and ignored
files, reapplies the collision-safe development app identity, and — for a private
source — commits the official tree as one Cortex Builder commit on top of the
source's own history (`read-tree -u --reset`, no remote kept). A fork source gets
an identity commit on the official history, and a switch between the two kinds
recreates a fresh install's history. Any failure after the branch is touched
restores the previous commit and upstream state, so a reset never leaves the
official history half-applied. A reset is refused (`STATE_INSIDE_SOURCE`) when
Cortex's own `STATE_DIR` lies inside the Develop source, since `git clean -ffdx`
would delete its settings and sessions; Builder's `bun install` in the source runs
with `CI=1 CORTEX_BUILDER_RELEASE=1` so the postinstall setup script never points
`~/.cortex-ai-sessions.env` at the source in the first place. Neither the route nor
the MCP schema accepts a caller-controlled path, repository, branch, ref, or
remote. The route accepts only the agent's MCP confirmation or a request from the
release studio itself (`isUserInterfaceRequest`, i.e. the user's own click on the
small **Reset to official source…** link on the Sync source step, which first
opens a destructive-action panel with the workspace, dirty-file count and warning
and resets nothing until confirmed); any other caller receives
`SOURCE_CLEAN_REQUIRES_CONVERSATION`. Because a private reset keeps the history,
the following sync fast-forwards GitHub. When GitHub still holds history the
source lacks (a fork reset, a kind switch, or a repository pushed from elsewhere),
that sync is refused with `REMOTE_HAS_OTHER_COMMITS` and the studio offers **Replace GitHub history with this source**
(`source-sync` with `overwriteRemote: true`) as a separate explicit click.
Confirmation first stops and waits for the Builder-owned Electron development
process; starting it again is rejected while Clean is confirming. A separately
launched development process is not killed and produces an actionable clean error.
Because `git clean -ffdx` also removes ignored packages, a confirmed clean runs
the target manifest's dependency step before it reports success.

`run_electron_dev` resolves the active target's user-owned Develop checkout,
ensures its packages are installed, and starts only its manifest-declared
development command. `get_electron_dev_status` returns a
bounded/redacted output tail plus the automatically selected loopback port and
URL; `stop_electron_dev` signals the owned process
tree. `restart_electron_dev` (`POST /api/builder/develop-run` `{action:"restart"}`)
is the dev loop's reload step: it stops the owned process tree and starts a
fresh run on the first free port. A stop records every descendant before it
signals (Cortex's `electron-dev.js` starts Next and Electron in their own
process groups, and its direct child exits long before they do), sends SIGTERM,
and finishes only when all of them are gone; after a 12-second grace it
SIGKILLs what is left, group by group, so the new run never meets the old app's
port or Electron single-instance lock. A pid is tracked only while it runs the
same command, and output from a replaced run is not added to the new run's log.
On Windows there are no POSIX groups or SIGTERM grace semantics: CIM captures
the exact tree with creation identities and age-checked parentage, then fixed
`taskkill /PID <owned-pid> /F` terminates only those members. Readback must show
the tree gone before restart or source cleanup; leftovers report an error.
A restart keeps the previous port when it frees within three seconds, so the
URL does not change. "Ready" means the app has loaded, not just its server:
a target may declare `appReadyPattern` (Cortex: the window's first
`GET /api/status`) after `readyPattern`, and `failPattern` (Cortex: Electron's
main-process load error, or the launcher reporting Electron or Next exited)
marks the run `error` even while its process lives on behind Electron's error
dialog; the run keeps `serverReadyAt`, `error`, and `failure` (the output from
the failing line, kept apart from the rolling tail), and such a run is still
stopped or replaced by restart. The development app outlives Cortex when Cortex quits or crashes, so a ready
run records its process tree in `<builder state>/develop-run-<target>.json`;
the next start stops a recorded tree that is still alive (pid and command must
both match, so a reused pid is never signalled) before it launches, shown as a
restart, and a clean stop deletes the record. The restart time counts from the stop request; and the MCP waits up to four minutes
for `running` or `error`; with nothing running it is a plain start, and it is
refused while a start is still installing dependencies. A late exit of the
replaced process never touches the new run. Each run reports `stage`
(`stopping` → `installing` (only when dependencies were missing) → `port` →
`launching` → `ready`, or `stopped`/`error`), `trigger` (`start`/`restart`) and
`readyAt`, and `stopReason` (`restart`/`stop`) while stopping; the MCP adds
`readyInMs`, and `stop_electron_dev` also waits until the tree is gone and
returns `stopped`. Starting, restarting and stopping are
conversation/MCP-only (`DEVELOP_RUN_REQUIRES_CONVERSATION`), and the Builder
system prompt spells out the five-step loop (start, change, restart only for
code that does not hot-reload, check `run.tail` on error with at most three
attempts in a row, stop only when asked or done) and forbids substituting shell,
terminal, Computer, or a macOS `open` action. The release studio's own
same-origin request (`isUserInterfaceRequest`) reads
`GET /api/builder/develop-run` → `{progress}` and may POST
`start`/`restart`/`stop` from the user's click; it gets the tail-free
`electronDevelopRunProgress` view, with a redacted eight-line `errorExcerpt`
only in the error state. `/api/builder/status` carries the same view as
`developRun`. A Builder session whose active target has a development command
shows the live steps in the header's Builder status line, under the session name
(`BuilderStatusBadge` + `DevelopRunSteps`, view from `useDevelopRunView`), and
its composer shows the shared **ProjectRunBar** through **BuilderSessionBar**
(`CORTEX · <repo> · state dot`, labelled Run that becomes Reload once running,
icon-only Stop, Code (opens Changes review) and Debug, labelled Release that opens
Builder; state name and URL on hover;
Debug calls `window.claudeSessions.debugBuilderDevApp(url)` → IPC
`builder-dev:debug`, main-window sender only, which loads the loopback origin in
a sandboxed window and opens detached DevTools), the same shell as a
Mini App session's bar. Both read one module-level `useDevelopRun` store whose
poller runs only while one of them is subscribed (the status line subscribes
only when the target has a development app).
Occupied ports are not an error: each target scans its own disjoint bounded
range (Cortex `31000–31999`; CallBot retains its app-owned range) and passes the first free port
through the manifest-declared child environment variable. Agents must not stop
another application merely to obtain the default port.

Detailed source-sync and release workflows are available through the
Builder-scoped `cortex_context.read_capability` guides. Browser work remains a
Cortex host capability; the Builder MCP does not expose a second browser.

The Cortex-only `session-tools` guide covers checking a session by exact ID
using existing `conversation_list` pagination and `transcript_read` readRefs. Its
dynamic section supplies resolved provider storage roots; it adds no MCP action
or arbitrary-file API. Filesystem fallback uses only permitted provider tools.

