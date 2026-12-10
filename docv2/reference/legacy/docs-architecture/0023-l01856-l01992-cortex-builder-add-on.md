### Cortex Builder add-on

Cortex Builder is an App Store add-on that runs inside Cortex — there is no
separate Builder application and no cross-app bridge. Its
services live in `lib/builder/*`, its HTTP boundary in `app/api/builder/*`, and
its only UI is the overlay in `components/cortex-builder/`.

```text
BuilderApp overlay -> /api/builder/*        (install-gated, exact-field bodies)
                   -> lib/builder/*         (GitHub, git, jobs, confirmations)
                   -> cortex-release-driver.sh (separate build/publish children)
                   -> GitHub Releases API -> result + pinned install command

cortex_builder MCP -> loopback /api/builder/* with a bridge token
                   -> curated target registry -> target-owned Develop process
```

Three boundaries carry the design:

**Credentials.** The GitHub token lives in a 0600 file under
`~/.cortex-ai-sessions/builder/`. It never reaches the renderer: the status read
model reports `{connected, login}` only. Git receives it through a mode-`0700`
`GIT_ASKPASS` helper reading the child's environment, never through a command
argument or a remote URL. Job logs and API errors pass through `redact()`.

**Release assets.** The generic `cortex-release-driver.sh`, target installers,
and the DMG builder are
*Cortex's own* copies — shipped next to the standalone server by
`electron/copy-assets.mjs`, read in development from the repository root. The
build workspace is a clone of whatever repository the user selected, and it must
not get to supply the script that receives `GITHUB_TOKEN` and decides where a
release is published.

**Publishing is human-gated.** `requestPublish` runs preflight, pins the compiled
target plus repo/tag/commit against the caller's `expected*` values, and parks a single-use
confirmation that expires in five minutes. The user must then give a later,
explicit text or voice confirmation in the Builder conversation, or the user's
own click in the release studio. The click path is `isUserInterfaceRequest`: a
same-origin browser request (`Sec-Fetch-Site`), a loopback `Host` (no DNS
rebinding) and the `x-cortex-builder-ui` header, and never one carrying the MCP
token. Clicking Publish or Retry in the studio requests and confirms in one step;
a request an agent parked shows Confirm and Cancel buttons. The MCP bridge can
still POST the confirmation after the agent reads and checks the still-pending
target. The MCP's separate `open_builder` tool
may request that overlay through a short-lived in-memory status hint; it opens
UI only and cannot sync, publish, or approve anything.
If that exact target expires before the later user confirmation arrives,
`confirm_publish` atomically reruns validation, recreates only the unchanged
target/repo/tag/commit capability, and consumes it in that already-explicit
confirmation turn; the agent must not ask the user to confirm twice.
If an interrupted build left only a conflicting local tag in Builder's managed
checkout, a later validated start may retarget that local tag after proving the
distribution tag is absent. A conflicting published tag is never replaced.
A job records its `signed` and `macArch` choices, and a retry rebuilds those
(never the current checkboxes). Once Builder has synced a different commit to
the job's source repository, `retryBlock()` reports `source-moved` in the
status read model and the studio replaces Retry with a one-click new release
(preflight, then publish) from the current commit; `retryBuild` itself refuses
with `SOURCE_MOVED`.

**macOS architectures.** A release builds Apple Silicon + Intel by default. A
target whose build step declares `singleArch` variants and packages both
app-zips (`supportsSingleMacArch`) may build `arm64` or `x64` alone:
`buildReleasePlan` swaps in that step, drops the other zip from the uploaded
artifacts and from the embedded-version check, and `validateArtifacts` only
requires what was built. Macs of the left-out kind cannot install or update to
such a release (`install.sh` reports the missing Intel zip), so the studio says
so under the choice. CallBot is Apple Silicon only and ignores the request.

**Source cleaning is separately human-gated.** The Builder MCP can first create
a five-minute request that reports the configured Develop workspace, current
commit, and dirty-file count without changing files. Only a later explicit
text/voice confirmation may consume that id. The target is a validated id from
Cortex's compiled registry, never a caller path, URL, repository, branch, or
command. `lib/builder/source-clean.ts` fetches that target manifest's fixed
official repository/branch with the hosted short-lived source credential,
hard-resets its Develop checkout,
and removes untracked and ignored files. It then repeats fresh-clone preparation:
the collision-safe development app identity, a new single commit authored by
Cortex Builder with no official remote, and the pinned dependencies via
`bun install --frozen-lockfile`. The renderer route cannot confirm this
operation. Before touching files, Clean stops and waits for the development
process owned by `lib/builder/develop-run.ts`, and that owner refuses a restart
while the confirmation is being consumed.

Two checkouts stay distinct. A **Develop workspace** (`~/CortexDev/Cortex-AI`
or `~/CortexDev/CallBot`) is the user's own working copy. The compiled target
manifest fixes its upstream, development identity, dependency/build commands,
artifact contract, and disjoint loopback port range. Cortex clones it once,
applies the collision-safe development identity, resets its history so it can
become the user's own repository, and installs dependencies before reporting it
ready. The explicit MCP clean described above is the destructive exception.
The MCP development-run owner tracks one process per target and starts only the
manifest-declared command (`bun run electron:dev` for Cortex, `bun run
desktop:dev` for CallBot); caller-controlled process parameters are not part of
the contract. `syncDevelopSource` commits
what is there and force-pushes it — refusing outright on an unfinished merge or
committed conflict markers. Every git step reports git's own stderr, and a
briefly held `index.lock` (another git client polling the same checkout) is
retried instead of failing the sync; the overlay's own workspace poll uses
`--no-optional-locks`. When GitHub holds commits the source lacks, the sync
refuses (`REMOTE_HAS_OTHER_COMMITS`) until the user chooses Replace; Replace
first creates `builder-backup/<UTC date-time>` on GitHub at the commit it is
about to overwrite (through the refs API, so nothing is downloaded) and refuses
to force-push if that backup fails. Step 3 also offers **Update my source**: the
upstream three-way merge (`lib/builder/upstream.ts`) that keeps the user's
changes, committing uncommitted work locally first (`commitLocal`); conflicts
park as a pending merge with Finish/Cancel. Reset to official source stays the
destructive last resort. The **build workspace**
(`~/.cortex-ai-sessions/builder/repositories/<id>`) is a disposable clone of the
selected repository, hard-reset before every build. Builder releases are GitHub
prereleases. A CallBot release can become the App Store install source only
after the user explicitly enables that target's `useOwnBuild` switch; the
channel must remain public, owner-matching, and pinned to the target's tag
prefix. Its release machine compiles and embeds the three native audio outputs,
then emits `CallBot-arm64.zip` plus a digest-bound `callbot-release.json`;
end-user installation verifies those prebuilt outputs and never runs the build
commands. Cortex's own updater is never redirected by this state.

```text
Builder status bubble / in-app overlay -> ordinary new/existing session route -> selected local Engine
              -> compact Builder guide index -> cortex_context read-only MCP
              -> cortex_builder stdio MCP -> authenticated /api/builder bridge
              -> existing Builder repository/release/job domain
```

The overlay does not reimplement Cortex. Conversations, terminal, and the
internal browser are Cortex's own; the workspace card hands the checkout to
them. Sessions rooted in the configured Develop workspace automatically receive
the Builder MCP, its publish/push safety guidance, and the `cortex-builder`
Cortex Skill discovery entry. Elsewhere, that skill is omitted from capability
context and
`SessionSettings.cortexBuilder` remains an explicit per-conversation opt-in,
because those tools can force-push the user's source and their prompt forbids
`git push` — wrong advice in a session about another project.


