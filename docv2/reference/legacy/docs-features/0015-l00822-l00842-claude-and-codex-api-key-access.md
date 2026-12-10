### Claude and Codex API-key access

Settings → Accounts → **Model access** lets local Claude and Codex chats use either
the provider subscription login or a usage-billed API key. Keys are input-only,
stored in Cortex's per-app private state, and never returned to the renderer.
Switching modes keeps the inactive key and applies on the next provider turn;
removing it leaves the provider-owned OAuth login untouched. Environment-owned
credentials are shown read-only. Claude receives a fixed `apiKeyHelper` command,
so the key is not placed in argv or the provider environment. Codex app-servers
activate the key through `account/login/start` with an ephemeral credential
store; the shared `~/.codex/auth.json` used by Codex and ChatGPT web is not
modified. A key rejection opens a replace-key composer gate rather than the
subscription login card. Subscription quota controls are unavailable while a
managed API key is active because those turns use API billing.
In API-key mode the model picker is account-scoped: Claude reads the active
models from Anthropic's fixed `/v1/models` endpoint with that exact key, and
Codex reads `model/list` from the key-authenticated ephemeral app-server.
Subscription aliases, ChatGPT Web rows and bundled/fallback models are not
merged into these lists. A catalog failure leaves the picker empty with an
error instead of advertising a model the key may not be authorized to call.

