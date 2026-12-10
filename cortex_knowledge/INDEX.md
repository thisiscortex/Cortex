# Cortex Knowledge Base - Feature-Based Documentation Map

Welcome to the **Cortex Knowledge Base** (`cortex_knowledge/`). This documentation suite is engineered and standardized specifically for **LLMs (Large Language Models)** and **Developers**. Its primary objective is to allow any AI agent or engineer receiving a task on Cortex to immediately read, deeply comprehend, and act upon the system architecture, state, APIs, and codebase without needing to search across the repository.

This knowledge base uses dual reference standards:
1. **Standard Markdown File Links**: `[Filename](file:///absolute/path)` to allow direct file navigation in Antigravity, Cursor, and VS Code.
2. **Wikilinks**: `[[page_name]]` to enable Obsidian and Knowledge Graph visual graph linking across entities.

---

## 🗺️ Feature Map Index

| # | Feature Group | Document File | Key Contents | Tags |
|---|---|---|---|---|
| 01 | **Core Architecture** | [[architecture_and_runtime]] | 4-layer system architecture (Electron Main, Next.js 15, React 19 Renderer, Sidecars), process boundaries, IPC & loopback bridges, standalone packaging. | `#core/arch` `#core/runtime` |
| | | [[data_and_state_management]] | State root management (`CORTEX_PROJECT_DIR`), provider stores, Electron `userData`, secret redaction, local persistence. | `#core/state` `#core/persistence` |
| | | [[theming_and_ui]] | Design system, HSL CSS variables, Dark/Light modes, typography, dynamic layout math, terminal window scaling. | `#core/ui` `#core/theming` |
| 02 | **Agent Providers & Engines** | [[local_engines]] | 6 local providers (`claude`, `codex`, `local`, `antigravity`, `grok`, `kimi`), engines, runners, transcript streams, CLI lifecycle. | `#agent/local` `#agent/engine` |
| | | [[web_and_remote_sources]] | Remote web conversation sources (Claude.ai, ChatGPT/Codex web, Gemini, Grok.com, Cowork), bridge auth, private endpoints, side-chat popups. | `#agent/web` `#agent/sources` |
| | | [[steering_goals_and_permissions]] | Mid-turn Steering API, `/goal` continuation loop & evaluator, Stop execution, Approval modes (`Default`, `Plan`, `Full`). | `#agent/steering` `#agent/permissions` |
| 03 | **Voice & Audio Pipeline** | [[local_live_voice]] | 100% Local Live Voice pipeline (STT MLX/OpenAI Whisper daemon, Pocket Jarvis 3 TTS, MicVAD, SoundTouch, Web Audio cinematic filter). | `#voice/local` `#voice/stt-tts` |
| | | [[codex_realtime_voice]] | Codex app-server realtime speech-to-speech (WebRTC media transport, speech relay thread `cortex_relay.execute_task`, native turn gate). | `#voice/codex-realtime` `#voice/webrtc` |
| 04 | **Browser, Extensions & Wallet** | [[internal_browser]] | Embedded multi-tab browser (`WebContentsView`), native view occlusion (`NativeViewOcclusion.tsx`), DOM recording & replay HUD, credential automations. | `#browser/native` `#browser/occlusion` |
| | | [[chrome_extensions]] | Chrome Extension MV3 support, background service worker shim, extension badge preload, developer APIs. | `#browser/extension` `#browser/mv3` |
| | | [[agent_wallet]] | MetaMask integration, wallet RPC interceptor, policy engine for automatic transaction approval/rejection. | `#browser/wallet` `#crypto/metamask` |
| 05 | **Computer Control & Automation** | [[computer_control]] | Desktop control (Mouse, Keyboard, Screenshot, OCR), PyAutoGUI daemon, OS permissions (macOS/Windows). | `#automation/computer` `#automation/desktop` |
| | | [[action_macros_and_hud]] | Macro recorder, action playback engine, always-on-top translucent HUD overlay (`electron/macro-hud.html`). | `#automation/macro` `#automation/hud` |
| | | [[scheduled_automations]] | Desktop task scheduler UI (`ScheduledTasksManager.tsx`), native task store (`native-automations.json`), cron & timer, ChatGPT automations. | `#automation/schedule` `#automation/cron` |
| 06 | **Trading & Financial Agent** | [[ai_trader]] | AI Trader core module, options UI, utility process engine, TradingView & Hyperliquid MCP integration, raw OHLCV chart context, order execution. | `#trading/ai-trader` `#trading/hyperliquid` |
| | | [[ai_trader_monitor]] | Read-only Hyperliquid account monitor, socket health check badge, 24h equity ring log, account balance/position snapshot handoff. | `#trading/monitor` `#trading/account` |
| 07 | **Knowledge Graph & Git** | [[knowledge_graph_and_obsidian]] | Obsidian-backed Knowledge Graph (`lib/knowledge-graph/`), entity extraction, 2D canvas graph view, global search. | `#knowledge/graph` `#knowledge/obsidian` |
| | | [[git_version_control]] | Per-turn Git baselines, diff review (`lib/git-review.ts`), branch switching, turn undo. | `#git/review` `#git/undo` |
| 08 | **Council & Sidecars** | [[council_mode]] | Multi-LLM Council mode (`CouncilView.tsx`, `lib/council/`), 3-stage blind ranking & chairman synthesis, sessionless local-only execution. | `#council/multi-llm` `#council/ranking` |
| | | [[whatsapp_and_remote_resume]] | WhatsApp auto-reply bot, WhatsApp Accountant dashboard & settings (`AccountantApp.tsx`), Remote session resume subscriber. | `#sidecar/whatsapp` `#sidecar/resume` |
| 09 | **Developer Tools & Ecosystem** | [[mcp_and_skills_system]] | Model Context Protocol (MCP) server manager (`lib/mcp.ts`), Custom Command Skills, Plugin registry. | `#tools/mcp` `#tools/skills` |
| | | [[cortex_builder]] | Cortex Builder App Store, Builder companion bridge, Builder Assistant popup (`app/builder-assistant/`), app packaging & release. | `#tools/builder` `#appstore/builder` |
| | | [[token_burn_and_usage]] | Token burn tracking (`lib/usage/`), pricing engine, quota dashboard, session drill-down analytics. | `#tools/usage` `#tools/metrics` |

---

## ⚡ "LLM-Ready First" Philosophy

Every document in `cortex_knowledge/` adheres to a strict 7-part standardized format:

1. **Overview & Purpose**: Core feature goals, user experience, and technical approach.
2. **Architecture & Execution Flow**: Detailed Mermaid diagrams illustrating data flow from UI Renderer -> Route / IPC -> Domain Engine / Subprocess -> Store / State readback.
3. **Primary Implementation Files**: Complete list of relevant source files with clickable absolute file links (`file:///...`) and file responsibilities.
4. **Data Structures, State & Paths**: Data schemas, disk storage paths (`~/.cortex-ai-sessions`, `userData`), environment variables, secret redaction rules.
5. **Protocols & Interfaces**: Detailed HTTP REST routes, WebSocket events, IPC channels, CLI flags, MCP tool schemas.
6. **Edge Cases & Failure Recovery**: Exception handling, fallback mechanisms, timeouts, process isolation.
7. **Verification & Testing Commands**: Concrete verification commands (`bun run verify:...`, `bunx tsc`, `node --check`) for AI agents to self-validate code modifications.

---

## 🔗 Quick Direct Codebase Links

- Main Workbench UI: [`components/SessionsApp.tsx`](file://<repo-root>/components/SessionsApp.tsx)
- Chat Transcript & Composer: [`components/ChatView.tsx`](file://<repo-root>/components/ChatView.tsx)
- Electron Main Process: [`electron/main.js`](file://<repo-root>/electron/main.js)
- Preload Bridge: [`electron/preload.js`](file://<repo-root>/electron/preload.js)
- Provider Adapters: [`lib/engines/`](file://<repo-root>/lib/engines)
- Realtime Voice Pipeline: [`lib/voice/`](file://<repo-root>/lib/voice)
- AI Trader Engine: [`electron/ai-trader-main.js`](file://<repo-root>/electron/ai-trader-main.js)
- Task Scheduler: [`components/ScheduledTasksManager.tsx`](file://<repo-root>/components/ScheduledTasksManager.tsx)
