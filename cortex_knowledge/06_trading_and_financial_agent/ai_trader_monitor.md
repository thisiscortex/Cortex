# AI Trader Read-Only Hyperliquid Monitor Architecture

> **Wikilinks**: [[INDEX]] | [[ai_trader]] | [[internal_browser]]  
> **Tags**: `#trading/monitor` `#trading/account` `#hyperliquid` `#read-only`

## 1. Overview & Purpose
The **AI Trader Monitor** provides a **Read-Only** Hyperliquid account monitoring dashboard rendered inside the Internal Browser or a dedicated tab.

This module allows users to observe account totals (Equity, Collateral), active Open Positions, pending Open Orders, recent Closed Fills, and a 24-hour equity tracking chart **without storing exchange private keys or exposing trading execution routes**.

---

## 2. Monitor Data Handoff & Security Architecture

```mermaid
flowchart TD
    subgraph NativeRuntimeEnv["Electron AI Trader Native Runtime"]
        NativeRuntime["electron/ai-trader-native-runtime.js"]
        EquityRingLog["24h Equity Ring Buffer (1 sample / min, Max 1440)"]
    end

    subgraph SnapshotHandoff["Snapshot Handoff File (Mode 0600)"]
        SnapshotFile["CORTEX_PROJECT_DIR/ai-trader-monitor-snapshot.json"]
    end

    subgraph RouteBoundary["Next.js Route Boundary"]
        MonitorRoute["app/api/ai-trader/monitor/route.ts"]
        ReWhitelist["Re-whitelist Allowed Fields & Mask Wallet Address"]
    end

    subgraph BrowserPage["Read-Only Browser Monitor Page"]
        MonitorPage["app/ai-trader-monitor/ (AiTraderMonitorPage.tsx)"]
        BadgeStatus["Top-Right Socket Health & Auto-reconnect Badge"]
    end

    NativeRuntime --> EquityRingLog
    NativeRuntime -->|Write Snapshot| SnapshotFile
    SnapshotFile --> MonitorRoute
    MonitorRoute --> ReWhitelist
    ReWhitelist --> MonitorPage
    MonitorPage --> BadgeStatus
```

---

## 3. Key Security & Functional Features

1. **Masked Wallet Address & Credential Suppression**:
   - Account wallet addresses are masked on the UI (e.g. `0x1234...5678`).
   - Snapshot files store no API keys or secrets. [`app/api/ai-trader/monitor/route.ts`](file://<repo-root>/app/api/ai-trader/monitor/route.ts) re-whitelists returned data before responding to client requests.

2. **24-Hour Equity Ring Log**:
   - The native runtime maintains an in-memory 24-hour equity ring buffer (up to 1,440 samples, 1 sample per minute), rendering smooth account equity charts without polling historical data from exchanges.

3. **Socket Health Badge & Auto-Reconnect**:
   - The top-right header renders a WebSocket connection badge (Green: Live, Yellow: Stale, Red: Disconnected) with a manual **Reconnect** button.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Monitor Component | [`components/ai-trader/AiTraderMonitorPage.tsx`](file://<repo-root>/components/ai-trader/AiTraderMonitorPage.tsx) | `AiTraderMonitorPage`, dashboard UI component displaying balances, positions, equity. |
| Monitor App Page | [`app/ai-trader-monitor/page.tsx`](file://<repo-root>/app/ai-trader-monitor/page.tsx) | Next.js page route for the read-only monitor. |
| Monitor API Route | [`app/api/ai-trader/monitor/route.ts`](file://<repo-root>/app/api/ai-trader/monitor/route.ts) | HTTP endpoint reading, validating, and re-whitelisting snapshot data. |
| Native Runtime | [`electron/ai-trader-native-runtime.js`](file://<repo-root>/electron/ai-trader-native-runtime.js) | Writes snapshot files and maintains 24h equity ring buffer. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Test AI Trader bundle verifier including Monitor Snapshot
bun run verify:ai-trader-bundle
```
