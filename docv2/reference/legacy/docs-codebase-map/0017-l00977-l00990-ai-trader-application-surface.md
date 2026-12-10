## AI Trader application surface

| File/group | Role |
|---|---|
| `app/ai-trader/page.tsx`, `components/ai-trader/` | Retained rollback-safe React dashboard for readiness, strict model selection, disclosure, Hyperliquid connection, coins/risk, optional raw OHLCV inclusion/source selection, HOLD/decision preview, and explicit execution; App Store Open currently uses the legacy options UI instead. |
| `app/ai-trader-monitor/`, `components/ai-trader/AiTraderMonitorPage.tsx`, `app/api/ai-trader/monitor/` | Independent read-only AI Trader Hyperliquid monitor. Electron first creates a native-browser-only session, then the Dopamine-style account dashboard polls a re-whitelisted, masked snapshot for account totals, equity, positions, orders, fills, and net-of-fee coin results; the snapshot is file-private inside the shared project state root without hardening that root itself. It has no Dopamine dependency or trading mutation route. |
| `app/api/ai-trader/config/route.ts` | Normalized non-secret preferences; strict model revalidation and native uninstall reset. |
| `app/api/ai-trader/providers/`, `providers/[provider]/models/`, `providers/[provider]/test/` | Private readiness, strict live catalogs, and explicit one-shot capability test reused by legacy and retained-dashboard first-run verification. |
| `app/api/ai-trader/analyze/route.ts` | Private exact-schema inference endpoint with duplicate-request and override guards. |
| `app/api/ai-trader/legacy-infer/route.ts` | Private bounded reviewed-UI CLI adapter for trade decisions, quality checks, token selection, chart ranking, and history analysis. |

Focused `scripts/verify-*` files are mapped individually in “Verification
scripts” below.

