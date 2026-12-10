## Installed response styles

Response-style add-ons currently apply to ordinary typed Claude and Codex local
sessions. Codex refreshes resumed host guidance through its native developer-role
history channel. Kimi remains excluded because resumed instruction replacement
is not yet supported.

Codex app-server v2 may emit an `error` notification with `willRetry: true`
while it reconnects a response stream. Cortex keeps that turn pending until a
terminal `turn/completed` or non-retry error; Stop and the configured timeout
remain terminal. This prevents transient provider 503/WebSocket notices from
being reported as a false Cortex 502.

For a resumed Codex thread, Cortex appends the current host system guidance as
one native developer-role Responses item through `thread/inject_items` before
starting the next turn. This preserves the thread ID and leaves the normal
Cortex transcript reader's user/assistant rows unchanged, but it is provider
history and therefore adds input-token cost. If the selected app-server rejects
the native operation, Cortex fails the turn before model generation rather than
running stale host guidance.

Hidden per-turn context (the runtime-memory and surface-context blocks that the
session routes prepend to the prompt) does not stay in the Codex user row.
`runAppServerTurn` splits that leading prefix off with `splitHiddenTurnContext`
and sends it as a separate **user-role** item through `thread/inject_items`
immediately before `turn/start`, so `turn/start` carries only what the user
typed. The item is model-visible, but it sits outside any turn, so Codex's own
thread projection and title preview omit it, and the Codex app no longer shows
the Cortex wrapper as the user's message. It keeps the user trust tier; it is
never a developer item. An explicit RPC rejection falls back to the old inline
prompt. Closure, Stop, or timeout before the reply fails the turn rather than
risk delivering the context twice. Steering, `/goal` continuations, and
usage-limit continuation prompts carry no hidden prefix, so they inject nothing.
Claude, Grok, Kimi, Antigravity, and Meta Muse Code still receive the inline
prefix. Antigravity's normalized transcript reader strips the exact hidden
runtime/browser-memory envelope from `USER_INPUT` before producing a user row,
so Cortex titles, chat bubbles, portable forks, and normalized exports expose
only the user's visible request even for older `agy` transcripts that persisted
the inline wrapper. Raw provider JSONL export remains byte-for-byte provider
data.

Claude's CLI defaults to snapshotting the first system/developer guidance for a
conversation. When the selected binary advertises `--system-prompt-snapshot`,
Cortex passes it as `off` with host guidance, so resumed turns receive current
state such as a response-style Normal or uninstall transition without rewriting
the provider transcript. Cortex probes the selected binary's bounded `--help`
output and keys that result to executable identity/timestamps; older or
user-overridden binaries without the flag retain legacy append behavior and are
not claimed to support current-state replacement.

Claude typed turns request partial `stream-json` messages. Thinking text is
forwarded on `content_block_start`/`thinking_delta` with a message-scoped block
ID, so the renderer shows one growing reasoning row before block completion.
`content_block_stop` and the completed `assistant` snapshot do not replay it;
signature deltas remain private to the provider. Tool input still waits for
block stop so the tool card receives complete JSON. A transcript with only
tools has no reasoning text to display; its latest tool description remains
visible as progress above the collapsed tool group.

