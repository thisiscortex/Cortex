## 19. MCP, plugins, apps, and skills

`tooling_inventory` reads one provider's configured MCP health, native and
App Store skill names, and installed/available plugins. Results are capped and
omit MCP commands, URLs, environment values, credentials, and local skill
paths. It is read-only; broad plugin/App Store management remains in the
existing manager UI.

Authorized typed Claude, Codex, Antigravity and Meta/Muse turns also receive `mcp_list`,
`mcp_add`, `mcp_remove`, `mcp_confirm` and `mcp_cancel`. The provider is always
the active turn's provider. Add/remove is user-global and goes through one
mandatory card showing the exact stdio command or HTTP URL, masked env key
names, and the global scope. **Reply in chat** keeps a ten-minute, session-bound,
input-hashed pending change; only a later real user-started turn can consume it,
once. Auto-continuations, child turns, foreign sessions, voice workers and
replayed/tool/file/web text cannot confirm. Plugin/claude.ai-owned servers and
the first-party `cortex` server are refused before approval. Env values are
accepted as provider inputs but excluded from cards, responses and CLI errors.

The per-turn `cortex` MCP separately exposes `capability_snapshot`, an
authoritative read-only list of the tools callable by that exact worker and the
capability groups they form. Agents use it before claiming a Cortex capability
is unavailable; `available_on_demand` means the capability is usable even when
its UI or backing process is stopped. The provider-facing MCP transport is a
stable supervisor: if its worker exits, the supervisor keeps stdio attached,
fails every in-flight call with an explicit unknown-outcome restart error, starts
a replacement worker with the capability retained only in memory, replays the
MCP initialization handshake, and makes subsequent calls available again.
Mutations are never replayed automatically. The same shared worker supervisor
protects `cortex_context`. If either outer supervisor disappears, Codex-family
providers mark the held app-server unhealthy and terminate it after the turn.
The same provider-level rule applies when any independently attached MCP reports
a closed transport, including Computer Control, Google Cloud, CRM, automation,
product/App Store and user MCPs. Claude correlates every streamed `mcp__*` tool
with its result and likewise refuses to hold a CLI whose MCP transport closed.
The next turn in the same visible session starts a fresh provider process and
MCP catalog instead of reusing a poisoned one. Antigravity, Grok and Kimi already
create and close a provider process for every turn, so they cannot retain this
specific poisoned-process state.

The manifest-driven **REA — Reverse Engineer Anything** add-on installs the
exact `rea-agents` npm release into its own App Store tree and contributes a
compact reverse-engineering guide plus one stdio MCP. Installed REA now attaches
its guarded catalog to every new supported local session, so installation and a
fresh session are sufficient to discover its tools. Version 0.1 enables typed Claude, Codex, Meta
API-key and Local turns; Antigravity, Grok, Kimi, voice, HUD and Builder remain
off until their approval/timeout paths are separately qualified. Explicitly
selected session MCPs do not start a Codex model turn until app-server reports
them `ready`; a failed or timed-out required startup aborts the turn with App
Store diagnostic context. Codex App Store MCP turns enable Code
Mode so REA's large catalog is available through the nested/deferred inventory
instead of being connected but invisible to the model. REA does not
become an `EngineKind`, configure provider-global MCP files, run upstream
`setup`, or acquire commercial analyzer licenses. Its signed app archive
does include the audited `jadx-headless-mcp` 0.7.1 bridge and Apktool 2.12.1.
The API 1.20 adapter adds operation-specific dependency inspection, preparation,
status and cancellation. Missing dependencies are prepared for an authorized
task before its target call runs: compatible host tools are reused, otherwise
pinned JDK/JAR, Python, ADB, Chromium, Ghidra, WABT or Frida packages are installed
and probed in app-owned data. Linux-x64 pwntools has a locked wheel recipe;
its runtime qualification is separate. Plan cannot install, and OS/license
blockers remain explicit. Java/JAR absence does not prevent static
JavaScript/Electron inspection, which needs no native analyzer. Live owned jobs
or analysis sessions block package replacement/removal until closed. Uninstall removes only
the Cortex-owned package tree and keeps user/REA/analyzer data outside it.

Sites hosting has a bundled Cortex capability guide even when a provider's
Sites plugin guide is absent. Explicit `/sites-hosting`, `/site-hosting`, or
direct English/Vietnamese requests such as “dùng Site Hosting skill …” load it
into the current typed turn. Mere mentions, browser memory and Builder turns
do not select it. Native Sites connector access is still required. Buildless
JSON publishing uses a validated static template and committed-source archive;
framework Sites retain their installed workflow. Agent guidance bounds tool
discovery and groups known steps while preserving errors, approvals and readback.

The full MCP manager supports Claude and Codex (and the local UI tooling surface
that uses those provider concepts). Antigravity also exposes `/mcp` in the slash
menu: it opens a dedicated Store/configured-server/My MCPs view, without routing
to Claude or sending the command to the model. Store opens by default and reads
the live MCP catalog from a running Antigravity Desktop on macOS. It searches by
name, shows descriptions and Installed labels matched by native server ID, and
links to setup instructions. Installation still happens in Desktop or `agy mcp`;
Cortex does not mutate native configuration while browsing Store. If Desktop is closed or unsupported,
Store shows a clear message while configured servers and My MCPs remain available. Native
connection health is not inferred from config, and active turns may add temporary
Cortex entries. General native add/remove remains in `agy mcp`, because Cortex turns
temporarily inject and restore that file. The Antigravity slash menu also exposes
`/mcp-creator`; selecting it inserts the skill command, and sending it (or the
`/mcp creator` alias) loads hidden guidance pointing at the bundled skill and its
scripts/templates. My MCPs → Create with AI starts the same workflow. This
changes Antigravity only; Grok/Kimi and web-source menus retain their gates. Directory keeps a bounded frame across source
tabs, scrolls lists internally, and displays installed-server health as text
alongside its indicator. Source tabs support arrow-key and Home/End navigation;
in narrow windows the sidebar becomes horizontal. It can:

- list server health;
- surface App Store-installed bundled MCP helpers such as AI Trader in the
  installed list when the product is present;
- omit Codex/Meta and Antigravity stdio rows with missing executables or direct
  interpreter scripts, and Claude failed rows whose missing runtime can be
  established from its CLI output. Codex also omits plugin-owned rows
  whose plugin is no longer installed. Codex removes its plugin contributions
  on uninstall and preserves independent same-name registrations;
- show configured Claude MCPs alongside catalog connectors, including manually
  added servers that have no catalog entry;
- migrate verified legacy Cortex MCP registrations on packaged startup after
  update while preserving user registrations with the same name;
- add stdio or HTTP servers;
- remove user-managed servers;
- distinguish plugin-owned and Claude.ai-managed connectors;
- browse a remote directory and connect a server;
- list installed and available provider plugins with search, 50 results per
  page and a retry action if the catalog cannot load;
- enable, disable, install, or uninstall plugins; and
- show linked ChatGPT app metadata/connection state where available.
- switch the MCP section between **MCP from provider** (the list above) and
  **My MCPs**, the stdio servers the user created with the built-in
  `mcp-creator` skill, with per-provider registration
  status (Claude, Codex, Gemini CLI and Antigravity/agy; read from provider config files, so it is instant),
  **Register with <provider>** for a provider that does not have it yet (shows
  the exact command, asks for any declared env values, registers from the host
  and re-reads the config to confirm), **Delete** (unregisters from each
  provider that has it, then removes the folder) and **Create with AI**, which
  opens an ordinary provider session that invokes the skill.

Antigravity's My MCPs view offers **Antigravity (agy CLI)** alongside Claude and
Codex, rather than the separate Gemini CLI target. Host registration invokes
`agy mcp add --type stdio` and verifies command/args/env in
`~/.gemini/config/mcp_config.json`; deletion invokes `agy mcp remove` and verifies
absence. A shared host-process lock rejects registration/deletion during queued
or active temporary MCP injection, preventing turn restoration from erasing the
change. Antigravity creator turns direct registration to My MCPs after completion;
they do not register through Gemini or write the temporary config themselves.

Agent sessions are often sandboxed to their workspace, so the skill tells the
agent to run `scaffold` and `register` with escalated permissions, and
`mcp-tool.mjs register` re-reads the provider config instead of trusting the
CLI exit code (a sandboxed `claude mcp add-json` prints "Added" without
persisting). When the agent still cannot register, the host-side Register in
My MCPs is the recovery path.

The `mcp-creator` skill (`scripts/mcp-creator/skills/mcp-creator/`) interviews
the user, then `scripts/mcp-tool.mjs` scaffolds `user-mcps/<name>/` (server
template, `cortex-mcp.json` manifest, `npm install`), self-tests it over stdio
(`initialize` + `tools/list`, and fails on stdout pollution) and registers it
with `claude mcp add-json -s user`, `codex mcp add`, or
`gemini mcp add --scope user`. Gemini CLI must be installed separately; the host
resolves common install locations/PATH or `GEMINI_BIN`. Its registration is
read from `~/.gemini/settings.json` (respecting `GEMINI_CLI_HOME`) and deletion
uses `gemini mcp remove --scope user`, with removal readback before deleting
the server folder. Gemini is a My MCPs registration target, not a new Cortex
conversation engine or Gemini web tool integration. Gemini CLI 0.62 truncates
`--env` values containing `=`, so registration rejects those values before
writing; configure such values manually in Gemini settings. The host also
checks the saved command, args and env before reporting registration success.
Secrets are passed as
`--env` and stay in the provider config; the manifest records key names only.
The skill has sibling files, so it is installed into `~/.claude/skills`,
`~/.codex/skills` and Meta's Codex home (marker `.cortex-mcp-creator`, a
user-owned same-named skill is never overwritten) the first time `/api/skills`
or `/api/user-mcps` is called.

Configuration mutations delegate to provider CLI commands instead of editing
their config formats directly. Listing runs the CLI asynchronously (concurrent
requests share one run), so a slow `claude mcp list` health check no longer
stalls other routes. Antigravity, Grok, and Kimi do not expose the
central manager.

Claude/Codex/Meta and Antigravity MCP-manager/catalog failures render the shared feature recovery block
with **Ask Cortex to solve the issue**, **Self-fix**, and **Retry**. Transport failures use
the normal filtered renderer Sentry boundary and route 5xx failures use the
instrumented Next boundary. Self-fix performs a fresh provider readback only;
it never repeats add/remove/connect/plugin mutations whose outcome is unknown.
The diagnostic target retains only provider plus random operation identity and
bounded lifecycle facts, never MCP command, URL, environment, credentials, tool
arguments, or provider output.

The separately installed **Chrome DevTools MCP** App Store add-on is not a
central-manager registration. Its exact npm release is installed from the
bundled lockfile and contributed through the shared App Store MCP registry, so
all seven local engines receive the same `chrome_devtools` server after the
explicit global install when the session target is **Isolated Chrome**. Chrome
starts lazily on the first tool call with a fresh temporary headless profile.
The wrapper never attaches to Cortex's
Electron browser partitions or a personal Chrome profile; it disables upstream
usage statistics, update checks, and CrUX lookups, redacts sensitive network
headers, bounds screenshots, and does not opt out of MCP filesystem roots.
This remains a powerful open-network browser: page content is untrusted, page
JavaScript and root-allowed file uploads remain available, and provider Full
access can remove ordinary approval prompts. Uninstall prevents attachment to
subsequent turns; an already-running provider process may retain loaded tools
until it exits.

