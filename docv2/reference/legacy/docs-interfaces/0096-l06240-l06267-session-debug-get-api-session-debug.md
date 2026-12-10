### Session debug (`GET /api/session-debug`)

Same-origin only. Query: `sessionId` (optional filter), `limit` (traces, default 5, max 20) and
`cursors=<traceId>:<seq>,…` (a trace with a cursor returns only newer entries). Returns
`{ traces: [{ id, provider, sessionId?, startedAt, endedAt?, state: running|completed|failed, dropped, entries: [{ seq, at, kind, text, truncated? }], lastSeq }] }`,
newest first, at most five. `kind` is `spawn | stdin | stdout | stderr | rpc-out | rpc-in | exit | error`.
The store (`lib/session-debug/store.ts`, on `globalThis.__cortexSessionDebug`) is
in-memory and bounded (20 traces, 8 pinned head + 800 tail entries each, payloads
capped). Child environment variables are recorded by name only and payloads are
redacted; a new Claude session is matched by its id once the CLI announces it.
Tool calls and results are kept up to 100,000 characters per entry (other
streaming payloads 1,500; 3,000,000 characters per trace, oldest dropped first); a
cut entry says how much was shown.

The panel opens after five clicks within 1.5 s on an assistant avatar
(`SessionDebugController` in `ChatShell`; with a Brain, each click still opens the
Brain picker as before). A failed turn leaves no avatar, so the error card's icon accepts
the same five clicks. It selects the newest trace that carries a prompt (Claude
stdin, Codex `turn/start`/`turn/steer`) or has failed; other helper clients (title,
goal) sit behind a toggle. Requests Cortex sends on its own (the repeated
`thread/backgroundTerminals/list` poll and the next-message suggestion: Codex
`thread/sample`, Claude `prompt_suggestion` events) are grouped behind a toggle and
labelled BACKGROUND. A `running` trace with no other traffic for 5 s reads as idle.

A turn that fails before an engine traces it (login check, update guard, a CLI that
dies on a preflight call) gets a `failed` trace holding the same message the chat
shows, recorded by the session routes' generic error branch (`recordDebugFailure`).

