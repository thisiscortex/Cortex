### Private AI Trader routes

These private control routes are `no-store`, require the per-launch
`X-Cortex-AI-Trader-UI-Token`, require a raw loopback `Host`, and accept
Next.js's generated `x-forwarded-host` only when it exactly matches that raw
loopback authority. They are not a renderer API. Electron main calls them
through a fixed path allowlist.

| Route | Methods | Responsibility |
|---|---|---|
| `/api/ai-trader/package` | POST | Fixed-id payload install/update/repair/uninstall after native confirmation/shutdown; UI-token/loopback-only, exact `{action}` body, no arbitrary app id or path. Public generic installers reject `ai-trader`. |
| `/api/ai-trader/config` | GET, PATCH | Read/write normalized non-secret inference source/provider/model/reasoning/timeout/chart/OHLCV/source/mode/disclosure preferences; `reset: true` is reserved for native uninstall. |
| `/api/ai-trader/providers` | GET | Return cached/deduplicated provider readiness, including `needs_capability_fixture` for authenticated live-catalog CLI versions that need the strict launch fixture; `force=1` refreshes without model inference. |
| `/api/ai-trader/providers/[provider]/models` | GET | Return only a strict provider-reported catalog; no static/bundled fallback is accepted. |
| `/api/ai-trader/providers/[provider]/test` | POST | Run one explicit nonce/schema/no-tool capability test with a 30-second per-provider cooldown. |
| `/api/ai-trader/analyze` | POST | Accept only the exact sanitized snapshot/attachment schema, including optional raw OHLCV chart contexts from Hyperliquid or TradingView MCP, reject provider/model/prompt overrides, and return one decision batch or HOLD. |
| `/api/ai-trader/legacy-infer` | POST | Accept one exact, bounded reviewed-UI CLI request: `trade_decision`, `quality_check`, `pick_tokens`, `rank_charts`, or `analyze_history`. Output is schema-validated; the reviewed engine applies all downstream trading/risk rules. |

