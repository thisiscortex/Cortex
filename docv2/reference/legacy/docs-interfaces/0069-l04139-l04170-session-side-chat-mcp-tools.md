### Session side chat MCP tools

`POST /api/session-side-chat/mcp` uses the same launch capability and active
approval-turn binding (64 KiB JSON envelope, 128 KiB result ceiling, no-store).
The `cortex` stdio server (`scripts/cortex-mcp/side-chat-tools.mjs`) exposes
five tools only while that authority exists, which includes delegated realtime
voice executor turns, so Jarvis voice can drive the side chat. A voice
executor's MCP carries the call-wide approval id (`codex-realtime:<session>:…`)
while its executor turn runs under another id, so the route authorizes through
`isActiveAuthorizedTurn` (`lib/cortex-turn-authority.ts`): the approval turn must
belong to the capability session, and that session must have a running,
non-stopping turn. `/api/cortex-tools` and `/api/conversation-mcp` authorize the
same way, so core and conversation tools also work in voice executor turns;
their approval cards go to the call's approval turn and their receipts stay
owned by the capability session.

- `side_chat_status`: supported/running/busy plus the last agent exchange.
- `side_chat_open {prefill?}`: opens the panel; sends nothing.
- `side_chat_ask {question, openPanel?, waitMs?}`: starts the fork when none is
  running (else reuses the panel's), sends one message and waits up to `waitMs`
  (default 30,000, max 40,000). `state: "running"` means the reply continues and
  is read later through `side_chat_status`. `409 busy` while a reply runs.
- `side_chat_interrupt`, `side_chat_stop` (stop also clears and closes the panel).

Every tool targets the session the workspace reports (`PUT
/api/session-side-chat`) unless `provider` (`claude`/`codex`/`meta`), `slug` and
`conversationId` are all given; with none reported, `409 no_active_session`.
Errors keep the side chat route codes (`unsupported`, `no_history`,
`setup_required`, `failed`). Results report `panel: shown | not_shown |
not_requested`; `shown` means a Cortex window that polled in the last minute is
showing that session, not that the user saw it.

