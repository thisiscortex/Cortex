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

