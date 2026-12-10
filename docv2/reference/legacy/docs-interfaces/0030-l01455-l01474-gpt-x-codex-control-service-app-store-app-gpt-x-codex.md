## GPT x Codex control service (App Store app `gpt-x-codex`)

Cortex core talks to the app's managed `control` service on
`127.0.0.1:$GPTX_CONTROL_PORT` with the bearer token from the app's
`data/control-endpoint.json` (mode `0600`, rewritten on every service start).
`lib/chatgpt-web-app/control-client.ts` is the only core client.

| Route | Method | Contract |
| --- | --- | --- |
| `/cortex/runtime` | POST `{waitMs}` | Starts the launcher hidden if needed and waits up to 60 s. Returns `{state: ready\|starting\|login_required\|smoke_required\|failed, message, daemonOrigin?}`; `daemonOrigin` is `http://127.0.0.1:<port>` only when `ready`. |
| `/cortex/models` | GET | `{models: [{slug, display_name, context_window, auto_compact_token_limit, default_reasoning_level, …}], stale?}`; served from the last good answer while the launcher is stopped. |
| `/cortex/interrupt` | POST `{threadId, turnId}` | Cancels the browser turn behind a stopped Codex turn. |
| `/cortex/launch` | GET/POST | App Store API 1.7 launch surface (no token). |

Core failures surface as `CHATGPT_WEB_*` codes: `APP_NOT_INSTALLED` 409, `APP_BROKEN` 500,
`LOGIN_REQUIRED` 401, `SMOKE_REQUIRED` 409, `STARTING_TIMEOUT` 504, `RUNTIME_FAILED` 502,
`MODEL_UNAVAILABLE` 409, `TAB_LIMIT` 429, `SURFACE_FORBIDDEN` 403, `ROUTE_MISSING` 500.
`RunTurnInput.chatGptWebAccess: 'cortex-chat'` is the only way an engine turn may run a
ChatGPT Web model (see `docs/PROVIDERS.md`).

