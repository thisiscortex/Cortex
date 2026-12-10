### Storage and discovery

`lib/sessions.ts` scans `~/.claude/projects`. Project folder names encode cwd
(the sidebar name itself is provider-neutral, see `docs/FEATURES.md`);
the reader parses Claude JSONL, attachments, tool results, thinking, usage, and
message deduplication. It bounds project/session scanning for UI responsiveness
and hides Cortex's internal `.goal-eval` projects across current and older state
roots.

Claude Desktop's **No folder** chats use private `scratch-workspaces` directories.
Both project readers label the recognized two-workspace-ID/dated-scratch layout
`Claude / No folder` rather than showing those generated IDs. Each project keeps
its original slug and cwd, so separate scratch chats are not merged and resume
and Open with still use the provider's directory. Project display aliases still
override this default.

Session titles come from the transcript's own `custom-title` and `ai-title`
entries. Both are "last wins" — the CLI re-appends its whole metadata block on
every write, so the newest copy sits near EOF however large the transcript has
grown, and a title the user cleared is re-appended as an empty string rather
than deleted. The list reader therefore scans backwards from the tail, prefers
the newest non-empty `custom-title` over `ai-title`, treats a cleared custom
title as a fall-through to the AI title, and only falls back to a bounded full
scan when the tail holds no title at all (a session renamed once and never
written to again). Reading the head instead resolves almost nothing, because
the opening entries are queued operations and attachments that push the first
title well past both the first few lines and the first few kilobytes.
If no native title exists yet (including a fresh print-mode session), both the
catalog and full conversation reader derive up to 80 Unicode characters from
the first visible non-meta/non-sidechain user request. Hidden runtime memory,
attachment paths, tool results, compaction commands and background task notices
cannot become fallback titles. A later native AI or custom title supersedes the
fallback without writing inferred metadata into the provider transcript.
A metadata-only or still-partial session is labelled `New Claude chat` instead
of exposing its UUID. The tail reader accepts JSON whitespace and does not drop
a complete title record that lands exactly at the 64-KiB window boundary.
`readCliSession` applies the same native-title precedence as the list.
`scripts/verify-session-title.ts` covers these cases.
The sidebar rename route appends the same minimal
`{type:"custom-title",customTitle,sessionId}` record as Claude's native rename
store; reset appends an empty `customTitle`, which preserves the existing
fall-through behavior. It refuses a Cortex-owned active turn before touching
the transcript.

Local CLI sessions are observed every second while open, including sessions
created by another Claude CLI or the local Code tab in Claude Desktop. On the
reference Mac, Desktop's `claude-code-sessions` metadata maps `cliSessionId` to
the same `~/.claude/projects/<slug>/<id>.jsonl` files; this does not establish
support for Desktop remote/cloud sessions without a local transcript.
`readCliSession` returns an opaque dev/inode/size/mtime/ctime revision and keeps
four unchanged snapshots under a 32 MiB source-file accounting budget (overridden
by `CORTEX_SESSION_PARSED_CACHE_MB`). Unchanged
GETs can return 304 without reparsing. Append/rewrite invalidates the snapshot;
message UUIDs plus emission kind stabilize row keys across refreshed readback.
Provider user/tool records mark an observed turn active; visible terminal
assistant records, turn-duration, interruption and final API-error records clear
it. A malformed final record stays conservative until its writer completes it.
After 24 hours without writes, the advisory busy state expires read-only; Cortex
never writes a terminal event into a Claude-owned file. A Cortex Stop, failure or
crash can end the CLI before it records an interruption, so a transcript that
is still "mid-turn" but has not been written since Cortex's own turn for that
session ended (plus a 5 s flush grace, `cortexTurnEndedAtForSession`) reads as
settled instead of as an external client; any later write restores the
ordinary observation. The ended time comes from process memory and from the
durable `turn-endings.json` store (`lib/turn-endings.ts`), so it survives app
restarts and is shared by Cortex processes using the same state directory. A
`running` marker whose owning server process has exited is settled once, as
"ended now", on the next read. Busy observed sessions
disable Cortex Send/voice and do not borrow Cortex's Stop/steer for the external process;
ordinary session POST also rejects an observed external Claude turn before
provider dispatch. Updates are limited by when the producer writes JSONL, not
by a private per-token app/CLI transport.

Local macOS Claude Desktop sessions additionally auto-connect when opened through
the separate [Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md).
Its version-qualified native adapter observes selected Desktop permission cards
and exposes receipt-bound AXPress Stop only. Tool permissions are answered through
the official `PermissionRequest` hook installed in `~/.claude/settings.json`,
guarded by `CLAUDE_CODE_ENTRYPOINT=claude-desktop`. This preserves Desktop's
process/browser ownership and leaves terminal and Cortex-owned turns alone.
Hook decisions need no selected Desktop document. Always allow returns the CLI's
suggested rules verbatim for Claude Code to save; physical rule readback and
no-prompt `touch` execution were verified separately from Allow once. Website
consent and Desktop-only dialogs remain read-only; MCP requiring explicit user
interaction is not qualified for hook-only approval. No permission reply uses
synthetic keys, raises Desktop's window or resumes a competing CLI.

Claude auth status is advisory. The renderer retains the last known login state
on timeout, HTTP failure or malformed status and cancels obsolete probes on a
provider/view transition; only a successful explicit boolean status changes the
sign-in gate. Real turns still perform a fresh CLI check. A permission-only 403
is not classified as proof of logout, and the login-required message covers
renewal rather than claiming that account data was removed.

A failed Claude turn raises the sign-in gate (`auth_required`) only through
`isClaudeCliLoginRequiredFailure`. A carried login-required code is trusted:
a failed preflight sets it, and so does the turn runner when the CLI itself
flags an authentication failure (an `authentication_failed` assistant error, or
an `is_error` result saying "Please run /login" / "OAuth token has expired|revoked").
This matters because `claude auth status` only reads stored credentials: a
revoked or unrefreshable token still reports `loggedIn: true`. Any other
auth-shaped failure text is confirmed with a fresh `claude auth status`; an
inconclusive or signed-in probe keeps the original error. The failure text
itself comes only from stderr, an `is_error` result, or a CLI-marked API error
message — never from ordinary reply prose, which previously let a reply that
mentioned "401" sign the user out (`bun run verify:claude-turn-auth-gate`).

