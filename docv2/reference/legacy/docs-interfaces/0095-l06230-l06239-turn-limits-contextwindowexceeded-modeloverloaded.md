### Turn limits (`context_window_exceeded`, `model_overloaded`)

The session stream's `error` event carries one of these codes
(`lib/turn-limit/turn-limit.ts`). Codex maps the app-server's `codexErrorInfo`
(`contextWindowExceeded`, `serverOverloaded`) with the message as fallback;
Claude has no structured field here, so the CLI's sentence is matched
("Prompt is too long", "API Error: 529 …"). The renderer keeps these in
`ChatState.turnLimit`, never in `ChatState.error`, which would replace the
transcript and disable the context controls.

