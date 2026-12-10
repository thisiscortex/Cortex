# AI Trader Core Architecture & Execution Engine

> **Wikilinks**: [[INDEX]] | [[ai_trader_monitor]] | [[local_engines]] | [[mcp_and_skills_system]]  
> **Tags**: `#trading/ai-trader` `#trading/hyperliquid` `#trading/tradingview` `#utility-process`

## 1. Overview & Purpose
**AI Trader** is an automated financial trading agent module integrated within Cortex. This module enables technical chart analysis (capturing TradingView charts or injecting raw OHLCV candlestick data), connecting to the Hyperliquid decentralized exchange, and issuing trading decisions (LONG / SHORT / HOLD) based on strict risk management rules.

AI Trader operates inside an isolated **Electron Utility Process** ([`electron/ai-trader-engine.js`](file://<repo-root>/electron/ai-trader-engine.js)), executing a reviewed background UI & trading bundle, integrating dedicated MCP tools ([`scripts/ai-trader-mcp/server.mjs`](file://<repo-root>/scripts/ai-trader-mcp/server.mjs)), and enforcing a two-step confirmation boundary before executing live orders.

---

## 2. Multi-Process Utility Engine Architecture

```mermaid
flowchart TD
    subgraph UISurfaces["AI Trader UI Surfaces"]
        OptionsPage["Reviewed Separate UI Page (ai-trader-native-ui)"]
        DashboardUI["Retained Dashboard Component (app/ai-trader/page.tsx)"]
        AITraderMCP["AI Trader MCP Server (scripts/ai-trader-mcp/)"]
    end

    subgraph Controller["Electron Main Controller"]
        AITraderMain["electron/ai-trader-main.js"]
        PlanRegistry["electron/ai-trader-plan-registry.js (Memory Hashed Tokens)"]
        TVClient["electron/tradingview-mcp-client.js"]
    end

    subgraph UtilityEngine["Utility Engine Process (Isolated Worker)"]
        UtilityProcess["electron/ai-trader-engine-process.js"]
        NativeRuntime["electron/ai-trader-native-runtime.js (Hyperliquid Client)"]
    end

    subgraph ExternalPlatforms["External Platforms"]
        HyperliquidAPI["Hyperliquid Info & Exchange APIs / WebSockets"]
        TradingViewApp["Dopamine TradingView Desktop App / MCP"]
    end

    OptionsPage -->|Sender-Bound IPC| AITraderMain
    AITraderMCP -->|Authenticated Loopback REST| AITraderMain
    AITraderMain <-->|Parent/Child IPC| UtilityProcess
    UtilityProcess --> NativeRuntime
    NativeRuntime <--> HyperliquidAPI
    AITraderMain <--> TVClient
    TVClient <--> TradingViewApp
```

---

## 3. Key Technical Details & Execution Plan

### A. Utility Engine Isolation
- The background trading loop runs inside Electron's `utilityProcess` rather than a browser extension process, ensuring 24/7 background trade execution independent of UI window states.
- Manages native configuration storage at `Electron userData/ai-trader-native-storage.json` (mode `0600`).

### B. TradingView MCP & Raw OHLCV Integration
- Integrates with Dopamine TradingView Desktop MCP to automatically open chart symbols, capture chart screenshots, or extract raw OHLCV candlestick arrays directly from Hyperliquid/TradingView APIs.
- Chart analysis screenshots are saved in `ai-trader-screenshots/` (mode `0700`) and automatically deleted post-inference.

### C. Confirmed Execution & Plan Registry
- Live order placement is protected via the **Plan Registry** ([`electron/ai-trader-plan-registry.js`](file://<repo-root>/electron/ai-trader-plan-registry.js)).
- When AI Trader formulates a Trade Plan, a hashed token is stored in Electron Main memory. Users must explicitly confirm execution on the UI or via Approval Cards before orders submit to Hyperliquid.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| AI Trader Main | [`electron/ai-trader-main.js`](file://<repo-root>/electron/ai-trader-main.js) | `startAiTraderMain()`, manages windows, utility processes, IPC, TradingView MCP. |
| Utility Process Main | [`electron/ai-trader-engine.js`](file://<repo-root>/electron/ai-trader-engine.js) | `spawnAiTraderEngineProcess()`, parent process managing utility worker. |
| Utility Child Worker | [`electron/ai-trader-engine-process.js`](file://<repo-root>/electron/ai-trader-engine-process.js) | Child process executing background trading code. |
| Native Hyperliquid Runtime | [`electron/ai-trader-native-runtime.js`](file://<repo-root>/electron/ai-trader-native-runtime.js) | `HyperliquidNativeRuntime`, native client managing WebSocket/REST API connections. |
| TradingView Client | [`electron/tradingview-mcp-client.js`](file://<repo-root>/electron/tradingview-mcp-client.js) | `TradingViewMcpClient`, client interfacing with TradingView Desktop MCP. |
| Plan Registry | [`electron/ai-trader-plan-registry.js`](file://<repo-root>/electron/ai-trader-plan-registry.js) | `registerTradePlan()`, `verifyTradePlanToken()`, manages hashed plan tokens. |
| AI Trader MCP Server | [`scripts/ai-trader-mcp/server.mjs`](file://<repo-root>/scripts/ai-trader-mcp/server.mjs) | Entry point for AI Trader MCP tools. |
| Inference Domain | [`lib/ai-trader-inference/`](file://<repo-root>/lib/ai-trader-inference/) | `evaluateModelReadiness()`, validates inference schemas. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Run comprehensive AI Trader bundle & policy verifier
bun run verify:ai-trader-bundle

# 3. Test 1-shot AI Trader inference pipeline
bun run verify:ai-trader-inference
```
