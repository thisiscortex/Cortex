## Prerequisites

`bun run verify:brain-history` checks durable scoped history/migration/recovery,
session API/MCP pagination parity and pure turn-boundary placement with disposable
state. `bun run verify:brain-history:ui` mounts history and live-tail reconciliation,
empty conversations, avatar fallback and light/dark narrow layouts in isolated
Electron. Keep `verify:brain-mcp`, `verify:brain-mcp:ui`, perspectives/settings,
transcript-renderer/selection-reply, typecheck and production build as regressions.
These fixtures do not prove paid provider execution or packaged platform behavior.

For before/after agent latency comparisons, run
`node scripts/analyze-tool-call-latency.mjs <absolute-rollout.jsonl>` on each
completed rollout. Compare success/readback as well as `tool_calls`,
`elapsed_seconds`, `tool_wall_seconds` and `outside_tool_seconds`. Tool wall time
uses the union of matching call/result intervals; time outside tools includes
model and host work, not just reasoning. `nested_tool_references` counts textual
references in scripts, not dynamic executions. Error signals are heuristic.
Do not claim a measured improvement from a prompt/helper change alone.

Required for the core app:

- Node.js 22 LTS (`>=22.12.0 <23`). Native modules and release CI are qualified
  against Node 22.
- Bun 1.3.14, pinned by `packageManager`, for the repository's preferred
  install/run workflow and TypeScript verification scripts.
- Git.

Feature-dependent tools:

- Claude, Codex, Antigravity, or Grok CLI for that local provider.
- Python and the dependencies installed by setup for Claude.ai/ChatGPT web
  helpers. Local Whisper, FFmpeg, Pocket TTS, its model, and the reusable Jarvis
  clone are prepared only after an explicit local voice setup or repair. Normal
  text installation and app update leave them asleep or absent.
- Windows setup prefers 64-bit Python 3.12 and accepts qualified Python
  3.10-3.12 only. It executes a bounded version/architecture probe, so a
  Windows Store alias, blocked executable, timeout, or non-zero candidate does
  not count as an installation. `PYTHON_BIN` may name an explicit candidate.
  Setup then imports each required native package through that same interpreter;
  an Application Control or DLL policy failure is reported with the package and
  policy error and does not count as successful provisioning.
- Git for Windows (including Git Bash) is required on Windows only when running
  Cortex Builder's POSIX release driver; the driver resolves `bash.exe`
  explicitly.
- Packaging on Windows additionally requires Visual Studio Build Tools 2022's
  C++ x64/x86 toolchain and latest v143 Spectre-mitigated libraries. CI calls
  `scripts/ensure-windows-native-build-tools.ps1 -Install` from its elevated
  runner before Electron rebuilds node-pty; local developers can use the same
  command from an elevated PowerShell prompt.
- Platform accessibility/screen-recording permissions for computer control and macro recording.
- Obsidian for direct Obsidian navigation; the graph vault itself remains plain Markdown.

Run the platform bootstrap from the repository root:

```bash
bun install --frozen-lockfile
```

`postinstall` invokes `setup.command` on macOS/Linux or `setup.ps1` on Windows. To run setup explicitly, use the platform script directly. Do not commit generated dependencies, provider credentials, browser profiles, or runtime state.

The desktop development launcher owns process spawning, readiness and shutdown
directly; it requires no `concurrently`, `cross-env` or `wait-on` dependency.
OpenBot's checked-in stylesheet is built by `bun run build:openbot-css` through
`@tailwindcss/cli`; Next does not use a Tailwind PostCSS plugin. Keep the CLI
when changing dependency ownership. For reproducible dependency-only A/B timing,
run `node scripts/bench/dependency-install-bench.mjs <before-snapshot-directory>
<after-snapshot-directory> <output.json>` under Node 22. Each snapshot contains
`package.json` and `bun.lock`; measurements disable lifecycle scripts and retain
the existing package cache. They are not a full application-install benchmark.

`bun run verify:local-llm-adapter` uses only a loopback upstream fixture. Its
streaming platform matrix simulates Windows text-tool recovery and verifies that
macOS/Linux keep the response as text, restoring the host platform between cases.

Repository setup recognizes `app/` plus `next.config.mjs` and keeps the full
development install. Installed support bundles instead contain a generated
runtime-only root manifest, lock, and `support-runtime.json` marker;
`setup.command` installs that manifest with `bun install --production
--frozen-lockfile` or `npm install --omit=dev`. `SETUP_SKIP_INSTALL=1` still
skips installation in the source postinstall hook. Installed support setup
uses `scripts/install-support-runtime.mjs` to stage/validate those dependencies
before replacing the generated module tree and reclaiming obsolete packages;
source checkouts never undergo this migration. An unmarked legacy support
directory retains its old behavior until a release replaces its manifest.

Installers never trust a Bun or Node just because it is on `PATH`. `install.sh`,
`install.ps1`, `setup.command` and `setup.ps1` run each candidate, and accept it
only if it executes JavaScript and meets the minimum version: Bun ≥ 1.2, which
is needed for the text `bun.lock`, and Node ≥ 20 with a working sibling npm. The
first passing candidate is used: the login/`PATH` entry, then the copies Cortex
manages. A missing or broken runtime is replaced with a verified download:
- Bun `bun-v1.3.14`. The macOS SHA-256 values are pinned in `install.sh`, and
  x64 uses the baseline build, which runs without AVX2. Windows checks GitHub's
  asset digest.
- Node LTS, verified against nodejs.org's `SHASUMS256.txt`. It goes into
  `~/.local` on macOS and `%LOCALAPPDATA%\Programs\cortex-node` on Windows,
  plus `%APPDATA%\npm` on the user `PATH`.

Before anything else, the macOS DMG front-end checks that `/Applications` is
writable (`FileManager.isWritableFile`). A standard, non-admin account fails it
and gets a **Quit-only** "Administrator access is required" alert, before any
runtime is installed or anything is downloaded. `install.sh` repeats the check
in its Preflight step (`require_app_dir_writable`), which also covers
`curl | bash` and the in-app updater: it runs before downloads and before the
running app is quit. A locked or managed `/Applications` on an administrator
account gets a distinct message. The check is repeated at the bundle swap as a
guard.

The macOS DMG front-end bundles `installer/runtime-preflight.sh` and runs it
before starting the remote `install.sh`. It checks the first Node/Bun resolved
by the user's login-shell PATH. Missing runtimes and broken copies in
`~/.bun/bin` (Bun) or `~/.local/bin` (Node) are installed or replaced with
verified downloads; directory location is the ownership test. When the resolved
copy is outside those directories and fails the probe, exit code 10 opens a
**Quit / Continue Anyway** warning. The preflight does not search additional
working fallback copies before that warning. Shell PATH additions are written
to `.zshrc` or `.bash_profile`; other shells receive a manual PATH notice.
Other nonzero exits fail installation. A missing bundled script or failure to
start it falls through to `install.sh`, which retains its own runtime checks.

A user's own broken copy is never modified. Setup receives the proven paths
through `CORTEX_SETUP_BUN_BIN` and `CORTEX_SETUP_NODE_BIN`, and falls back to npm
when no Bun runs. The computer-control MCP server is registered with the proven
node. `bun run verify:support-bundle` (`scripts/verify-installer-support.mjs`)
covers these cases:
- a broken Bun or Node on `PATH`;
- a Bun older than 1.2;
- `~/.bun`, `~/.local` and installer-handed fallbacks;
- support setup failing closed when nothing runs;
- the running app found only by its exact executable, so a Claude turn whose
  arguments name the app is never signalled;
- Claude sign-in diagnostics staying secret-free (token length plus an 8-hex
  SHA-256 fingerprint only), using the CLI's scoped Keychain service, surviving
  a missing Keychain item, and honoring `CORTEX_CLAUDE_AUTH_DIAG=0`;
- a tampered Bun download.
`start.command`/`start.cmd` are repository web-development launchers; packaged
users open the installed app. The legacy `start-bot.command`/`start-bot.cmd`
now direct users to the App Store; they do not load Core dependencies or launch
a manual unsupervised bot. Core support bundles do not ship those launchers.

