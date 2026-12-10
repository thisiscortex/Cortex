# Windows release repair: macOS validation handoff

Status: **Pending real macOS validation**

Branch: `fix/window-env`

Commit under test: `9a4824ad433b6427a34745e9e55a4030187d8d9a`

PR reference: pull request 26 was found for this commit, but its hosted checks
could not be inspected from the Windows machine because the GitHub CLI was not
installed and the repository is private.

This handoff records what must be checked on a real Mac before this repair is
treated as release-ready. It is evidence guidance, not a claim that macOS has
already passed. Do not merge solely because the Windows aggregate is green.

## Scope and invariants

The change covers Electron development and packaged runtimes, Next.js build
and API code, native/sidecar processes, setup and verification scripts, private
state, dependencies, and CI. It does not intentionally change conversation
schemas, persisted conversation formats, provider availability, macOS signing
or notarization, or the macOS installer path.

The important compatibility invariants are:

- Existing Darwin launch, packaging, signing, permissions, and updater behavior
  must remain intact.
- CapForge, CUA, and Comp AI CRM must retain their existing macOS availability.
  The new Windows fail-closed checks must not disable them on supported Macs.
- Provider production arguments must remain unchanged. Test-only binary-prefix
  injection defaults to an empty prefix.
- Private files remain exactly mode `0600` and private directories/executables
  remain exactly mode `0700` on POSIX.
- Terminal and computer-control shutdown must complete naturally without
  orphaned processes or forced successful exits.

## Context packet

1. **Runtime:** Electron development, packaged Electron, its embedded Next.js
   server, and native or external helper processes.
2. **Sources/providers:** shared local providers (`claude`, `codex`, `meta`,
   `local`, `antigravity`, `grok`, and `kimi`) plus products with no
   conversation source, notably terminal, computer control, Builder, CUA, and
   AI Trader.
3. **Call paths:** renderer action to API/IPC, then the owning domain module,
   CLI/native process or state store, followed by normal readback and shutdown.
4. **State owners:** Cortex state under `~/.cortex-ai-sessions`, Electron
   `userData`, provider-owned state, and verifier-owned temporary directories.
5. **Trust boundaries:** executable paths and arguments, filesystem paths,
   credentials/private files, CLI output, browser data, and native desktop
   permissions.
6. **Proof:** focused verifiers, a real development launch, an unpacked `.app`
   launch, terminal and computer-control lifecycle checks, private-mode checks,
   and the existing macOS release workflow.

## Changes with macOS impact

| Area | Shared behavior to validate on macOS |
| --- | --- |
| Terminal (`electron/terminal-main.js`) | PTY exit state, listener disposal, kill-before/after-exit, resize, and recreation changed for every platform. Darwin spawn-helper behavior and executable modes must still work. |
| Computer control (`electron/computer-control-main.js`, `electron/main.js`) | Shutdown is now asynchronous and idempotent. App quit waits for computer-control and CapForge shutdown, so both clean exit and no-hang behavior need real testing. |
| Private state (`lib/private-state.ts`, `electron/private-state.js`) | Darwin continues to enforce exact `0700` directories/executables and `0600` files. Builder and AI Trader now fail closed if state cannot be secured. |
| Provider launch test seams | Claude, Codex, Grok, and Kimi gained internal test binary-prefix options. Defaults must preserve the prior production executable and argument list. |
| Dependencies and lockfiles | Next and its Darwin SWC packages, MCP SDK, `tar`, `ws`, and compatible transitives changed. MCP-based helpers and the production build need macOS coverage. |
| Skill parsing | Frontmatter now accepts LF and CRLF. Existing LF skill files must still load normally. |
| Windows release smoke | The smoke route and main-process hook are intended only for Windows release proof. They must not alter an ordinary macOS launch. See the known risk below. |

The reviewed commit did not edit `.github/workflows/release.yml`,
`setup.command`, `install.sh`, or `electron/after-pack.js`. It also did not edit
the renderer session protocol or the canonical provider union. Those facts do
not replace runtime validation of shared Electron files and dependencies.

## Known findings before macOS testing

These are review findings against the exact commit above. Record them in the PR
instead of treating a green partial workflow as full release proof.

### 1. Three Windows product verifiers still fail

- `bun run verify:builder-appstore` uses POSIX `stat.mode` assertions on Windows
  in `scripts/verify-cortex-builder-appstore.ts`.
- `bun run verify:ai-trader-inference` has the same problem in
  `scripts/verify-ai-trader-inference.ts`.
- `bun run verify:cua-driver-mcp` expects the current Windows target to be
  active even though the descriptor correctly reports it as `coming_soon`.

The first two should use the platform-aware private-state assertion. The CUA
verifier should run its platform-independent checks and explicitly assert the
documented Windows fail-closed result. Do not weaken the production ACL or
availability behavior to make these tests pass.

### 2. The Windows aggregate omits those failures

`scripts/verify-windows.mjs` does not currently include the Builder App Store,
AI Trader inference, or CUA MCP verifier. The Windows workflow can therefore
pass without exercising all three. They should be corrected and added before
release approval.

### 3. The shared macOS workflow is incomplete for this change

`.github/workflows/verify-shared-macos.yml` covers dependency locks, launcher,
PTY, computer control, prompts, updater, typecheck, diff, and build, but omits
the private-state, Builder App Store, AI Trader inference, and real Electron
development/packaged checks listed below.

### 4. A Windows smoke variable can hide the macOS window

`electron/main.js` currently sets the main window to `show: false` whenever
`CORTEX_WINDOWS_RELEASE_SMOKE_FILE` is present, before checking that the host is
Windows. The later smoke routine returns false on Darwin. If that Windows-only
environment variable leaks into a macOS launch, the application may continue
with a hidden main window. This should be guarded with an explicit
`process.platform === 'win32'` condition and then retested.

### 5. Development smoke state isolation is incomplete

`scripts/electron-dev.js` currently replaces `CORTEX_DATA_DIR` with
`~/.cortex-ai-sessions`. Consequently, the development smoke verifier's
temporary `CORTEX_DATA_DIR` does not fully isolate state. Run the real macOS
development checks from a disposable macOS user account or a machine where the
existing Cortex state has been safely backed up. Do not delete or overwrite a
real user's state for this test.

## Windows evidence already obtained

The following passed on the Windows review machine:

- `bun run verify:windows` (all 23 checks currently included by that aggregate)
- `bunx tsc --noEmit`
- `bun run verify:browser-e2e`
- `bun run build:standalone`
- Electron development launcher and Python qualification verifiers
- Cortex MCP, Cortex Builder MCP, Postiz App Store, AI Trader bundle,
  computer-use contract, and Dopamine App Store focused checks
- A fresh unpacked Windows smoke covering root UI, status, local model
  discovery/inference, internal browser, computer control, PTY recreation,
  packaged assets, and orphan-process inspection
- The critical audit gate; no critical advisory remained

The unpacked Windows build used `npmRebuild=false` locally because the machine
lacked elevated Visual Studio Spectre libraries. This is useful smoke evidence,
but it is not a substitute for the normal CI packaging path.

## Prepare the Mac

Use a clean checkout or a secondary worktree, preferably under a disposable
macOS account because setup and development launch can touch real Cortex state.
Do not copy credentials into the test account unless a specific manual test
requires them.

Required tool versions for this branch:

- Node 22 LTS (the Windows work used Node `22.20.0`)
- Bun `1.3.14`
- Python 3.12
- Xcode Command Line Tools and Git

Record the machine and checkout before installing:

```bash
sw_vers
uname -m
node --version
bun --version
python3.12 --version
git rev-parse HEAD
git status --short
```

The expected commit is
`9a4824ad433b6427a34745e9e55a4030187d8d9a`. Keep the output with the test
evidence. A dirty checkout must be explained; do not let unrelated changes
become part of the result.

Install exactly from the committed lockfile:

```bash
bun install --frozen-lockfile
```

Be aware that the repository postinstall can run setup behavior and provision
managed assets. Confirm that the account is disposable or its existing state
is backed up before running it.

## Required automated checks

Run each command separately and record its exit code. A later pass must not
erase evidence of an earlier failure.

```bash
bun run verify:dependency-locks
bun run verify:electron-launcher
bun run verify:private-state
bun run verify:node-pty
node --test electron/computer-control-main.test.js
bun run verify:system-prompts
bun run verify:context-compaction
bun run verify:app-update
bun run verify:builder-appstore
bun run verify:ai-trader-inference
bun run verify:cua-driver-mcp
bun run verify:cua-driver-service
bun run verify:cortex-mcp
bun run verify:cortex-builder-mcp
bun run verify:postiz-appstore
bun run verify:ai-trader
bun run verify:computer-use-contract
bun run verify:dopamine-appstore
bunx tsc --noEmit
git diff --check
bun run build
```

On a supported Darwin target, CUA must exercise its active Darwin descriptor;
it must not inherit the new Windows `coming_soon` result. Builder and AI Trader
private-state verifiers should continue to validate real POSIX modes.

Also run the development smoke from the disposable account:

```bash
bun run verify:electron-dev-smoke
```

This command is not currently fully isolated from `~/.cortex-ai-sessions`; see
the known finding above.

## Real Electron development test

First ensure the two Windows-only smoke variables are absent:

```bash
unset CORTEX_WINDOWS_RELEASE_SMOKE
unset CORTEX_WINDOWS_RELEASE_SMOKE_FILE
bun run electron:dev
```

Verify all of the following:

- The renderer starts and a visible Electron window opens.
- The root UI loads without a blank page or repeated reload.
- Closing the last window follows the existing macOS app lifecycle, and
  activating Cortex from the Dock recreates or shows the window as before.
- `Cmd+Q` completes in bounded time with computer control idle.
- A second run can start after quit without a port, socket, or singleton-lock
  conflict.
- One available local provider can start a harmless test turn. Confirm its CLI
  is launched without a shell and that normal arguments/transcript behavior are
  unchanged.
- Existing LF skill files load and their metadata is parsed correctly.

### Terminal lifecycle

In the embedded terminal:

1. Create a terminal and run `pwd` and a harmless `printf` command.
2. Resize the terminal several times.
3. Let the shell exit normally and recreate it.
4. Kill a live terminal and recreate it.
5. Trigger close after the terminal has already exited; it must be harmless.
6. Quit and confirm there is no retained PTY helper or app-owned Node process.

Capture process listings before launch and after quit so unrelated background
Node processes are not mistaken for leaks:

```bash
pgrep -fl 'Cortex|Electron|node|spawn-helper' || true
```

Do not kill processes by that broad pattern; compare the before/after listings.

### Computer-control lifecycle

With the required macOS Accessibility and Screen Recording permissions granted
to the test build:

1. Start the bridge and complete a harmless status/request round trip.
2. Stop it with an idle client connected.
3. Start it again and confirm a new request succeeds.
4. Quit Cortex while a bounded wait/request is in flight.
5. Repeat Quit once; shutdown must remain idempotent and must not hang or emit
   `ECONNRESET` as the normal result.
6. Confirm no app-owned helper survives quit.

Do not represent this as validated if the TCC permissions were not actually
granted and the real path was not exercised.

## Private-state checks

The automated private-state, Builder, and AI Trader verifiers are required.
For real state created by the manual flows, inspect metadata only and never
print token or credential contents.

Builder state is normally under `~/.cortex-ai-sessions/builder`. Private
directories and executable helpers must report `700`; private files such as
`mcp-token` must report `600`:

```bash
stat -f '%Lp %N' ~/.cortex-ai-sessions/builder
test ! -e ~/.cortex-ai-sessions/builder/mcp-token || \
  stat -f '%Lp %N' ~/.cortex-ai-sessions/builder/mcp-token
```

AI Trader native state is under Electron's Cortex `userData` directory. Check
any created `ai-trader-native-install.json`, `ai-trader-native-storage.json`,
`ai-trader-monitor-snapshot.json`, `ai-trader-order-failures.ndjson`, and
`ai-trader-screenshots` entries. Files must be `600`; directories must be
`700`. Use a test provider/account and do not place a real trade.

Also test the failure path on verifier-owned temporary state: if the helper
cannot secure sensitive data, the owning operation must fail closed with an
actionable error. Do not weaken the exact POSIX mode checks.

## Unpacked macOS package

Build the standalone resources and an unpacked application without publishing:

```bash
bun run build:standalone
bunx electron-builder --mac --dir --publish never
find dist-electron -maxdepth 3 -name '*.app' -print
```

Record the actual `.app` path and architecture. Inspect its `Contents/Resources`
before launch and confirm the standalone Next assets, Electron scripts,
`node-pty` native module/spawn helper, and required sidecars are present. The
spawn helper must retain executable mode.

Launch the `.app` and repeat these minimum flows:

- Visible root UI and status response
- Local model discovery and one deterministic, harmless inference response if
  the local provider is installed
- Terminal create, resize, normal exit, kill, and recreate
- Internal browser bridge load/navigation
- Computer-control start, request, stop, restart, and app quit
- Updater selection constructs the existing macOS `install.sh`/bash path, not
  the Windows PowerShell path; do not execute a real update
- Clean quit with no app-owned Electron, Node, PTY, or sidecar processes left

An unsigned local `.app` test does not prove signing or notarization. Keep the
existing release workflow as the authority for those gates.

## Supported-product spot checks

These Windows changes must not accidentally make supported macOS products look
unsupported:

- On Apple Silicon, CapForge must retain its existing supported availability
  and lifecycle. Confirm normal open and clean quit if its runtime is installed.
- CUA must report the active Darwin target, request the normal macOS
  permissions, and stop cleanly.
- Comp AI CRM must retain its macOS-only availability and dedicated-window
  lifecycle. If its prerequisites are installed, open and close the window and
  confirm app quit is clean.

Do not install products, create hosted projects, publish, trade, or submit
credentials merely to satisfy this spot check. Mark any unexercised flow as
manual/hardware/account-dependent rather than passed.

## Evidence template

Use one row per command or manual flow:

| Check | Machine/arch | Exit/result | Duration | Evidence or log path | Notes |
| --- | --- | --- | --- | --- | --- |
| Example: `bun run verify:node-pty` | macOS / arm64 | Pass, exit 0 | 12s | attached terminal log | no helper after exit |

For a failure, preserve:

- The exact command and exit code
- The first actionable error and relevant surrounding output
- Reproduction steps and whether it reproduces on a second clean run
- App/Console log location, screenshot, or process listing when relevant
- macOS version, CPU architecture, Node/Bun/Python versions, and commit SHA

Redact tokens, credentials, cookies, wallet data, and private conversation
content before attaching evidence.

## Release gate

Do not mark macOS or the overall Windows release repair complete until:

- All required macOS automated checks pass on the exact commit under review.
- Development and unpacked `.app` windows open visibly and complete the real
  runtime checklist.
- Terminal recreation and computer-control shutdown leave no owned processes.
- Darwin private modes are preserved and sensitive operations fail closed when
  they cannot secure state.
- Supported macOS product availability remains unchanged.
- The Windows verifier omissions and failures listed above are fixed.
- The macOS hidden-window environment-variable risk is fixed.
- The normal macOS CI and signing/notarization workflow pass before release.
- Test evidence is attached to the PR with any hardware/account-dependent gaps
  explicitly marked as untested.

Documentation impact: this file is an execution handoff only. It does not
change product behavior or a maintained interface. The maintained `docs/`
statements were reviewed during the Windows repair; any subsequent code fix
must update the owning maintained document if its behavior or ownership changes.
