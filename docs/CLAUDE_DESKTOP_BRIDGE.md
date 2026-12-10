# Claude Desktop session controls

Status: implemented 2026-10-07; automated verification passes (`bun run
verify:claude-desktop-bridge`). The hook mechanism itself was qualified
physically against Claude Desktop 2.26454.0 with a project-scoped test hook (see
Evidence). The integrated Cortex UI path was physically exercised on 2026-10-07
with Bash allow/deny/always, Edit, ordinary MCP, subagent Bash and concurrent
Desktop sessions. Explicit-interaction MCP and early Desktop-first cleanup have
limits documented below. The packaged app has **not** been physically qualified;
see Rollout. macOS Desktop only; Windows/Linux and
remote/cloud sessions are unsupported.

## Authority

Claude Desktop owns its process, browser, permissions and provider files. Cortex
never writes into Desktop's processes or UI to answer permissions. Two
mechanisms, each with one job:

| Job | Mechanism |
| --- | --- |
| Tool permissions (Bash, Edit/Write, MCP, web tools) | Claude Code's official `PermissionRequest` hook, installed in `~/.claude/settings.json` |
| Stop while Desktop is generating | macOS Accessibility `AXPress` on Desktop's own Stop button (the only native action) |
| Website consent (`browser:open_site`) and other Desktop-only dialogs | Not answerable. Shown read-only from the native read, with "Open Claude Desktop" |

An MCP tool declaring `_meta["anthropic/requiresUserInteraction"]` is not
qualified for hook-only approval. In the physical fixture Cortex delivered the
hook response, but Desktop retained its permission card and the tool executed
only after Desktop's own Allow once. Delivery must not be reported as tool
execution. Ordinary MCP without this declaration completed through the hook.

Desktop deep link: `claude://claude.ai/epitaxy/local_<desktopSessionId>` opens
the exact session (`openClaudeDesktopSession`); only the validated ID shape is
used.

## Permission hook

Desktop starts its Claude Code children with `--setting-sources=user,project,local`
and `--permission-prompt-tool stdio`, so user hooks apply. For a request the CLI
asks Desktop (card) and runs the `PermissionRequest` hook concurrently; the first
answer wins. When the hook answers first the CLI cancels the Desktop question
(`control_cancel_request`). The hook process is **not** terminated when Desktop
answers first.

```
Desktop CLI ─PermissionRequest─▶ hook script ─curl─▶ POST /api/external-session/claude-desktop/permission
            ◀─ decision JSON, or nothing (Desktop decides) ─┘
Desktop CLI ─PostToolUse / PostToolUseFailure─▶ same script/endpoint ─▶ releases the waiting request
```

- Script: `~/.cortex-ai-sessions/hooks/claude-desktop-permission-hook.sh` (POSIX
  `sh` + `/usr/bin/curl`, written by `electron/claude-desktop-hook-installer.js`).
  It does nothing unless `CLAUDE_CODE_ENTRYPOINT=claude-desktop` (terminal and
  Cortex-run sessions are untouched), reads `URL`/`TOKEN` from
  `~/.cortex-ai-sessions/claude-desktop-hook.env` (mode 0600, written by Electron
  main at launch and removed at quit), only contacts a loopback URL, always exits
  0 and prints a decision only for HTTP 200. Cortex not running, a stale token or
  any error leaves Desktop's own card authoritative.
- Settings entries: `PermissionRequest` (timeout 600), `PostToolUse` and
  `PostToolUseFailure` (timeout 5), identified by the script's absolute path.
  Install/uninstall are idempotent, preserve every other key and hook, write
  atomically, keep a one-time `settings.json.cortex-backup` and never overwrite a
  settings file that is not valid JSON. The About page has a switch
  (`/api/external-session/claude-desktop/hook`, same-origin POST only); turning it
  off removes only Cortex's entries and writes `claude-desktop-hook.disabled`,
  which startup respects. This is the one place Cortex edits global Claude
  settings; it supersedes the earlier "no global hook" rule.
  Removal also preserves a user's other hooks and matcher metadata if they were
  appended to the same group as Cortex's entry.
- Endpoint auth: per-launch `ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN` (shared by
  Electron and Next, scrubbed from provider child environments, never
  renderer-visible), loopback host, no browser Origin, 64 KiB body. The payload's
  `transcript_path` must be `<claude projects>/…/<session_id>.jsonl`.
- Not handled by the hook (endpoint answers nothing): `AskUserQuestion`,
  `ExitPlanMode`/`EnterPlanMode`, any `ask_user_question` tool, sessions with a
  Cortex-owned active turn (those keep `lib/approval-registry.ts` and
  `scripts/permission-hook/`).
- Registry (`desktop-permission-registry.ts`, process memory): a request is
  pending up to 300 s, max 8 per session and 64 total. It ends as answered in
  Cortex, answered in Desktop, or expired/abandoned (CLI dropped the hook). A
  decision is single-use and bound to its session.
- **Always allow** is offered only when the CLI's `permission_suggestions`
  contains an `addRules`/`allow` entry, and only those entries are returned as
  `updatedPermissions` (verbatim, never a rule Cortex invented). The rule is
  saved by Claude Code to the destination it chose (normally `localSettings`).
  This does not waive independent file checks for shell redirections. The real
  echo-with-redirect fixture saved the exact suggested Bash rule but was asked
  again; the no-redirect `touch` fixture repeated without another permission.
- "Answered in Desktop" is detected by, in order: the `PostToolUse`/
  `PostToolUseFailure` hook for the same session/tool/input, and a native read
  showing no permission card on two consecutive reads for a request older than
  two seconds. Neither can confirm approval of a request still awaiting a long
  tool run; a wrongly released request only hands the decision back to Desktop.
- Decisions return through the existing sender-bound Electron IPC and the
  `external-runtime` POST (`allow`/`deny`/`allow_always` with the request id as
  `controlId`, server-only bearer). `confirmed` means the decision was delivered
  to the waiting hook; the tool result is what proves Desktop continued.

## Native read and Stop

The Node-API adapter (`native/claude-desktop-bridge/bridge.mm`) runs in the
Electron process's Accessibility context, targets the fixed Claude bundle ID and
exactly one `claude.ai/epitaxy/local_<id>` document, and reads only
controls/permission copy (no screenshots, cookies or tokens). It reports
`phase`, `canStop` and any read-only permission dialog. The only action is
`stop`: it needs a one-use 15 s receipt bound to the identity generation and the
native snapshot hash, rechecks both immediately before `AXPress`, and is
confirmed only by a fresh idle snapshot with no Stop control. Unknown app
versions (qualified: 2.26454.0) expose no mutation. The session must be selected
in Desktop for the native read to work; the hook path does not need that.

Identity (`claude-desktop-metadata.ts`) maps the CLI session ID (Cortex's) to
Desktop's `local_…` ID from `claude-code-sessions` metadata; absent, archived or
ambiguous mappings have no native read or Stop. Hook requests are keyed by CLI
session ID and need no metadata.

## Lifecycle

`GET/POST /api/session/<slug>/<sessionId>/external-runtime?provider=claude` is
independent of the Cortex-owned `runtime=1` and interrupt/approval APIs. GET
merges a pending hook request into `runtime.permission` (`source: "hook"`, with
`kind`, `command`, `toolName`, `target`, decisions) ahead of the native
read-only dialog (`source: "native"`, no decisions). The UI reuses the ordinary
`ApprovalInline` card and composer Stop; Desktop sends are blocked while native
activity or a hook request is active. A Cortex-owned turn on the same session
makes the whole path inert.
Pending hook requests also block competing Cortex sends when Desktop identity
or its selected document is unavailable; this guard is rechecked after native
reads as well.

## Verification

- `bun run verify:claude-desktop-bridge`: metadata identity; hook payload,
  transcript, token and body boundaries; allow/deny/always; Desktop-answered
  release; abort; caps; the real installed script talking to the real route;
  installer idempotence/preservation/opt-out/invalid-JSON; runtime receipts and
  hook overlay; route and host fixtures; native source policy (no synthetic
  input, no waits) and read-only live qualification.
- `node scripts/verify-claude-desktop-bridge-native.cjs --live-read <Desktop ID>`:
  explicit read-only physical qualification plus a rejected stale Stop.
- Existing regressions: `verify:approvals`, `verify:steering`,
  `verify:session-runtime-etag`, `verify:session-runtime-approval`,
  `verify:session-transcript-renderer`, `verify:system-prompts`, typecheck, build.
- Real actions must use a disposable Desktop session in `default` mode, never the
  user's unfinished task.

## Evidence (2026-10-07)

| Check | Result |
| --- | --- |
| Headless Desktop-bundled CLI 2.1.289, Desktop flags | `can_use_tool` sent to host; hook ran concurrently; hook answer → `control_cancel_request`, tool ran, `addRules` saved to `settings.local.json` |
| Real Desktop session, project hook, `default` mode: hook `allow`+rule | Tool ran, rule saved |
| Same, user clicked Allow in Desktop first | Tool ran; hook process kept waiting (hence PostToolUse/native release) |
| Same, hook `deny` | Tool result "Permission denied by PermissionRequest hook" |
| Hook stdin | `session_id`, `transcript_path`, `cwd`, `permission_mode`, `tool_name`, `tool_input`, `permission_suggestions`; no `tool_use_id` |
| A hand-written prefix rule did not cover a redirecting command | Reason to return CLI suggestions verbatim |
| Earlier Accessibility bridge (superseded for permissions) | Allow once/website/Always allow and Stop physically verified on 2.26454.0, with a 400 ms click guard and a 650 ms wait; removed in favour of the hook |
| Integrated UI, Bash allow once / deny | `source: hook` card on Cortex returned the decision to the real Desktop CLI. Allow created the exact marker; deny produced `Permission denied by PermissionRequest hook` and no file |
| Integrated Always allow | Exact CLI-suggested rules persisted in test-project local settings. `touch integrated-touch.txt` repeated without another permission. Redirecting echo required a separate file check on repeat |
| Background / session isolation | While Desktop selected another session, Cortex answered the waiting hook. Two session-specific requests coexisted; answering Bash A left MCP B pending |
| Edit / ordinary MCP / subagent | Edit changed the intended marker. Ordinary MCP returned its requested marker after Cortex Allow once. Subagent Bash reached the parent session's card and created its marker after approval |
| MCP requiring explicit user interaction | Hook HTTP 200 did not finish the call; Desktop Allow once did. Not qualified for hook-only approval |
| Desktop-first long Bash | Desktop's answer ran the delay and marker. PostToolUse released the hook. The debounced native read did not clear Cortex's card before the long tool finished in this run |
| Stop after hook approval | Cortex's ordinary Stop settled Desktop to idle, left the stop marker absent and left no marked delay process |
| Cortex-quit failover | With a real hook request pending, Cortex and its server were shut down and the hook runtime file was removed. Desktop's own Allow once still ran the marker command |

## Rollout

Pending before this is called qualified:

1. Early clearing of a card answered in Desktop while the tool is still running
   remains a limitation; opt-out install/removal is verified in isolated settings
   fixtures, with startup install and quit failover exercised on the real app.
   Basic integrated approvals/Stop are covered by the evidence above.
2. Packaged macOS: the native adapter (Stop/read) in the signed app's
   Accessibility context, and the packaged hook install path.
3. Windows would need a `.cmd`/PowerShell hook and has no verification target.

## Direct-control discovery (2026-10-07, unchanged)

The installed bundle contains private `LocalSessions.respondToToolPermission` and
`LocalSessions.stop` IPC. They are not an externally callable endpoint; observed
CLI children use Desktop-owned stdio, no TCP listener was found, and the
`CLAUDE_BROWSER_BRIDGE` socket only routes browser-open URLs. Do not spoof card
provenance, patch the signed app, enable debugging transports, or write to
Desktop-owned CLI stdin. The public hook, Agent SDK permission callback and
Remote Control remain the sanctioned routes.
