### Exact route inventory

This literal index is intentionally redundant with the grouped descriptions so
an agent can diff the documentation against `find app/api -name route.ts`.

| Route | Exported methods |
|---|---|
| `/api/about` | GET |
| `/api/action-macro` | GET, POST |
| `/api/agent-models` | GET |
| `/api/antigravity-cli/install` | GET, POST |
| `/api/antigravity-cli/login` | GET, POST |
| `/api/antigravity-cli/status` | GET |
| `/api/approvals/request` | POST |
| `/api/ios-simulator/build-approval` | POST |
| `/api/android-emulator/build-approval` | POST |
| `/api/questions/request` | POST |
| `/api/appstore/install` | GET, POST |
| `/api/appstore/mcp` | POST |
| `/api/mini-apps/agent` | POST |
| `/api/conversation-mcp` | POST |
| `/api/appstore/subscription` | GET, POST |
| `/api/appstore/callbot-config` | GET, PUT, POST |
| `/api/appstore/callbot-config/readiness` | GET |
| `/api/appstore/crucix-config` | GET, PUT, POST |
| `/api/appstore/crucix-skill` | GET, POST, PUT, DELETE |
| `/api/appstore/dopamine-config` | GET, PUT, POST |
| `/api/appstore/mock-listings` | GET |
| `/api/appstore/postiz-config` | GET, PUT, POST |
| `/api/appstore/postiz-env` | GET, PUT, POST |
| `/api/bot` | GET, POST |
| `/api/bot/logs` | GET |
| `/api/bot/qr` | GET |
| `/api/telegram-bot` | GET, POST |
| `/api/telegram-bot/credentials` | GET, PUT, DELETE |
| `/api/telegram-bot/logs` | GET |
| `/api/telegram-bot/password` | POST |
| `/api/telegram-bot/qr` | GET |
| `/api/accountant` | GET, PATCH, PUT, DELETE |
| `/api/accountant/groups` | POST |
| `/api/accountant/agent` | GET, POST |
| `/api/accountant/google-drive` | GET, POST |
| `/api/accountant/google-sheets` | GET, PUT, POST, DELETE |
| `/api/accountant/skill` | GET, PUT |
| `/api/claude-cli/login` | GET, POST |
| `/api/claude-cli/status` | GET |
| `/api/cli-updates` | GET, POST |
| `/api/cli-anything/catalog` | GET |
| `/api/cli-anything/tools` | GET |
| `/api/cli-anything/operations` | GET, POST |
| `/api/claude-desktop/open` | POST |
| `/api/claude-desktop/status` | GET |
| `/api/claude/conversation/[id]` | GET, POST |
| `/api/claude/conversations` | GET, POST |
| `/api/claude/file/[uuid]` | GET |
| `/api/claude/upload` | POST |
| `/api/codex-cli/login` | GET, POST |
| `/api/codex-cli/status` | GET |
| `/api/codex/automation` | POST |
| `/api/codex/conversation/[id]` | GET, POST |
| `/api/codex/conversation/[id]/lock` | POST, DELETE |
| `/api/codex/conversations` | GET, POST |
| `/api/codex/file/[id]` | GET |
| `/api/codex/locked-chats/list` | POST |
| `/api/codex/locked-chats/status` | GET |
| `/api/codex/locked-chats/verify` | POST |
| `/api/codex/transcribe` | GET, POST |
| `/api/codex/upload` | POST |
| `/api/computer-control` | POST |
| `/api/conversation-projects/import` | POST |
| `/api/cortex-skills` | GET |
| `/api/cortex-skills/[name]` | GET |
| `/api/crucix/bridge` | GET, POST |
| `/api/crucix/subscriptions` | GET, POST, PATCH, DELETE |
| `/api/cowork/session/[accountId]/[projectId]/[sessionId]` | GET |
| `/api/cowork/sessions` | GET |
| `/api/error-fix` | POST |
| `/api/error-fix/interrupt` | POST |
| `/api/gemini/conversation/[id]` | GET, POST |
| `/api/gemini/conversations` | GET |
| `/api/git/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE |
| `/api/goal` | GET |
| `/api/grok-cli/install` | GET, POST |
| `/api/grok-cli/login` | GET, POST |
| `/api/grok-cli/status` | GET |
| `/api/grok/conversation/[id]` | GET, POST |
| `/api/grok/conversations` | GET |
| `/api/grok/control` | POST |
| `/api/internal-browser` | GET, POST |
| `/api/kimi-cli/install` | GET, POST |
| `/api/error-fix/incident` | GET |
| `/api/kimi-cli/login` | GET, POST |
| `/api/kimi-cli/status` | GET |
| `/api/knowledge-graph` | GET |
| `/api/knowledge-graph/bootstrap` | POST |
| `/api/knowledge-graph/build` | POST |
| `/api/knowledge-graph/conversation-search` | GET |
| `/api/knowledge-graph/graph` | GET |
| `/api/knowledge-graph/search` | GET |
| `/api/knowledge-graph/sync-conversation` | POST |
| `/api/local-file` | GET |
| `/api/local-llm/config` | GET, POST |
| `/api/local-llm/discover` | GET |
| `/api/local-llm/install` | POST |
| `/api/local-llm/install-model` | POST |
| `/api/local-llm/models` | GET |
| `/api/local-llm/probe-tools` | POST |
| `/api/local-llm/agent` | POST |
| `/api/local-llm/start` | POST |
| `/api/local-llm/status` | GET |
| `/api/meta-model-api/config` | GET, POST, DELETE |
| `/api/models` | GET, DELETE |
| `/api/models/ollama` | GET |
| `/api/meta-model-api/models` | GET |
| `/api/meta-model-api/status` | GET |
| `/api/meta-model-api/test` | POST |
| `/api/local/transcribe` | POST |
| `/api/voice/assets/[asset]` | GET |
| `/api/voice/capability` | GET |
| `/api/voice/realtime/response-diagnostic` | POST |
| `/api/voice/realtime/playback-ready` | POST |
| `/api/voice/realtime/recover` | POST |
| `/api/voice/tts-config` | GET, PUT |
| `/api/voice/tts` | POST |
| `/api/voice/read-aloud` | POST |
| `/api/voice/vocab` | GET |
| `/api/mcp` | GET, POST, DELETE |
| `/api/mcp/agent` | POST |
| `/api/mcp/antigravity/catalog` | GET |
| `/api/mcp/connect` | POST |
| `/api/mcp/desktop` | GET |
| `/api/mcp/directory` | GET |
| `/api/mcp/plugin` | GET, POST |
| `/api/openbot/ag-ui` | POST |
| `/api/user-mcps` | GET, POST, DELETE |
| `/api/project-files` | GET |
| `/api/projects` | GET |
| `/api/projects/[slug]` | GET, DELETE |
| `/api/projects/[slug]/name` | PUT |
| `/api/project-pins` | PUT |
| `/api/project-tags` | GET, POST, PATCH, DELETE |
| `/api/project-tags/assignments` | POST, PUT |
| `/api/session-catalog` | GET |
| `/api/session-catalog/resolve` | POST |
| `/api/session-forks` | POST |
| `/api/session-forks/[forkId]` | GET |
| `/api/session-forks/[forkId]/history` | GET |
| `/api/session-forks/[forkId]/first-send-capability` | POST |
| `/api/session/handoff` | POST |
| `/api/session/usage-self` | GET |
| `/api/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE |
| `/api/session/[slug]/[sessionId]/name` | PUT |
| `/api/session/[slug]/[sessionId]/background-tasks` | GET |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/output` | GET |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/stop` | POST |
| `/api/session/[slug]/[sessionId]/subagents` | GET |
| `/api/session/[slug]/[sessionId]/subagents/[agentId]/page` | GET |
| `/api/response-styles/settings` | GET, PUT |
| `/api/session/[slug]/[sessionId]/response-style` | GET, PUT |
| `/api/session/[slug]/[sessionId]/context` | GET, POST |
| `/api/session/[slug]/[sessionId]/approval` | POST |
| `/api/session/[slug]/[sessionId]/interrupt` | POST |
| `/api/session/[slug]/[sessionId]/steer` | POST |
| `/api/session/live-turn` | GET |
| `/api/session/new` | POST |
| `/api/session/new/approval` | POST |
| `/api/session/new/interrupt` | POST |
| `/api/session/new/steer` | POST |
| `/api/session/running` | GET |
| `/api/session/recent` | GET |
| `/api/prompt-suggestion` | POST, DELETE |
| `/api/settings` | GET, PATCH |
| `/api/messengers/contact-space` | GET, PATCH, POST, PUT |
| `/api/skills` | GET |
| `/api/status` | GET |
| `/api/observability/health` | GET |
| `/api/reflex-workspace` | GET, POST |
| `/api/subscriber` | GET, POST |
| `/api/track` | POST |
| `/api/update` | GET, POST |
| `/api/uploads` | POST |
| `/api/usage/quota` | GET |
| `/api/usage/quota/live` | GET |
| `/api/usage/sessions` | GET |
| `/api/usage/summary` | GET |

