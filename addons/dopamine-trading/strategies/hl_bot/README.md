# hl_bot

Hyperliquid strategy module bundled inside `dopamine-general-trading-skill`. It scans TradingView/MCP snapshots, ranks/filters setup candidates, can open Hyperliquid positions through the Dopamine/HL signing bridge when live gates are explicitly enabled, and manages open positions with TP/SL, step-lock, cooldown, reconciliation, and Telegram alerts.

## Integrated status

- **Live trading:** disabled by default. The bundled config uses `dry_run: true` and `live_trading_enabled: false`.
- **Supported entry point:** run this through the parent skill wrapper: `npm run hl-bot -- status|scan|loop`.
- **Workspace:** this is not a separate OpenClaw skill folder. Do not create or rely on `/data/.openclaw/workspace/hl_bot`.
- **Exchange:** Hyperliquid perps.
- **Scanner timeframe:** `1h` entries with `2h` HTF/correlation context.
- **Scan universe:** dynamic Hyperliquid top **20** by 24h volume, filtered by min day volume / open interest and blacklist.
- **Loop cadence:** `scripts/run_scan_loop.sh` sleeps 300s with open local positions, otherwise 900s.
- **Max open:** 8 total, directional cap 4 long / 4 short.
- **Default leverage:** 5x.
- **Funding cache:** refreshed from Hyperliquid and used as ranking tiebreaker plus adverse funding veto for weaker tiers.

## Main files

- `config/default_config.json` — live bot settings, risk, enabled strategies, scan limits.
- `config/symbol_list.json` — current dynamic top-volume Hyperliquid universe.
- `scripts/hl_bot_once.py` — one scan/manage cycle: fetch candidates, filter, rank, enter, manage.
- `scripts/fib_hl_scanner.py` — separate HL-candle Fib 88/94 scanner.
- `scripts/mcp_snapshot_capture.mjs` — TradingView MCP snapshot capture.
- `scripts/live_order.js` — live Hyperliquid order bridge.
- `scripts/run_scan_loop.sh` — recurring scan loop.
- `execute.py` — position open/close/check/reconcile CLI and state manager.
- `trade_logic.md` — detailed strategy and risk logic.
- `state/` — position state, cooldowns, funding cache, scanner health.
- `logs/` — bot logs and performance CSV.
- `reports/latest_report.md` — latest scan report.

## Enabled entry families

The allowed live entry kinds are controlled by `entry_signals.allowed_kinds`.

Currently included:

- `ST_FLIP`, `ST_FLIP_CONFIRMED`, `ST_ADX`
- `FIB_EMA200`
- `REENTRY_MID`
- `SHAPE`, `RANGE`
- `EMA20_BOUNCE_REGIME`
- `EMA50_BOUNCE_REGIME`
- `EMA200_BOUNCE_REGIME`
- `STRONG_COIN_MOMENTUM`
- `BREAKDOWN_SHORT`
- `PDL_RETEST_SHORT`
- `FIB_618`, `FIB_786`
- `PWL_BOUNCE_LONG`, `PWH_REJECTION_SHORT`
- `PDL_BOUNCE_LONG`, `PDH_REJECTION_SHORT`
- `DOUBLE_BOTTOM_LONG`, `DOUBLE_TOP_SHORT`
- `LIQUIDITY_SWEEP_LONG`, `LIQUIDITY_SWEEP_SHORT`

Separate scanner:

- `scripts/fib_hl_scanner.py` scans HL-candle Fib 88.2/94.1 retracements.
- 88.2 is check/message only.
- 94.1 can trade after wick-rejection, minimum candle age, SL-distance, and position/cooldown gates.
- Fib HL supports optional EMA200, volume >= 1.5 x SMA20, and UTC session filters.

## Current sizing highlights

- Risk tier notional defaults: T1 300, T2 240, T3 140, T4 110 USDC.
- Special fixed Tier-2 style setups currently use **300 USDC** where configured:
  - Strong Coin Momentum
  - Double Bottom / Double Top
  - Liquidity Sweep
  - PWL/PWH structural levels
  - Fib HL alt trades
- BTC Fib HL trade size: **350 USDC**.
- Fib HL alt trade size: **300 USDC**.
- Range notional: 45 USDC.
- Max margin cap: 120 USDC.

## Risk and filters

The bot layers multiple gates before live entry:

- daily drawdown stop
- max open and directional caps
- same-coin re-entry block
- cooldowns after exit / profit / SL-trend-intact / TP path
- 2h correlation bull/bear score gates
- BTC/ETH weighted correlation scoring
- volume requirements
- spread cap
- min/max SL distance; Fib HL currently allows tight 0.1% minimum SL distance
- min TP1 RR
- chase and anti-chase candle/body rules
- sideways/range-position filters
- stale snapshot and MCP health gates
- funding-edge ranking and adverse funding veto
- BTC bullish-current-bar block for alt shorts
- cluster cap for alts without BTC/ETH anchor exposure

## Position management

Open positions are tracked in `state/state_<SYM>.json` and checked every cycle.

Management includes:

- exchange/live close reconciliation
- software SL and exchange SL backstop
- TP1 / TP2 / optional TP3 handling
- TP1 moves SL to breakeven for normal trades
- quality-pattern trades can use TP1 full close
- step-lock only after configured profit threshold
- SuperTrend trailing only when protective and profit threshold is met
- Telegram alerts for entries, TP hits, closes, errors, and EMA slope alerts

## Commands

Use the parent Dopamine skill wrapper for normal operation:

```bash
cd /data/.openclaw/workspace/skills/dopamine-general-trading-skill

# Check strategy, live gates, and TradingView MCP health.
npm run hl-bot -- status --json

# Run one gated non-live scan when the integration is enabled.
DOPAMINE_HL_BOT_ENABLED=1 npm run hl-bot -- scan --json

# Foreground loop for a Linux systemd service.
DOPAMINE_HL_BOT_ENABLED=1 npm run hl-bot -- loop
```

Direct strategy commands are for local debugging after the wrapper has already confirmed that the integration should run:

```bash
cd /data/.openclaw/workspace/skills/dopamine-general-trading-skill/strategies/hl_bot

# Refresh dynamic symbol universe
python3 scripts/refresh_symbols.py

# Run one scan/manage cycle
python3 scripts/hl_bot_once.py

# Run separate Fib HL scanner
python3 scripts/fib_hl_scanner.py

# Reconcile local bot state with exchange fills/positions
python3 execute.py --action reconcile

# Check one symbol state
python3 execute.py --symbol BTC --action status
```

`execute.py` manual contract:

```bash
python3 execute.py --symbol X --action long --price X --sl X --tp X [--tp3 X] [--tp1-pct X] [--ema50 X --st X --size-usdc X]
python3 execute.py --symbol X --action short --price X --sl X --tp X [--tp3 X] [--tp1-pct X] [--ema50 X --st X --size-usdc X]
python3 execute.py --symbol X --action close --price X [--reason manual]
python3 execute.py --symbol X --action check_sl_tp --price X [--st X]
python3 execute.py --symbol X --action status
python3 execute.py --action reconcile
python3 execute.py --action refresh_funding
```

## Snapshot contract

The scanner reads `mcp_snapshot.json` at repo root or `config/mcp_snapshot.json`.

Expected shape:

```json
{
  "generated_at": "2026-06-02T00:00:00Z",
  "symbols": {
    "BTC": {
      "price": 108000,
      "st_1h": 106500,
      "st_2h": 105500,
      "st_4h": 105000,
      "ema20_1h": 107300,
      "ema50_1h": 106800,
      "ema200_1h": 104500,
      "adx_1h": 24,
      "pdl": 106000,
      "pdh": 109000,
      "pwl": 102000,
      "pwh": 112000,
      "fib_0": 98000,
      "fib_100": 110000,
      "signals": [{"signal": "ST+ADX BUY", "vol_ratio": 1.2}],
      "bars": [{"time": "...", "open": 1, "high": 1, "low": 1, "close": 1, "volume": 1}]
    }
  }
}
```

Recurring capture should be a host cron/systemd/shell loop. Do not rely on an LLM wake loop for frequent trading scans.

## State files

- `state/state_<SYM>.json` — open local position state.
- `state/cooldown_<SYM>.json` — symbol cooldowns.
- `state/pending_<SYM>.json` — pending/order metadata where used.
- `state/funding_cache.json` — Hyperliquid funding cache.
- `state/scanner_health.json` — MCP/snapshot health state.
- `daily_pnl.json` — daily PnL guard at repo root.

## Safety notes

- Live trading is real only when parent `hlBot.allowLive`, env `DOPAMINE_HL_BOT_LIVE=1`, strategy `live_trading_enabled: true`, and strategy `dry_run: false` are all set.
- The default integrated source is dry-run/live-disabled. Keep it that way unless the operator explicitly requests live strategy execution.
- Backup files `*.bak-*` are intentionally not part of the normal committed source.
- Before pushing, make sure GitHub auth is configured; local commits may exist even if push failed.
