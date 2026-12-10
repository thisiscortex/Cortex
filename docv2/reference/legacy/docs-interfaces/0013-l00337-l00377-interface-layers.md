## Interface layers

The process-level product interface is `APP_PRODUCT_ID` plus the normalized
`APP_PRODUCT_*` environment emitted by `electron/product-profile.js`. CI or the
development launcher selects it once; packaged runtime instead reads the baked
`resources/product-profile.json`. `CORTEX_*` names remain compatibility
protocols and do not select product identity. The one launcher-only exception is
`CORTEX_ELECTRON_DEV_INSTANCE=1`: it does not select a product or state root;
non-packaged Electron consumes it before singleton acquisition to derive a
`<marketingName> Development` process name, separate `userData`/`sessionData`,
and a development AppUserModelID. Packaged Electron ignores it. Provider homes,
`HOME`, and the checkout-backed `CORTEX_PROJECT_DIR` stay unchanged, while the
launcher sets `CORTEX_DATA_DIR` to the development-only
`~/.cortex-ai-sessions-development`. See `PRODUCT_VARIANTS.md`.

| Boundary | Transport | Primary implementation |
|---|---|---|
| React renderer -> Next server | `fetch`, JSON, multipart, NDJSON streams | `components/`, `app/api/` |
| Next server -> provider | CLI subprocess, ACP, app-server protocol, HTTP, local OpenAI-compatible HTTP | `lib/engines/`, provider runners, Python helpers |
| OpenBot app container -> Cortex coworker | Managed-token JSON POST -> bounded AG-UI SSE; OpenBot owns thread/tool execution and Cortex owns provider credentials/process | `app/api/openbot/ag-ui/route.ts`, `lib/openbot-ag-ui/` |
| React renderer -> Electron | context-isolated preload API and IPC | `electron/preload.js`, `electron/main.js` |
| React iOS Simulator dock -> Electron/CoreSimulator | sender-bound fixed IPC; bounded JPEG events; fixed `xcrun simctl` and optional AXe argv/stdin | `components/ios-simulator/`, `electron/preload.js`, `electron/ios-simulator-main.js` |
| React Mobile Emulator dock -> Electron/Android SDK | sender-bound fixed IPC; acknowledged newest-only PNG events; token-authenticated EmulatorController stream for Cortex-owned AVDs; fixed installed-SDK emulator/adb fallback and input | `components/{mobile,android}-emulator/`, `electron/preload.js`, `electron/android-emulator-{main,grpc,build}.js` |
| Transcript/composer HTML action -> preview window | top-level `openHtmlPreview(path)` and `detectArchmap(cwd)` preload IPC, stable regular-file capture at any absolute location, then an isolated preload-free `<product-id>-html-preview://` memory snapshot | `components/format.tsx`, `components/ChatView.tsx`, `electron/preload.js`, `electron/html-preview-{main,snapshot}.js` |
| Cortex Builder renderer -> Builder Electron main | context-isolated Builder preload and validated IPC | standalone `thisiscortex/cortex-builder-app` repository |
| Cortex workspace -> Accountant window | context-isolated `accountant.open/status` preload IPC, then a sandboxed local Next page | `electron/preload.js`, `electron/accountant-main.js`, `app/accountant/` |
| Cortex workspace -> CapForge app | generic manifest launch route starts the signed app-owned `native` service only on explicit Open; install/idle status binds no socket | `app/api/appstore/apps/[id]/launch`, `lib/appstore/runtime-manager.ts`, external `thisiscortex/cortex-app-capforge` |
| Dedicated CapForge renderer -> app-owned Electron/daemon | product-only context-isolated preload, exact top-frame sender binding, fixed schemas, native path selection, and owner-scoped Unix socket | external `thisiscortex/cortex-app-capforge` |
| App Store AI Trader monitor action -> Electron/internal browser | context-isolated preload IPC, then a one-use loopback session bootstrap | `electron/preload.js`, `electron/ai-trader-main.js`, `electron/internal-browser-main.js` |
| Separate AI Trader page -> Electron | local `file://` page, product-only context-isolated preload, native compatibility bootstrap, and sender-bound IPC | `electron/ai-trader-native-bootstrap.js`, `electron/ai-trader-page-bridge.js`, `electron/ai-trader-preload.js`, `electron/ai-trader-main.js` |
| Electron AI Trader -> Next/provider inference | launch-token-authenticated loopback JSON, then one provider CLI process | `electron/ai-trader-api-client.js`, `app/api/ai-trader/`, `lib/ai-trader-inference/` |
| Next server -> Electron browser service | loopback HTTP JSON; `/api/internal-browser` returns `503` when this desktop bridge is absent | `app/api/internal-browser/route.ts`, `lib/web-conversation-bridge.ts`, `electron/internal-browser-main.js` |
| Next server -> computer-control service | loopback HTTP JSON | `lib/computer-control.ts`, `electron/computer-control-main.js` |
| Cortex -> MCP tools | MCP stdio processes | `lib/mcp.ts`, `scripts/*-mcp/` |
| Installed AI Trader MCP -> Electron product runtime | Authenticated loopback HTTP JSON, then Electron-native status/config/prompt/provider/control and prepare/execute/readback handlers; confirmed submission delegates to the reviewed utility engine | `lib/ai-trader-mcp.ts`, `scripts/ai-trader-mcp/`, `electron/internal-browser-main.js`, `electron/ai-trader-main.js` |
| Comp CRM Eve -> Cortex inference | Loopback bearer-authenticated OpenAI-compatible JSON/SSE; text and validated tool calls only | `app/api/appstore/crm/llm/v1/chat/completions/`, `lib/comp-crm/llm.ts`, `lib/headless-structured-inference.ts` |
| Provider CRM MCP -> Cortex -> CRM | Turn-bound stdio MCP, loopback capability route, then authenticated internal Nest RPC | `lib/comp-crm/mcp.ts`, `scripts/crm-mcp/server.mjs`, `app/api/appstore/crm/mcp/`, Comp CRM overlay `apps/api/src/cortex/` |
| Electron -> terminal child process | IPC + `node-pty` | `electron/terminal-main.js` |

The TypeScript types in `lib/types.ts`, `lib/engines/types.ts`, and the route implementations are authoritative. This document explains intent; keep it synchronized when a wire shape changes.

