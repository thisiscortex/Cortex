### ChatGPT Web models (GPT x Codex App Store app)

Codex models whose slug starts with `chatgpt-web/` are not an `EngineKind`: they
are ordinary Codex turns whose app-server process is routed to the installed
`gpt-x-codex` app (`lib/chatgpt-web-app/`, sibling repository
`thisiscortex/cortex-app-gpt-x-codex`). `runCodexTurn` asks the app's managed
control service for readiness (`POST /cortex/runtime`, which starts the app's
hardened launcher hidden), then passes per-process `-c` overrides:
`openai_base_url` pointing at the app's loopback Responses daemon, the pinned
realtime WebRTC base URL, and the account row's `model_context_window` and
`model_auto_compact_token_limit`. Nothing is written to `~/.codex/config.toml`;
rollouts stay in `~/.codex/sessions`. Stop also calls the app's
`/cortex/interrupt`, because closing Codex's HTTP stream does not end the ChatGPT
browser generation. Manual compaction of a ChatGPT Web session uses the same route.

**Exposure boundary.** ChatGPT Web models are for Cortex's own chats only:

- Engine turns require `RunTurnInput.chatGptWebAccess === 'cortex-chat'`, set only
  by `app/api/session/new`, `app/api/session/[slug]/[sessionId]` and
  `app/api/error-fix`; council, voice delegation, OpenBot AG-UI and any App Store
  path get `CHATGPT_WEB_SURFACE_FORBIDDEN`.
- `runHeadlessStructuredInference` (App AG-UI `llm:invoke`, CRM, AI Trader) refuses them.
- App AG-UI `selection()` substitutes Cortex's native default Codex model when the
  saved Codex default is a ChatGPT Web model.
- `getAgentModelCatalog` never lists them. Only `getSelectableAgentModelCatalog`
  (model picker and settings validation) and `resolveAgentTurnConfig(..., { cortexChat: true })`
  append them after native rows, so default models stay native.
- `appServerArgs` refuses to spawn an app-server for a ChatGPT Web slug without its route.

Errors carry `CHATGPT_WEB_*` codes (`lib/chatgpt-web-app/errors.ts`). Browser-only:
the model cannot call local tools. Verify with `bun run verify:chatgpt-web-app`.

