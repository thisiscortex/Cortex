# GPT x Codex

GPT x Codex is an App Store control service that lets ordinary Cortex Codex
chats select reviewed `chatgpt-web/*` models. The route is prepared per process
and applies to turn/compaction. Those model slugs are refused for AG-UI, App
Store apps, AI Trader, CRM, Council, voice and other callers.

Owners: `lib/chatgpt-web-app/`, Codex engine/model catalog and external
`cortex-app-gpt-x-codex`.

Verify: `verify:chatgpt-web-app`, artifact source auth, typecheck and a real
ordinary Cortex chat; do not infer broad provider availability from picker rows.
