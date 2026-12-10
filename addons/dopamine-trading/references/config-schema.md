# Config schema

## rules.json

Top-level object with key `rules`.

Each rule:

- `id` (number|string): unique and stable
- `position` (array): allowed values: `long`, `short`
- `doWhen.operator`: `gte|gt|lte|lt|eq`
- `doWhen.pnl`: number (percentage PnL)
- `action.type`: `SET_SL|CLOSE`
- `action.value`: number
  - for `SET_SL`: new SL PnL percent
  - for `CLOSE`: percentage of size to close

## service.json

- `dryRun` boolean
- `signalSource.type`: `websocket`/`ws` or `jsonl`/`file` (default `websocket`)
- WebSocket mode:
  - `signalSource.wsUrl`
  - `signalSource.protocol`
  - `signalSource.subscriptionQuery`
  - `signalSource.authEnv` optional
- JSONL/file mode for TradingView MCP scanner output:
  - `signalSource.jsonlPath`: path to newline-delimited signal JSON, resolved relative to `service.json` (default `./mcp-signals.jsonl`)
  - `signalSource.jsonlPollMs`: poll interval in milliseconds (default `2000`)
  - `signalSource.jsonlReadFromStart`: when `false`, existing rows are skipped on service start to avoid stale trades (default `false`)
- Optional direct TradingView ingress, supplementary to either source mode:
  - `signalSource.tradingViewWebhook.enabled`: default `false`
  - `signalSource.tradingViewWebhook.host`: must be loopback (default `127.0.0.1`)
  - `signalSource.tradingViewWebhook.port`: default `8790`
  - `signalSource.tradingViewWebhook.secretEnv`: environment variable containing a secret of at least 24 bytes (default `TRADINGVIEW_WEBHOOK_SECRET`)
- `signalSource.filters.direction`: `both|long|short`
- `signalSource.filters.allowedResolutions`: empty = all, else only listed timeframes (`1m`, `5m`, `1h`, ...)
- `signalSource.filters.allowedPairs`: empty = all, else whitelist pairs (`BTCUSD`, `HYPEUSD`, ...)
- `signalSource.filters.allowedIndicatorTypes`: empty = all, else whitelist strategy/indicator identifiers from `signal.indicatorType` (`atf_channel`, `fib_sniper`, ...)
- `hyperliquid.*` endpoints and env-var keys
- `risk.maxLeverage`: requested leverage (default 10)
- `risk.allocationPctOfAvailable`: percent of available balance to allocate per new position (default 10)
- `risk.minOrderUsd`: floor notional per order (default 10)
- `risk.dustNotionalUsd`: live notional below this is treated as dust and does not block new entries (default 2)
- `risk.dustCleanerEnabled`: automatically try to close dust positions (default true)
- `risk.dustCleanerCooldownMs`: minimum delay between dust close retries per position (default 300000)
- `risk.closeRetryCooldownMs`: cooldown between repeated SL/close retries on the same position (default 120000)
- `risk.feeModel.useNetPnlForRules`: evaluate rules/SL on net PnL after estimated costs
- `risk.feeModel.entryFeePct`: entry fee percent estimate
- `risk.feeModel.exitFeePct`: exit fee percent estimate
- `risk.feeModel.slippagePct`: additional execution buffer percent
- `risk.leverageMode`: `isolated` or `cross`
- At open, applied leverage is `min(risk.maxLeverage, pair.maxLeverage)`
- `risk.*` defaults used at open (`onePositionPerCoinGlobal` blocks long/short overlap)
- `execution.tif`: use `Alo` for maker-only orders
- `execution.makerOffsetBps`: distance from mid for resting maker orders
- `runtime.stateFile` persisted state
- `runtime.signalDedupTtlMs` signal dedup TTL
- `runtime.positionPollMs` monitor interval
- `runtime.pendingTtlMultiplier`: pending order TTL multiplier from signal timeframe (default 1.5)
- `runtime.pendingMinTtlMs`: minimum pending TTL (default 90000)
- `runtime.pendingMaxTtlMs`: maximum pending TTL (default 86400000)
- `runtime.flipCooldownMs`: cooldown after opposite-direction conflict handling (default 600000)
- `trendFilter.skipForSources`: optional list of trusted signal sources that should bypass the service-level trend filter because the upstream scanner already applied strategy gates (for example `["tradingview_mcp"]`)
- `telegram.*` optional notifications channel
- `notifications.level`: trace level `0|1|2|3`
  - `0`: full trace (signals, attempts, fills, rules, closes, snapshots)
  - `1`: trading events (attempt/success/error + rules + fills)
  - `2`: decisions only (open/close success-error + rules)
  - `3`: critical only (service start + open/close errors)

## TradingView MCP JSONL signal contract

Each line in `signalSource.jsonlPath` should be one JSON object:

```json
{"id":"tvmcp-BTCUSD-20260529T000000Z","coinPair":"BTCUSD","signalType":"buy","resolution":"15m","createdAt":"2026-05-29T00:00:00.000Z","source":"tradingview_mcp","extra":{"tier":2,"reason":"strategy gates passed","price":108500,"signalName":"ST+ADX BUY"}}
```

The service also accepts wrappers shaped like `{ "signal": { ... } }`, `{ "signalCreated": { ... } }`, or GraphQL-style `{ "payload": { "data": { "signalCreated": { ... } } } }`.

Required fields for trade signals:

- `id`: stable unique id; used for deduplication
- `coinPair`: pair such as `BTCUSD` or `HYPEUSD`
- `signalType`: maps to side; `buy`/`green*` = long, `sell`/`red*` = short
- `resolution`: signal timeframe, used by conflict and pending TTL logic

Optional but recommended:

- `createdAt`
- `source`
- `extra.tier`
- `extra.reason`
- `extra.price`
- `extra.signalName`

## Direct TradingView webhook contract

The authenticated `POST /webhook` endpoint accepts the normal
`coinPair/signalType/resolution` contract and the bundled Fib indicator's
`action/symbol/tf` contract. It normalizes numeric TradingView resolutions and
adds `source: "tradingview_webhook"`. Direct alerts do not bypass service filters.
See `references/tradingview-webhook.md` for the complete contract and deployment
boundary.
