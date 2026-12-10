### Chat HUD provider scope (`CORTEX_CHAT_HUD`, behind a flag)

The chat HUD (plans/cortex-chat-hud) observes and sends to existing
cwd-backed local sessions only, across all seven canonical `EngineKind`
providers above (Claude, Codex, Meta Model API, Local, Antigravity, Grok, Kimi) — the same
local-session streaming protocol and provider adapters this document already
describes, unchanged. Claude.ai, ChatGPT/Codex web, Gemini, Grok.com, and
Cowork are explicitly out of scope for version 1: the HUD action is disabled
with an explanatory reason for an ineligible source rather than silently
degrading to a partial experience.

