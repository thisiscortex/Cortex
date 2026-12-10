### Turn execution

Settings can select a Cortex-managed Claude API key without changing the app's
isolated subscription login. The key lives only in the private provider-auth
record and Claude receives a fixed `apiKeyHelper` through the same per-process
`--settings` JSON that already carries Fast/plugin safety. Login probes and
OAuth renewal are skipped in this mode; model discovery, turns, compact, side
chat, goals, Knowledge Graph and structured inference all use the helper.
Removing or deactivating the key returns to the existing OAuth path. A rejected
key raises the replace-key gate and never runs OAuth diagnostics as if the user
had signed out.
While this mode is active, model discovery calls Anthropic's fixed
`GET /v1/models?lifecycle[]=active` with the same key and maps only the returned
active IDs/capabilities into the picker. It never merges CLI aliases or curated
fallback rows; an auth/catalog failure therefore fails closed with no selectable
models.
The live catalog keeps an explicit `claude-haiku-5-5` choice next to the
provider's `haiku` alias: Claude Code may promote that alias to Sonnet in Plan
mode, while the pinned choice preserves the selected lower-cost billing model.

`lib/engines/claude.ts` runs the Claude CLI in print mode with
`--output-format stream-json --verbose --include-partial-messages`. It:

- resumes with `--resume` or creates a new persisted session;
- writes the prompt (with its hidden runtime memory, which can include a
  ~128 KB cross-provider fork archive) to the CLI's stdin, never argv: Windows
  caps a command line at 32,767 chars and a positional prompt fails to spawn;
- passes stable app guidance via `--append-system-prompt`;
- emits live text, message boundaries, completed tool inputs, and thinking;
- logs one `[claude-turn-metrics]` line per turn (`claude-turn-metrics.ts`): spawn
  timings plus the names, never the values, of spawn inputs that changed since
  the session's previous turn;
- gives each session one lease (`lib/codex-session-leases.ts`) instead of per-turn
  credentials in its spawn inputs, so a resumed session's inputs stay the same
  from turn to turn. Claude's MCP `_meta` names neither session nor turn, so a
  Claude lease records the Cortex turn running on it and the lease alone resolves
  to that turn, refused when none runs. CRM, Local Concierge, `cortex`,
  `cortex_context` and App Store approvals use it as on Codex; the PreToolUse hook
  URL holds the `codex-lease:<token>` reference. An installed isolated Chrome
  DevTools child receives a purpose-separated token derived from this stable
  process lease, so its runtime lease does not make otherwise identical held
  turns respawn. A lease lives until 3 h idle,
  beyond each CLI process. The second turn of a new session still differs (its id
  was unknown at the first spawn), and a trading mention still changes the inputs
  on purpose, for that turn only;
- with `CORTEX_CLAUDE_HELD_SESSIONS=1` (off by default) keeps a chat turn's CLI
  alive for the session's next
  turn (`claude-held-sessions.ts`, `--input-format stream-json`, only callers that
  pass `holdProcess`). At most 2 are held, for 30 minutes idle, and each costs
  about 1.9 GB with its MCP children. Each prompt carries a `uuid` and the CLI
  runs with `--replay-user-messages`, so a turn counts only results after its own
  prompt's echo: a resumed CLI may first run a turn queued in the transcript, such
  as a stopped background task's notification. A turn resolves at `result` once
  `background_tasks_changed` lists no task, and waits 1 s for a follow-up if a task
  ran, matching a one-shot turn that ends only when the CLI exits. A holder is
  dropped when spawn inputs differ, when the transcript's size or mtime changed
  (another writer), or when the CLI starts model work with no Cortex turn running.
  Stop and steering send the CLI's `interrupt` and keep the process if it confirms
  within 3 s; otherwise, or while a background task runs (an interrupt leaves it
  running), they stop the process group. Failures end the process, and stopping a
  background task of a running turn uses `stop_task`. A process found dead before the prompt is
  written is replaced; one that dies after is an error, never a second send.
  Compact, rewind, chat lock creation, Remote Control, one-shot turns on the session,
  sign-in and CLI updates release the holder first, and a locked chat never holds.
  Delete kills it instead, because a normal close appends to the transcript. A
  replaced CLI executable also changes the spawn inputs. A held CLI registers in
  `~/.claude/sessions`, so `findClaudeSessionOwner` reports it until released;
- uses a generated settings payload and permission hook for interactive
  approvals;
- uses `--permission-mode plan` in Plan mode and
  `--dangerously-skip-permissions` for Full/non-interactive calls;
- loads the Obsidian skills with `--plugin-dir` when opted in;
- merges computer-control, installed OpenMontage, installed AI
  Trader, explicit Builder-assistant, the allowlisted capability reader, and
  Cortex native-scheduling MCP servers into
  one `--mcp-config`; and
- waits for the on-disk transcript to exist before advertising a new session as
  safe to interrupt/resume.

For ordinary Cortex chat turns, the session route supplies a host-derived Fast
configuration after final model selection. `runClaudeTurn` merges the explicit
`fastMode: true|false` value into the one existing per-process `--settings` JSON
before plugin-safety settings are applied. Approval hooks, permission modes,
MCP configuration and other generated settings remain in that same object.
After the live probe verifies this CLI contract, this makes Off authoritative
even when the user's Claude settings enable Fast, without writing
`~/.claude/settings.json`; an older or unverified CLI receives no new key.
Compaction and headless Claude work receive no Cortex Fast override. Claude may continue successfully at Standard
speed when its own rate-limit, credit, organization, or connectivity policy
cannot serve Fast; Cortex accepts that result and never launches a duplicate
Standard turn.

Builder-created Develop checkouts have a separate Claude trust boundary. If
Claude's provider-owned `~/.claude.json` does not explicitly mark that exact
workspace trusted, Cortex adds `--setting-sources user` so repository-supplied
`.claude/settings.json` permissions are not activated and cannot abort a
non-interactive turn. Cortex never writes the trust decision on the user's
behalf. Once the user accepts Claude Code's interactive trust dialog for that
workspace, normal project/local setting-source behavior resumes.

`lib/claude-cli-auth.ts` distinguishes logged-out failures. The status/login API
routes drive the setup card. Claude and Codex status GETs await asynchronous CLI
probes, share a probe already in flight, and cache successful logged-in status
for 60 seconds. Logged-out results and probe errors are not retained, so a new
login or recovery is visible on the next request. This is advisory UI state;
the fresh checks used to start actual turns keep their existing behavior.
`bun run verify:cli-auth-status` exercises both routes with delayed local CLI
fixtures, including timeout cleanup, recovery and event-loop responsiveness.
On Windows, Apple Silicon macOS and Linux, Claude's browser authorization runs
in the native internal-browser partition with automatic callback-code submission.
The setup card opens the printed CLI authorization URL in Cortex, polls docked
pages and native popups for the callback, and closes the browser on completion.
Intel Macs use the default external browser instead. The card allows reopening
the authorization page and submitting its pasted code; CLI completion is also
observed automatically. External login never polls or closes the internal browser.
The login API owns this choice and returns `browserMode: internal|external` in
every session snapshot. `lib/claude-cli-login-browser.ts` uses the host platform
and architecture, probing `hw.optional.arm64` asynchronously for an x64 macOS
process so Apple Silicon under Rosetta still uses the internal flow. The bounded
probe is cached per server; an unavailable probe on an x64 Mac selects external.
The renderer does not infer hardware from the legacy `MacIntel` browser label.
The CLI's own browser opener is suppressed on every platform.
The MCP-management work preserves this baseline login path: it does not capture
Claude OAuth response bodies for automatic code submission or restart a healthy
federated login merely because its popup closed. Those experimental local-login
changes were reverted after reviewing their shared production execution path.
Native views and sign-in children retain Electron's original browser identity,
including its runtime/app product tokens and actual OS/Chromium version.
The controller does not globally rewrite the session, page or application
fallback user-agent. A Windows Electron 42.4.1 comparison reproduced Google's
insecure-browser rejection with the former stock-Chrome-shaped rewrite, while
the original identity reached account lookup for a reserved invalid address.
This establishes the identifier-stage regression, not a completed account
authorization or a macOS runtime qualification. Federated account popups are reported separately
from docked pages. These federated account popups match the docked opener's
sandbox state (Electron 45 severs `window.opener` on a mismatch), explicitly
omit the browser preload (including inherited opener preload), and do not
receive automatic CDP diagnostic attachment or registered page injections.
Manual authentication retains the shared browser partition and window opener.
Google top-level OAuth responses have only their COOP headers
removed inside this partition so the popup can preserve its opener and return
the provider result to Claude.ai; all other response headers and origins retain
normal Chromium enforcement. A popup that remains blank or loses its renderer
is closed and retried once after the current CLI login process is cancelled.
A normal provider-driven popup close is not treated as failure because it can
precede the docked Claude callback. The CLI route and Electron popup controller append
redacted lifecycle events to the bounded `claude-cli-login.log` under the
Cortex state root. Google can still reject embedded-browser authentication with
"This browser or app may not be secure"; a public Google form or a local popup
fixture does not prove Google-to-Claude account authorization. Test the real
flow manually after restarting Electron. For internal login, Claude's Continue
with email remains available if Google declines the embedded flow. Renderer
platform fixtures do not qualify either Mac architecture's real account login.

