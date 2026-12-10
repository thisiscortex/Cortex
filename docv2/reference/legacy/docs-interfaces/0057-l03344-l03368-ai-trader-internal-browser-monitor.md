### AI Trader internal-browser monitor

The independent AI Trader monitor is not a private-control route and does not
accept the UI token. On an explicit App Store **Open monitor** click, Electron
uses `ELECTRON_AI_TRADER_MONITOR_TOKEN` only inside main-process code to set a
scoped HttpOnly cookie in the native internal-browser partition, then navigates
to a clean `/ai-trader-monitor` URL. The renderer receives only that clean URL;
the launch secret is never part of a page URL, history entry, or preload result.

| Route | Methods | Responsibility |
|---|---|---|
| `/api/ai-trader/monitor/snapshot` | GET | Requires that monitor cookie, reads at most 512 KB from the Electron-owned snapshot handoff, and re-whitelists the bounded read-only account shape (masked identity, live/stale state, balances, positions, orders, recent closed fills, net-of-fee coin statistics, and in-process equity samples) before returning it `no-store`. |

The analyze orchestrator reads the authoritative saved selection, verifies the
model again against the live catalog, runs the strict launch fixture first when
readiness is `needs_capability_fixture`, and then starts exactly one isolated
Claude, Codex, or Grok CLI process for the decision. It does not create/resume a
Cortex session, load MCP tools, retry malformed output, or invoke
quality/title/summary calls.

The AI Trader inference config now exposes `includeOhlcv` and `ohlcvSource`.
When `includeOhlcv` is enabled, the snapshot may carry optional OHLCV contexts
even if chart images are disabled; `ohlcvSource` selects whether those bars
come from Hyperliquid or TradingView MCP.

