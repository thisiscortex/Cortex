### Conversation MCP: search/history, transcripts, open/fork/import/merge

`POST /api/conversation-mcp` accepts exactly `{tool, arguments}`. It authenticates
`X-Cortex-Capability` against the loopback origin and a matching active
`X-Cortex-Turn-Id` before reading the body (`isActiveAuthorizedTurn`; a realtime
voice call's approval id counts while the session's executor turn runs). Missing,
foreign-session, revoked or stopped authority returns 403. JSON requests are
limited to 16384 bytes, exact argument keys are enforced, and responses are no-store with a 128 KiB budget.
Success is `{ok:true,...}`; errors are `{ok:false,code,error}`. Provider error
status/known code is retained without echoing private request/credential text;
unknown codes become `source_http_<status>`.

The existing `cortex` server advertises these 12 tools only with host capability
and approval-turn authority. Provider wiring and the voice durable-executor
boundary are inherited from that server; no new persistent MCP configuration is
written. Meta Muse subscription does not receive the core MCP bundle; its
separate session construction may attach only the management server and an
explicitly enabled `computer_control` server.

| Tool | Arguments and result |
| --- | --- |
| `conversation_search` | `query` (1–200 chars), optional unique `sources` (local/chatgpt/claude/gemini/grok-web; defaults all), `limit` (1–50, default 25). Returns independent `{source,ok,scope,items}` sections or source errors. Local results include `readRef` with exact transcript tool identities. Gemini/Grok search is recent-100 titles only, excluding the renderer opened-body cache. |
| `conversation_list` | `source` (local/chatgpt/claude/gemini/grok-web/cowork); local requires seven-provider `provider`. Optional `cursor`, `limit` (1–50, default 25). Local preserves catalog rows/coverage/cursor. ChatGPT preserves account pagination; Claude's list is the recent 50; Gemini/Grok use their recent 100; Cowork is local read-only history. |
| `transcript_read` | `source`, `conversationId`; local also `provider`,`slug`, Cowork also `accountId`,`projectId`. Optional supported local `agentId`, `format` (json/markdown, default json), `cursor`, `maxChars` (256–24000, default 12000). Returns `content`, `start`,`end`,`totalChars`,`snapshot`,`nextCursor`,`activeTurn`,`warnings` and source identity. Concatenate fragments before parsing JSON. JSON includes local `forkPoints` (`sourceMessageIndex`,`cutoff`); selectors grant no write authority. |
| `subagent_list` | `provider`,`slug`,`conversationId`; optional `offset`,`limit` (default 25). Returns bounded Claude/Codex/Meta references, `total`,`nextOffset`. Other providers return 422 `subagents_unsupported`. |
| `session_open` | Exact local `provider`,`slug`,`conversationId`; optional `surface` (`workspace` default or `popup`). After provider readback, dispatches only that identity to the private Electron session-open host. Returns `state:"accepted"` after native acceptance, not transcript health. It never accepts URL/cwd/title/path or sends/resumes the session; unavailable desktop is `desktop_required`. |
| `session_create` | Exact local `provider`, `message` (<= 8000 chars); optional absolute existing `cwd` (default `~/cortex-custom`), `open` (default true), required `clientRequestId`. Approval-gated mutation: creates a `create`-origin session through the shared child-turn lease, runs the first turn in `plan` (read-only) mode, then opens it in the workspace. Result `session:{provider,slug,sessionId,cwd}`, `reply`, `opened`; poll `conversation_operation_status`. A failed open reports `opened:false`, never a failed create. |
| `fork_create` | `sourceProvider`,`sourceSlug`,`sourceSessionId`,`targetProvider`,`clientRequestId`; optional exact `cutoff:{version:1,messageDigest:<64 lowercase hex>}`. Existing preparation uniquely resolves the completed prefix and rejects active parents; result is a draft, never a dispatched child. |
| `fork_read` | `forkId`; optional `offset`,`limit` (default 20). Returns existing ready_draft/reconciliation_required/adopted state and bounded portable history; dispatch secrets are not returned. |
| `conversation_import` | Four-web-source `source`,`conversationId` (existing 8–200 ID contract), `clientRequestId`, exactly one absolute `targetDirectory` or `parentDirectory`. `targetDirectory` remains the exact project cwd and may already contain files/sessions; each archive is appended below `.cortex/conversation-imports/`. The pipeline returns `projectPath`,`archivePath`,`bootstrapPrompt`,`archive` metadata/completeness and `report`. No CLI turn is launched. |
| `merge_create` | `forkId`,`clientRequestId`. Existing adopted same-folder inactive-child merge is staged; readback verifies its pending receipt (or consumed history if the parent already consumed it). Returns that verified state, never infers consumption. |
| `merge_list` | `provider`,`conversationId`; optional `offset`,`limit` (default 25). Returns pending/consumed metadata without message bodies, `total`,`nextOffset`. |
| `merge_discard` | `provider`,`conversationId`,`forkId`,`clientRequestId`. Exact approval, existing pending-merge DELETE and absence readback. Consumed history and project files remain unchanged. |
| `conversation_operation_status` | Exact UUID `operationId`; optional `waitMs` (0–25000). Same authorizing session only. Returns the receipt and any verified result; missing/restarted/foreign receipt is 404 `operation_unavailable`, never inferred success. |

Offsets are 0–1000000; identities are bounded single segments, never arbitrary
filesystem paths. Cursors are at most 4096 chars. Transcript cursors bind exact
identity/format/content hash and return 409 `cursor_stale` for changed sources.
Transcript reads reuse the explicit full-export engine path and existing
source-neutral event/redaction helpers; they do not substitute the UI's truncated
window or return raw provider JSONL/private reasoning. Existing field caps are
disclosed in export warnings. No new transcript store or snapshot cache is added.

Session-open/fork/handoff failures can include a bounded version-2
`diagnosticContext`. Unexpected terminal failures also enter the filtered Sentry
path without waiting for local incident capture or diagnosis; expected denial,
busy, missing-login and unsupported-pair outcomes remain local only. The
diagnostic context contains the exact local identity and allowlisted stage facts,
never transcript/prompt content, cwd, native bearer or MCP arguments.

Mutations return immediately with `{operation,message}`. Receipts contain
`id`,`tool`,`state`,`createdAt`,`updatedAt` and optional verified `result` or safe
`code/error`. States are awaiting_approval/running/succeeded/failed/unknown.
Exact mandatory approval precedes dispatch, followed by an active-turn recheck;
Stop before dispatch prevents the write. Stop/transport loss after dispatch does
not erase an operation. Stable `clientRequestId` values deduplicate canonically
identical arguments within the authorizing session; changed reuse returns 409
`idempotency_conflict`. Concurrent/unknown target locks return 409
`operation_in_progress`. Network loss, malformed write receipts and post-dispatch
5xx are unknown, never success. The map holds at most 128 receipts; completed
receipts can expire after one hour, unknown receipts retain their lock until
host restart. Polling/retries must respect this process-memory limitation.

