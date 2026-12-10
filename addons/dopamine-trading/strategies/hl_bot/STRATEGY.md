# hl_bot Strategy Specification

This document is written so another trading bot or coding agent can understand and reimplement the current `hl_bot` strategy without reading the whole codebase.

## Identity

```yaml
strategy_name: hl_bot_v23_recreated
market: Hyperliquid perpetuals
execution_mode: bundled_dry_run_by_default
primary_timeframe: 15m
higher_timeframe: 1h
loop_interval_seconds: 300
scanner_input: mcp_snapshot.json
state_model: local_json_state_files
```

## Runtime Overview

When enabled through the parent Dopamine wrapper, `hl_bot` runs a deterministic loop every 300 seconds:

1. Reconcile local state with live Hyperliquid positions.
2. Load latest prices from Hyperliquid `allMids`.
3. Load TradingView-derived snapshot data from `mcp_snapshot.json`.
4. Manage existing positions: SL/TP, Supertrend close, step-lock trailing, proactive EMA20 profit close.
5. Load `state/correlation_cache.json` when it is younger than 15 minutes; otherwise recompute broad bull/bear correlation and save it.
6. Score/evaluate new signal candidates.
6. Open accepted trades if risk and filters allow.
7. Write `reports/latest_report.md` and logs.

No LLM should be part of the recurring trading loop.

## Important Files

```yaml
config: config/default_config.json
symbols: config/symbol_list.json
snapshot: mcp_snapshot.json
scanner: scripts/hl_bot_once.py
executor: execute.py
live_order_bridge: scripts/live_order.js
state_dir: state/
logs: logs/hl_bot.log
latest_report: reports/latest_report.md
```

## Symbol Universe

Symbols come from `config/symbol_list.json` and are capped by:

```yaml
scanner.max_symbols: 15
```

Current universe is the top-volume Hyperliquid perps, refreshed daily by `scripts/refresh_symbols.py`. BTC and ETH are always forced into the scan list if missing.

## Config Defaults

```yaml
live_trading_enabled: false
dry_run: true
confirm_live_required: true
max_open: 5
directional_cap:
  long: 2
  short: 2
loop_seconds: 300
allow_same_coin_reentry: false
```

Risk:

```yaml
default_leverage: 5
max_margin_usdc: 30
min_order_usd: 10
min_score_to_enter: 0.64
risk_per_trade_pct: 0.005
daily_drawdown_stop_pct: 0.03
take_profit_r: 2.0
tier_notional_usdc:
  1: 300
  2: 220
  3: 180
  4: 150
```

Note: the current code sizes entries from tier notional and session multiplier, with a minimum size of 20 USDC. Live order bridge uses configured leverage.

## Required Snapshot Fields Per Symbol

A symbol can be evaluated when `mcp_snapshot.json` contains at least:

```yaml
price: number
st_15m: number              # or supertrend_15m
st_1h: number               # fallback for management/trend
st_4h: number               # or supertrend_4h; used for broad trend/correlation
ema50_1h: number            # or ema50_htf / ema50
ema20_1h: number            # for proactive close
ema20_4h: number            # for overextension checks
ema20_4h_bullish: boolean   # pullback override
adx_1h: number              # or adx
fib_0: number               # local/range low
fib_100: number             # local/range high
signals: list
bars: list                  # recent OHLCV bars
```

Each signal should include a text name such as `ST+ADX BUY`, `ST FLIP SELL`, `FIB`, `EMA200`, `RE-ENTRY`, or include `direction: long|short`.

## Signal Classification

Signals are classified into tiers:

```yaml
Tier 1:
  names:
    - ST FLIP
    - ST+ADX
  volume_required: false
  priority: highest

Tier 2:
  names:
    - FIB
    - EMA200
  volume_required: true

Tier 3:
  names:
    - RE-ENTRY
    - REENTRY
    - MID
  volume_required: true

Tier 4:
  names:
    - any other BUY/SELL shape signal
  volume_required: true
  priority: lowest
```

Direction is inferred from `BUY`/`SELL` in the signal text, or explicit `direction`.

Candidates are sorted by:

```yaml
sort_order:
  - lowest tier number first
  - highest vol_ratio second
```

## Global Entry Filters

A candidate is rejected if any of these are true:

```yaml
already_open: same symbol already has local open state and same-coin reentry disabled
max_open: number of local open states >= max_open
cooldown: symbol cooldown has not expired
daily_dd_stop: daily realized pnl guard fails
asia_pause_entries: configured Asia entry pause is active
pending_st_flip: ST flip pullback confirmation is not ready
vol: signal requires volume and latest closed-bar volume is too low
chase: price moved too far from latest candle open for current ADX
red_green_candle_chase: current candle body too large for signal tier
bar_dir: current candle direction opposes trade direction
bar_range: current candle range > 5 percent
long_cap: current long count >= directional_cap.long
short_cap: current short count >= directional_cap.short
sideways_adx: ADX below sideways threshold
range_middle: price is in the middle of fib_0/fib_100 range
```

## Volume Filter

For signals requiring volume:

```yaml
minimum_bars: 21
latest_volume_bar: bars[-2]
volume_sma_window: bars[-21:-2]
pass_condition: latest_volume > volume_sma * volume_sma_mult
volume_sma_mult_default: 0.35
```

## Chase / Anti-Chase Filters

Dynamic chase limit from current candle open:

```yaml
if ADX >= 30: max_move_from_open = 2.0%
elif ADX >= 20: max_move_from_open = 1.5%
else: max_move_from_open = 1.0%
```

Anti-chase candle body limit:

```yaml
tier_1_2_max_body_pct: 1.4%
tier_3_4_max_body_pct: 0.9%
```

## Sideways Market Filter

```yaml
sideways.enabled: true
adx_min: 14
avoid_range_middle: true
range_middle_low: 0.35
range_middle_high: 0.65
```

Reject if:

- ADX is below 14.
- Price lies between 35% and 65% of the `fib_0` to `fib_100` range.

## Trend Rules

### Long Trend Gate

A long passes if one of these is true:

```yaml
normal_long:
  price > st_15m
  price > ema50_1h
  price > st_4h

pullback_override:
  signal_kind in [FIB_EMA200, REENTRY_MID]
  ema20_4h_bullish: true
  price > ema50_1h
  volume_ok: true
  chase_ok: true
```

Also reject long if:

```yaml
correlation_bear_score >= 13 and no strong override
tier >= 3 and price > ema20_4h * 1.10
tier >= 3 and price >= fib_100 * 0.995
```

### Short Trend Gate

A short passes only if:

```yaml
price < st_15m
price < ema50_1h
price < st_4h
```

Also reject short if:

```yaml
correlation_bull_score >= 13
tier >= 3 and price < ema20_4h * 0.90
tier >= 3 and price <= fib_0 * 1.005
```

## Correlation Filter

The strategy computes broad market bull/bear score from symbols vs `st_4h` and caches it in `state/correlation_cache.json` for 15 minutes. When the cache is fresh, the next MCP snapshot tick can prioritize signal symbols instead of waiting for a full market-wide rotation before validating signals.

```yaml
weights:
  BTC: 2.0
  ETH: 1.5
  all_others: 1.0

if price > st_4h: add weight to bull
if price < st_4h: add weight to bear
```

Rejections:

```yaml
long: reject if bear_score >= 13 unless long override is active
short: reject if bull_score >= 13
```

## ST Flip Pullback Rule

For `ST_FLIP` signals, entry is delayed until an EMA20 pullback confirms.

Flow:

1. First ST flip signal creates `state/pending_SYMBOL.json`.
2. Same bar is rejected.
3. Pending expires after 3 hours.
4. Entry confirms when price touches EMA20 band and closes back in trade direction.

```yaml
max_age_hours: 3
touch_band_pct: 0.005
long_confirm:
  low <= ema20 * (1 + band)
  close >= ema20
short_confirm:
  high >= ema20 * (1 - band)
  close <= ema20
```

## Order Construction

Required fields:

```yaml
ema50_1h: required
supertrend: st_15m preferred, fallback st_1h
```

For longs:

```yaml
sl = ema50_1h * 0.998
tp2 = price + 2 * (price - ema50_1h)
```

For shorts:

```yaml
sl = ema50_1h * 1.002
tp2 = price - 2 * (ema50_1h - price)
```

Order rejected if:

```yaml
supertrend_distance_from_price < 1%
supertrend_distance_from_price > 6%
risk_reward_gate < 0.75
ema50_or_supertrend_missing: true
```

Position size:

```yaml
base_size = tier_notional_usdc[tier]
size = max(base_size * session_multiplier, 20)
```

Session multiplier:

```yaml
07:00-17:00 UTC: 1.00
22:00-04:00 UTC: 0.70
all_other_times: 0.85
```

## Notifications

Telegram notifications are sent for important actionable events:

```yaml
trade_opened: yes
trade_closed: yes
accepted_candidate: yes, cooldown 15 minutes per symbol
sl_step_lock_moved: yes
rejected_candidates: no
routine_scan_done: no
no_trade_status: no
```

Routine scans and rejected candidates are kept in logs/reports to avoid Telegram noise.

## Position Management

Open positions are stored in `state/state_SYMBOL.json`.

Each loop runs `execute.py --action check_sl_tp` for every open state.

### Close Conditions

Close immediately if:

```yaml
ST_CLOSE:
  long: price <= current_supertrend
  short: price >= current_supertrend

SL:
  long: price <= sl_price
  short: price >= sl_price

TP2:
  long: price >= tp2_price
  short: price <= tp2_price
```

### Step-Lock SL

Profit-locking rules based on unrealized PnL percent:

```yaml
if pnl >= 1.8%: move SL to entry +/- 1.2%
elif pnl >= 1.2%: move SL to entry +/- 0.6%
elif pnl >= 0.9%: move SL to breakeven
```

For long, SL only moves upward. For short, SL only moves downward.

### TP1

`tp1` is halfway from entry to TP2. When hit:

```yaml
tp1_hit: true
bank_pct: 25
sl_to_breakeven: true
```

The current implementation marks TP1 and moves SL to breakeven; live partial close behavior depends on bridge implementation.

### Supertrend Trail

`st_price` trails tighter only:

```yaml
long: update st_price only if new_st > old_st
short: update st_price only if new_st < old_st
```

### Proactive EMA20 Profit Close

After a trade has moved favorably beyond EMA20, close if it crosses back through EMA20 while still profitable.

```yaml
long:
  arm_when: price > ema20
  close_when: price < ema20 and price > entry
short:
  arm_when: price < ema20
  close_when: price > ema20 and price < entry
reason: PROACTIVE_EMA20_PROFIT
```

After this close, cooldown can be shortened to 15 minutes if the 4H Supertrend still supports the same direction.

## Cooldown Policy

Default cooldown after close:

```yaml
minutes: 60
```

Short cooldown:

```yaml
minutes: 15
conditions:
  close_reason: PROACTIVE_EMA20_PROFIT
  pnl_pct: > 0
  4h_supertrend_still_supports_closed_direction: true
```

## Live Trading Gate

Live execution only happens when all are true:

```yaml
parent_config.hlBot.allowLive: true
env.DOPAMINE_HL_BOT_LIVE: "1"
strategy_config.live_trading_enabled: true
strategy_config.dry_run: false
wrapper_env.HL_BOT_LIVE_TRADING_ENABLED: "1"
cli_flag: --confirm-live
```

Live signing is delegated to:

```yaml
scripts/live_order.js
live_signing_backend: bundled-dopamine-hl-core
```

## Pseudocode

```python
while True:
    reconcile_exchange_state()
    mids = hyperliquid_all_mids()
    snapshot = load_mcp_snapshot()

    for open_position in local_state:
        check_supertrend_sl_tp_step_lock(open_position)
        maybe_proactive_ema20_profit_close(open_position)

    correlation = compute_bull_bear_score(symbols, snapshot)
    candidates = []

    for symbol in symbols:
        data = snapshot[symbol]
        price = mids[symbol]
        signals = classify_and_sort_signals(data.signals)
        for signal in signals:
            reasons = run_all_entry_filters(symbol, signal, data, price, correlation)
            if no_reasons:
                order = build_order(symbol, signal, data, price)
                if order.valid:
                    candidates.append(order)
                    break

    accepted = sort_by_tier_and_volume(candidates)
    for order in accepted:
        if max_open_not_reached:
            execute_live_or_dry_run(order)

    write_report_and_sleep(300)
```

## Reimplementation Notes

A compatible bot should preserve these invariants:

1. Never enter without a valid 15m/1h/4h trend context.
2. Respect max open positions and directional caps.
3. Avoid low-ADX sideways range-middle entries.
4. Avoid chasing large candles or overextended tier 3/4 setups.
5. Use EMA50-derived SL and 2R TP2.
6. Manage exits every loop before evaluating new entries.
7. Keep local state reconciled with live exchange state.
8. Do not include LLM calls in the recurring loop.
9. Use `npm run hl-bot -- scan|loop` from the parent skill as the normal entry point.

---

## Current Live Tuning — 2026-06-06

This section documents the active HL_BOT / TradingView MCP tuning committed on 2026-06-06.
It supersedes older numeric examples above where they differ.

### Runtime / Scan

```yaml
entry_timeframe: 15m
higher_timeframe_filter: 1h
extra_context_timeframe: 4h
scanner.max_symbols: 15
scan_batch_size: uses scanner.max_symbols, default 15
loop_interval_seconds: 300
max_open: 5
directional_cap:
  long: 2
  short: 2
```

The scanner reads TradingView MCP values from Adaptive Trend Finder v8 and stores them in
`mcp_snapshot.json`. It now records `Regime`, `regime_entry`, and `regime_1h` when the
indicator exposes them. If `Regime` is missing, EMA20-bounce logic can infer a bearish
regime from higher-timeframe trend structure.

### Active Risk / Sizing

```yaml
default_leverage: 5
min_order_usd: 10
min_score_to_enter: 0.65
cooldown_minutes_after_exit: 30
range_notional_usdc: 45
tier_notional_usdc:
  1: 200
  2: 150
  3: 120
  4: 100
session_multiplier:
  07:00-17:00 UTC: 1.00
  22:00-04:00 UTC: 0.70
  other: 0.85
```

### Active Filters

```yaml
chase_max_pct_from_bar_open: 0.014   # 1.4%, fixed
anti_chase_body_limit:
  tier_1_2: 0.014
  tier_3_4: 0.009
volume_filter:
  applies_to: tier_2_to_4_and_ema20_bounce
  latest_closed_bar_volume_gt_sma20_mult: 0.50
sideways_filter:
  enabled: true
  adx_min: 15
  avoid_range_middle: true
  range_middle_low: 0.35
  range_middle_high: 0.65
range_signal:
  adx_max: 20
tier_3_4_adx_min: 15
bar_range_max: 0.05
min_rr_gate: 0.75
```

### Signal Map

```yaml
Tier 1:
  ST_FLIP:
    volume_required: false
    confirmation: 2 bars after flip
  ST_ADX:
    volume_required: false
    entry: immediate if other gates pass
Tier 2:
  FIB_EMA200:
    volume_required: true
  EMA20_BOUNCE_REGIME:
    volume_required: true
Tier 3:
  REENTRY_MID:
    volume_required: true
    adx_min: 15
Tier 4:
  SHAPE:
    volume_required: true
  RANGE:
    volume_required: true
    adx_max: 20
    size_usdc: 45
```

### ST Flip Confirmation

The old EMA20-pullback pending flow is disabled. ST Flip now uses two-bar confirmation:

```yaml
st_flip_confirmation:
  enabled: true
  bars: 2
st_flip_ema20_pullback:
  enabled: false
```

When a new ST Flip appears, the bot stores it as pending. It can become actionable only
after at least two later bars have printed in the same direction and the rest of the gates
pass.

### EMA20 Bounce in Bear Regime

A new synthetic signal can be generated directly in the deterministic scan loop:

```yaml
ema20_bounce_regime:
  enabled: true
  regime: -1
  direction: short
  tier: 2
  touch_band_pct: 0.003
  require_bar_rejection: true
  require_volume: true
  adx_min: 15
  sl_buffer_pct: 0.002
  tp_r: 2.0
```

Entry intent: catch a short pullback/rejection at the 15m EMA20 while the broader market is
bearish. If the ATF indicator provides `Regime`, the signal requires `Regime == -1`. If ATF
does not expose Regime, the bot infers bearish structure when price is below 1H EMA50 and 1H Supertrend. The 4H Supertrend remains captured as context/correlation data, but is not required for the EMA20 bounce gate because it was overly restrictive for pullback entries.

For EMA20 bounce shorts:

```yaml
entry_context:
  price_below_1h_ema50: true
  price_below_1h_supertrend: true
  price_below_4h_supertrend: true
trigger:
  15m_bar_high_touches_ema20_within: 0.3%
  15m_bar_closes_below_ema20: true
  rejection_candle_required: true
sl: ema20 * 1.002
tp: entry - 2R
```

### Quality Assessment

This is a reasonable “more trades but still filtered” configuration:

- It increases opportunity count by scanning all 15 symbols each cycle.
- It restores clear ATF-style tiers and conservative volume/ADX checks.
- It adds a measurable EMA20-bounce short setup for bearish regimes, which should create
  candidates even when ATF signal flags remain quiet.
- It avoids opening longs during strong bearish correlation and keeps short entries gated
  by trend, volume, ADX, chase, and RR.

Main risk: the new EMA20-bounce setup can add more short exposure during broad bearish
conditions. Monitor `reports/latest_report.md`, rejected reasons, and live fills for at
least 24–48 hours before loosening ADX, volume, or touch-band settings further.

### Add-on: EMA20 Bounce Long + Performance/Telegram — 2026-06-06

A symmetric long-side EMA20 pullback setup is enabled alongside the bearish short setup:

```yaml
ema20_bounce_regime_long:
  enabled: true
  regime: 2
  direction: long
  tier: 2
  touch_band_pct: 0.003
  require_bar_rejection: true
  require_volume: true
  adx_min: 15
  sl_buffer_pct: 0.002
  tp_r: 2.0
```

If ATF exposes `Regime`, the long setup requires `Regime == 2`. If Regime is missing, the
bot infers bullish structure when price is above 1H EMA50 and 1H Supertrend. The 4H Supertrend remains captured as context/correlation data, but is not required for the EMA20 bounce gate because it was overly restrictive for pullback entries. The trigger is a 15m EMA20 touch/rejection upward, with volume and ADX gates.

Performance logging is now written by `execute.py` to:

```text
logs/performance.csv
```

Rows are appended for open and close events with symbol, side, signal kind, tier, entry,
exit, SL, TP1, TP2, size, PnL percent, approximate RR, reason, live flag, and timestamps.
This file is intended for later signal-quality analysis.

Telegram notifications are active for:

- accepted candidates;
- entry sent / executed;
- TP1 hit and SL moved;
- SL step-lock moves;
- closes via SL, TP2, ST close, proactive EMA20 profit close, or manual close.


### Add-on: EMA50 / EMA200 Bounce Setups — 2026-06-06

EMA50 and EMA200 bounce setups are enabled as stricter Tier 2 pullback triggers. They use
the same regime framework as EMA20 bounce, but require stronger ADX and tighter touch
bands because these are major moving-average levels.

```yaml
ema50_bounce_regime_short:
  enabled: true
  regime: -1
  direction: short
  tier: 2
  touch_band_pct: 0.0025
  require_bar_rejection: true
  require_volume: true
  adx_min: 18
  sl_buffer_pct: 0.005
  tp_r: 2.0
ema50_bounce_regime_long:
  enabled: true
  regime: 2
  direction: long
  tier: 2
  touch_band_pct: 0.0025
  require_bar_rejection: true
  require_volume: true
  adx_min: 18
  sl_buffer_pct: 0.005
  tp_r: 2.0
ema200_bounce_regime_short:
  enabled: true
  regime: -1
  direction: short
  tier: 2
  touch_band_pct: 0.003
  require_bar_rejection: true
  min_reject_pct: 0.002
  require_volume: true
  adx_min: 22
  sl_buffer_pct: 0.006
  tp_r: 2.0
ema200_bounce_regime_long:
  enabled: true
  regime: 2
  direction: long
  tier: 2
  touch_band_pct: 0.003
  require_bar_rejection: true
  min_reject_pct: 0.002
  require_volume: true
  adx_min: 22
  sl_buffer_pct: 0.006
  tp_r: 2.0
```

These setups are expected to trigger less often than EMA20 bounce. EMA50 should add useful
trend-pullback trades; EMA200 should be rarer and treated as a major-level reaction setup.
After recent exchange-side stop-outs, EMA200 bounce is intentionally tighter: ADX must be
at least 22 and the rejection close must finish at least 0.20% beyond EMA200, not merely
poke/touch the MA.

SL buffer rationale: EMA50/EMA200 bounces need wider buffers than EMA20 because normal 1H wick ranges can be 0.3–0.8%. EMA50 uses a 0.50% MA buffer; EMA200 uses a 0.60% MA buffer. This keeps stops outside normal wick noise and makes stop-outs more likely to represent actual setup failure rather than routine volatility.


### Add-on: EMA Slope Monitor — 2026-06-06

The bot now tracks EMA20 and EMA50 slope changes as early trend-turn warnings. This is an
alert-only monitor; it does not directly open or close trades.

```yaml
ema_slope_monitor:
  enabled: true
  emas: [ema20, ema50]
  timeframe: 15m
  min_delta_pct: 0.0005   # 0.05% change per scan
  cooldown_seconds: 3600
  alert_on: [bullish_turn, bearish_turn]
```

Detection method:

- Store the previous scan's EMA20/EMA50 values per symbol in `state/ema_slope_monitor.json`.
- Compute slope as `(current_ema - previous_ema) / previous_ema`.
- Alert when slope crosses above +0.05% per scan (`bullish_turn`) or below -0.05% per scan
  (`bearish_turn`).
- Telegram alert includes symbol, EMA, slope percentage, current price, and whether price is
  above or below that EMA.

Purpose: warn before a larger trend reversal becomes fully tradable. Entries still require
normal gates such as ST flip, regime/HTF trend, correlation-score release, volume, ADX,
chase, and RR.

## v30 Dynamic Universe / Funding / Scan Health — 2026-06-10

### 0d. Symbol Universe

The bot refreshes symbols from Hyperliquid `metaAndAssetCtxs` instead of a fixed list.

Rules:
- `max_symbols: 25`
- `min_day_volume_usd: 5_000_000`
- `min_open_interest_usd: 1_000_000` where OI USD = `openInterest * markPx`
- blacklist: `PAXG`, `FARTCOIN`, `MORPHO`
- BTC and ETH are forced if absent from the filtered set
- writes `config/symbol_list.json` atomically

### 0e. Funding Integration

Funding is refreshed via one `metaAndAssetCtxs` call and written to `state/funding_cache.json`.
`execute.py --action refresh_funding` can refresh the cache manually.

Funding edge:
- SHORT: `+funding_rate`
- LONG: `-funding_rate`

Candidate sorting:
1. tier ascending
2. funding edge descending
3. volume ratio descending

Tier 3/4 adverse funding veto:
- reject if `funding_edge < -0.0004/h`
- veto is disabled when the funding cache is stale beyond 2 refresh intervals

### Scan Health

- skip stale per-symbol snapshots older than 240 seconds
- log/notify `SCAN_SLOW` if a full scan takes more than 200 seconds
