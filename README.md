# Cortex

Cortex is a local-first Electron and Next.js workspace for AI coding sessions.
It unifies local Claude, Codex, Meta, OpenAI-compatible Local, Antigravity, Grok
and Kimi sessions with Claude.ai and ChatGPT plus existing-thread text chat for
Gemini and Grok.com, and read-only Claude Cowork history. The desktop app also
includes a native agent browser, approvals and goals, computer control, action
recording, Git review, a Markdown knowledge graph, usage views, MCP/skills,
terminal access, and optional Store add-ons such as WhatsApp auto-reply.
The desktop Store also ships an opt-in, Electron-native AI Trader app plugin
with its own desktop configuration UI. Once installed, every local Cortex
provider can understand its capabilities, accept a coin list, inspect its chart
and exchange state, and submit confirmation-gated trades using the model in the
active Cortex session—no separate AI-provider API key is required. Installation
still requires explicit data and financial-risk review.

For engineering work, start with [`AGENTS.md`](./AGENTS.md) and the
feature-sized [`docv2/`](./docv2/README.md) map. They describe the current
product; `docs/` remains a checksum-preserved compatibility reference.

## Install

The app is distributed from a **public** release repo, so no GitHub token is
needed. The macOS installer requires macOS 12+ and selects an Apple Silicon
or Intel artifact. Intel rollout requires a qualified prerelease tag (see
[tester guide](plans/intel-mac-support/TESTER_GUIDE.md)); older stable releases
may have no Intel zip. On Apple Silicon, run:

The repository is private, so the installer needs a GitHub token with read access
to `thisiscortex/Cortex-AI` (Contents: read):

```bash
export GH_TOKEN=<token>
curl -fsSL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/thisiscortex/Cortex-AI/contents/install.sh?ref=main" | bash
```

Pin a version with `?ref=cortex-vX.Y.Z` and `| CORTEX_VERSION=cortex-vX.Y.Z bash`.

This installs **Cortex.app** to `/Applications`, provisions a data dir
at `~/.cortex-ai-sessions` (bot + shared state), and installs the runtime
libraries — Node deps via Bun, the Python `cryptography`/`tls-client` packages,
and the Claude, Codex, Antigravity, and Grok CLIs. Re-running the installer
checks recognized Cortex/vendor/npm-managed CLI installations for updates; a
missing CLI is installed and one provider failure does not stop the Cortex
install. New installs use the stable channel; an existing Grok CLI stays on its
selected vendor update channel. The app is unsigned, so the installer clears
its Gatekeeper quarantine flag.

An explicit `CLAUDE_BIN`, `CODEX_BIN`, `AGY_BIN`, or `GROK_BIN` is treated as
user-managed and is never replaced by the installer or in-app updater. These
overrides may come from the process environment or from
`~/.cortex-ai-sessions.env`; setup preserves those allowlisted assignments and
`GROK_HOME` when present. Use the owning package manager for those paths.

Google Chrome and Claude Desktop are only detected (not installed) — install
them yourself if you want the WhatsApp bot and the Claude.ai tab.

On **Windows (x64)** run the PowerShell counterpart in an ordinary (non-admin)
PowerShell:

```powershell
irm https://raw.githubusercontent.com/thisiscortex/cortex-ai-sessions-dist/main/install.ps1 | iex
```

This installs **Cortex** to `%LOCALAPPDATA%\Programs\Cortex` (with Start Menu and
Desktop shortcuts), provisions the data dir at `%USERPROFILE%\.cortex-ai-sessions`,
and installs the same runtime libraries (Node deps via Bun, the Python packages,
the Claude, Codex, Antigravity, and Grok CLIs). It follows the same managed-path
update and `*_BIN` override policy as macOS. Chrome is installed via `winget`
when available. The same `CORTEX_TOKEN` / `CORTEX_VERSION` /
`CORTEX_LOCAL_DIR` overrides apply.

Windows selects the newest public stable release with complete Windows assets,
so a newer macOS-only release does not block installation or updates. Setting
`CORTEX_VERSION` still requests that exact tag without falling back.

If Windows finds an older standalone Codex layout, the installer opens a normal
PowerShell window for the vendor's one-time migration confirmation.

Prefer not to use the terminal? Download [**Cortex-Installer.exe**](https://github.com/thisiscortex/cortex-ai-sessions-dist/releases/download/cortex-v1.0.168/Cortex-Installer.exe),
a branded, double-clickable front-end that runs the bundled `install.ps1` with
a live progress bar. It installs the newest complete stable Windows release
each time you run it, including future releases; the download's release tag does
not pin the installed app. Graphical installs ignore inherited version/offline
overrides. It is built with optional signing by
`.github/workflows/build-windows-installer.yml`; build it
locally with `pwsh ./build-installer.ps1` (needs the .NET 8 SDK).

> Pushing a `cortex-v*` tag triggers `.github/workflows/release.yml`, which
> builds the macOS app and publishes artifacts to this source repository and
> the public dist repository `thisiscortex/cortex-ai-sessions-dist`. Windows
> app and branded-installer builds use the manual
> `.github/workflows/release-windows.yml` and
> `.github/workflows/build-windows-installer.yml` workflows. For example:
> `git tag cortex-v1.0.0 && git push origin cortex-v1.0.0`. Pin an installer to
> a tag for a direct PowerShell script invocation with
> `CORTEX_VERSION=cortex-v1.0.0`; graphical Windows installers always use latest.

> **Developers** can install an unreleased build straight from this private
> source repo by exporting a token with read access — when `GH_TOKEN` is set the
> installer downloads from the private repo via the authenticated API instead of
> the public dist repo:
>
> ```bash
> export GH_TOKEN=ghp_xxx
> curl -fsSL -H "Authorization: token $GH_TOKEN" \
>   -H "Accept: application/vnd.github.raw" \
>   https://api.github.com/repos/thisiscortex/claude-sessions/contents/install.sh | bash
> ```

To build from source instead, follow the steps below.

## Cortex Builder

`Cortex Builder` is an App Store add-on inside Cortex for developing and
publishing Cortex or CallBot releases. It connects GitHub, prepares your source
checkout, reviews a candidate and runs the build/publish flow with explicit
publish confirmation. Cortex releases build both `Cortex-arm64.zip` and
`Cortex-x64.zip`, plus `support.tar.gz` and `install.sh`, on an Apple Silicon or
Intel Mac. 16 GB RAM and 25 GB free disk are recommended. On Intel, the arm64
bundle receives static checks; an Apple Silicon tester must run it. CallBot
builds still require Apple Silicon. Public repositories can also include the
branded `Cortex-Installer.dmg` pinned to the release tag.

Device Flow requires a GitHub App with Device Flow enabled, repository
`Metadata: read`, `Contents: write`, and `Administration: write`, installed on
the account and source repositories that Builder should expose. GitHub
automatically grants the app access to repositories it creates. Put its public client ID and installation URL in
the Builder configuration, or set `CORTEX_BUILDER_GITHUB_CLIENT_ID` and
`CORTEX_BUILDER_GITHUB_APP_INSTALL_URL` for development. No client secret is
used. With no configured client ID the app remains usable through a fine-grained
PAT.

Builder supports unsigned Apple Silicon and Intel Cortex releases by default. It never puts the
connected credential in the clone remote, logs, copied install command, or
release artifacts. Public results receive a tokenless pinned `curl`; private
results are published to the separate public build repository, so the pinned
`curl` and optional DMG require no source-repository credential. Builder never
embeds its GitHub token in an installer artifact.

For a Gatekeeper-ready signed DMG, install the Developer ID Application
certificate in the macOS Keychain, enable both signing and DMG in Step 3, then
choose a local signing folder. The folder must contain `AuthKey.p8` and a
gitignored `notary.env`:

```bash
NOTARY_P8=AuthKey.p8
NOTARY_KEY_ID=XXXXXXXXXX
NOTARY_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

Builder stores only the selected folder path in its owner-only local config.
It does not copy the folder into the source checkout, application, DMG, release
assets, renderer, or logs. A signed DMG is published only after Apple
notarization and stapling succeed.

The manual local release keeps the compact operator flow:

```bash
git tag cortex-vX.Y.Z
./release-macos-local.sh cortex-vX.Y.Z
```

It infers the source from the GitHub `origin` and publishes to
`<owner>/cortex-ai-sessions-dist` on `main`. Do not push the tag first unless
you intentionally want the tag-triggered GitHub Actions release instead of the
local release.

## Requirements

- [Bun](https://bun.sh/) v1.0 or later
- The corresponding Claude, Codex, Antigravity, or Grok CLI for local sessions
  using that provider
- For the bot: Google Chrome / Chromium, and the Claude CLI at the path set in
  `CLAUDE_BIN` (see `bot/index.js`)
- For the Claude.ai tab: `python3` with `tls-client` and `cryptography`
  (`pip3 install tls-client cryptography --break-system-packages`), and the
  Claude Desktop app logged in (cookies are read from its local store)
- For Local LLM sessions: the Codex CLI and an OpenAI-compatible local runtime.

## Local LLM

Cortex has a **Local** provider for agent sessions. The setup card first checks
for running local APIs, then looks for installed runtimes and offers one-click
start/open actions where Cortex can do so safely.

- Ollama: `http://127.0.0.1:11434/v1`
- LM Studio: `http://127.0.0.1:1234/v1`
- llama.cpp server: `http://127.0.0.1:8080/v1`

Runtime discovery is cross-platform:

- macOS: checks `/Applications`, `~/Applications`, Homebrew CLI paths, and
  local model folders.
- Windows: checks PATH, `%LOCALAPPDATA%`, `%PROGRAMFILES%`, and per-user model
  folders.
- Linux: checks PATH, common system/user binary paths, Snap paths, and Ollama
  service/model folders.

When possible, Cortex can start known runtimes for beginner users:

- Ollama: opens the desktop app or runs `ollama serve`.
- LM Studio: runs `lms server start --port 1234` if the `lms` CLI is installed,
  otherwise opens the app and asks the user to start the Local Server.
- llama.cpp: starts `llama-server` only when both the server binary and a GGUF
  model file are detected.

The endpoint must expose OpenAI-compatible `/v1/models` and
`/v1/chat/completions`. Cortex normalizes URLs ending in `/models` or
`/chat/completions`, caches the live model list, and uses an isolated Codex home
under `.local-llm/codex-home` so Local sessions do not mix with your cloud Codex
sessions.

Manual base URL configuration remains available for any custom
OpenAI-compatible server.

Tool-capable local models are strongly recommended for agentic work. Good
starting points are recent Qwen Coder, DeepSeek Coder, or Llama-family instruct
models served by a runtime with chat tool-call support. Smaller or weaker models
may answer text prompts but fail to call tools reliably, approve edits
coherently, or continue long coding tasks.

## Setup

```bash
cd /path/to/claude-sessions
bun install
```

## Run the web UI

```bash
bun run dev        # http://localhost:3000
```

Or build for production:

```bash
bun run build
bun start
```

`start.command` double-clicks straight into the dev server.

Run the full desktop development app when working on the native browser,
terminal, extensions, computer control, wallet, or action recording:

```bash
bun run electron:dev
```

## Internal browser

The packaged Electron app includes a first-party native internal browser panel.
It is used by agents and users for local/manual inspection, OAuth flows, browser
context selection, and live network/console diagnostics.

Key behavior:

- Browser state is owned by Electron `WebContentsView` and popup
  `BrowserWindow` instances.
- The packaged app exposes an internal browser bridge at
  `http://127.0.0.1:3221/api/internal-browser`.
- Browser Tools can inspect selected elements, review persistent network and
  console memory, and clear cookies, sessions, storage, cache, diagnostics, and
  selected context with **Clear Data**.
- Browser Tools can record user browser actions with **Action Record**. When the
  recorder is stopped, the app adds one structured context item containing the
  clicked elements, scroll deltas, navigation URLs, viewport sizes, and selected
  device metadata. Users can press **Save** on a stopped recording to persist it
  into the **Actions** tab, where saved recordings include **Play** and delete
  controls.
- OAuth login flows are opened in native popups. When a popup finishes and
  reaches ChatGPT, the app hands the authenticated URL back to the docked
  browser and closes the popup.
- Google passkey challenge pages are detected in popups. The UI shows recovery
  controls to focus the popup, close it, or go back to other sign-in options.

Useful development checks:

```bash
curl -fsS 'http://127.0.0.1:3221/api/internal-browser?screenshot=0'
curl -fsS -X POST 'http://127.0.0.1:3221/api/internal-browser' \
  -H 'content-type: application/json' \
  --data '{"action":"diagnostics-summary","limit":80}'
```

## Run the WhatsApp bot

The bot depends on `whatsapp-web.js` and `qrcode-terminal` (declared as
optional dependencies so the web app installs without them if you don't need
the bot — `bun install` still pulls them in by default).

```bash
bun run bot
```

On first run a QR code appears in the terminal. Scan it:
**WhatsApp → Settings → Linked Devices → Link a Device**. The session is saved
in `.wwebjs_auth/`, so you won't need to rescan on restart.

Flip the **WhatsApp auto-reply** switch in the UI to enable/disable replies.

Auto-reply activity is appended as structured JSON lines to `bot.log` in the
project root — one line per event (`received`, `reply_sent`, `reply_failed`,
`skipped`). Tail it with `tail -f bot.log` to watch replies as they happen.

## API routes

Next route handlers live under `app/api/`; shared logic lives in `lib/`, with
provider/native helpers in `scripts/` and `electron/`. See
the generated [`route inventory`](./docv2/audit/generated/http-routes.md) and
the owning feature card for current contracts.

## Engineering documentation

| Document | Use it for |
|---|---|
| [`AGENTS.md`](./AGENTS.md) | Task-to-code/doc routing and mandatory agent rules. |
| [`docv2/README.md`](./docv2/README.md) | Documentation map and bounded reading contract. |
| [`docv2/features/README.md`](./docv2/features/README.md) | One small file per user-visible/operational feature. |
| [`docv2/architecture/README.md`](./docv2/architecture/README.md) | Runtime topology, state and trust boundaries. |
| [`docv2/providers/README.md`](./docv2/providers/README.md) | One backend per file plus context matrix. |
| [`docv2/source/README.md`](./docv2/source/README.md) | Code ownership and generated inventories. |
| [`docv2/verification/README.md`](./docv2/verification/README.md) | Acceptance order and focused verification. |
| [`docv2/reference/legacy/README.md`](./docv2/reference/legacy/README.md) | Lossless split of legacy Markdown. |
| [`docs/RELEASE.md`](./docs/RELEASE.md) | Release runbook: pre-flight, macOS + Windows build, publish, recovery. |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Definition of done and documentation-sync rules. |

## Configuration

Edit `bot/index.js` to change bot behaviour:

| Variable | Default | Description |
|---|---|---|
| `CLAUDE_BIN` | `/Users/.../.local/bin/claude` | Path to the Claude CLI |
| `IGNORE_OWN_MESSAGES` | `true` | Skip messages you sent from other devices |
| `IGNORE_GROUPS` | `true` | Skip group chats (private only) |
| `BLACKLIST` | `{ … }` | Contact ids to ignore entirely |

## Notes

- Uses [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), an
  unofficial library. Use responsibly.
- The Claude.ai tab talks to claude.ai's private API via Chrome TLS
  impersonation — it may break if that API changes.
- The Gemini and Grok.com side chats use the signed-in Cortex Browser profile and
  private web protocols that may change. Existing threads support text turns;
  creating chats and sending attachments are not supported there yet. Grok's
  authenticated transport may use a background browser context, but it does
  not open or replace the user's visible Browser tab.
- `HANDOFF.md` contains specialized historical implementation context. Current
  architecture and feature truth lives under [`docv2/`](./docv2/README.md).
