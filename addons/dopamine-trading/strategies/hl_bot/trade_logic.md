# hl_bot trade logic

This document summarizes the current strategy logic in `config/default_config.json`, `scripts/hl_bot_once.py`, `scripts/fib_hl_scanner.py`, and `execute.py`. In the Dopamine skill bundle, this strategy is dry-run/live-disabled by default and should be launched through the parent `npm run hl-bot -- ...` wrapper.

## High-level loop

`scripts/hl_bot_once.py` performs one complete bot cycle:

1. Load config, symbol list, state, funding cache, scanner health, and TradingView snapshot.
2. Refresh Hyperliquid funding cache when stale.
3. Manage existing local positions first.
4. Skip new entries if daily risk, MCP health, snapshot age, max open, direction caps, or pause gates block trading.
5. Build candidates from snapshot signals and internal pattern detectors.
6. Apply allowed-kind, volume, trend, correlation, chase, range, SL-distance, RR, funding, cooldown, and cluster filters.
7. Sort accepted entries by tier, funding edge, then volume ratio.
8. Send accepted entries to `execute.py`, which opens live orders through `scripts/live_order.js` only when all parent and strategy live gates are enabled.
9. Write `reports/latest_report.md` and update logs/state.

## Market universe

- Source: `config/symbol_list.json`, generated from Hyperliquid metadata.
- Current cap: top 20 symbols by 24h volume.
- Minimum 24h volume: 5M USD.
- Minimum open interest notional: 1M USD.
- Blacklist: `PAXG`, `FARTCOIN`, `MORPHO`, `TRUMP`.
- BTC and ETH have special correlation weights.

## Timeframes

- Entry timeframe: `1h`.
- HTF / SuperTrend context: `2h`.
- Correlation score timeframe: `2h`.
- Fib HL scanner timeframes: `1h` and `4h`.

## Enabled entry kinds

`entry_signals.allowed_kinds` is the final allow-list. If a generated signal kind is not present there, it is ignored.

Allowed kinds:

- ST / momentum: `ST_FLIP`, `ST_FLIP_CONFIRMED`, `ST_ADX`
- Pullback / re-entry: `FIB_EMA200`, `REENTRY_MID`
- Generic snapshot patterns: `SHAPE`, `RANGE`
- EMA regime bounces: `EMA20_BOUNCE_REGIME`, `EMA50_BOUNCE_REGIME`, `EMA200_BOUNCE_REGIME`
- Strong trend: `STRONG_COIN_MOMENTUM`
- Shorts: `BREAKDOWN_SHORT`, `PDL_RETEST_SHORT`
- Fibonacci retracements: `FIB_618`, `FIB_786`
- Structural levels: `PWL_BOUNCE_LONG`, `PWH_REJECTION_SHORT`, `PDL_BOUNCE_LONG`, `PDH_REJECTION_SHORT`
- Reversals: `DOUBLE_BOTTOM_LONG`, `DOUBLE_TOP_SHORT`
- Stop-hunts: `LIQUIDITY_SWEEP_LONG`, `LIQUIDITY_SWEEP_SHORT`

## EMA bounce regime entries

### EMA20 bounce

- Long and short variants exist.
- Requires EMA touch band, bar rejection, volume, ADX minimum, and matching regime/trend conditions.
- Tier 2.
- Uses configured SL buffer and 2R TP target.

### EMA50 bounce — Tier 2C

Long idea:

- Regime at least mildly bullish.
- EMA20 flat/rising.
- SuperTrend bullish.
- 4h / HTF bullish confirmation where configured.
- Price touches/rejects EMA50 within band.
- Volume and ADX filters.
- SL just beyond EMA50 using configured buffer.
- TP target around 2R.

Short idea:

- Regime neutral/bearish.
- BTC not strong bullish according to config.
- EMA20 declining.
- SuperTrend bearish.
- 4h / HTF bearish confirmation where configured.
- Price rejects EMA50 within band.
- Volume and ADX filters.

### EMA200 bounce — Tier 2D

- Separate long and short configs.
- More trend/regime sensitive.
- Requires EMA200 touch/rejection, volume, ADX, and configured regime direction.

## Strong Coin Momentum — Tier 2E

Long-only momentum setup for coins showing their own strength.

Main requirements:

- ADX >= 25.
- Regime minimum 1.
- 1h/2h/4h SuperTrend bullish where configured.
- Full EMA alignment: EMA20 > EMA50 > EMA200.
- Price above EMA50 and EMA200.
- Current/recent bar touched EMA20 within the configured band.
- Current bar not red.
- Volume required.
- Max chase around 2.5%.
- Fixed size currently 300 USDC.
- SL buffer around 1.2% and TP around 2R.

## Double reversal patterns — Tier 2I

Implemented in `double_reversal_signals()`.

### Double Bottom Long

- Uses last 9 closed 1h bars split into 3 zones.
- Looks for similar lows within configured similarity threshold.
- Requires neckline move of at least configured minimum.
- Requires breakout/confirmation over neckline.
- ADX >= 15.
- Volume required.
- Generic chase, bar-range, SL-distance, RR, and correlation gates still apply.
- SL is below the double-bottom support using buffer.
- TP uses measured move logic.
- Base size currently 300 USDC.

### Double Top Short

- Same 9-bar / 3-zone structure inverted.
- Similar highs, neckline breakdown, ADX/volume filters.
- Alt shorts are blocked when BTC current bar is bullish.
- SL above resistance using buffer.
- TP uses measured move logic.
- Base size currently 300 USDC.

## Liquidity Sweep patterns — Tier 2J

Stop-hunt reversal setup.

Long:

- Reference lows from older bars.
- Recent wick breaks below the reference low by at least configured wick-break percentage.
- Candle closes back above/reclaims the level.
- Sweep volume >= configured SMA multiplier.
- SL below sweep wick with buffer.
- TP around 2R.
- Base size currently 300 USDC.

Short:

- Reference highs from older bars.
- Recent wick breaks above the reference high.
- Candle closes back below/rejects the level.
- Sweep volume filter.
- Alt shorts inherit the BTC bullish-current-bar block.

## Structural level bounces

Configured under `structural_level_bounce`.

Levels:

- `PWL_BOUNCE_LONG` — previous week low bounce, Tier 2, base size 300 USDC.
- `PWH_REJECTION_SHORT` — previous week high rejection, Tier 2, base size 300 USDC.
- `PDL_BOUNCE_LONG` — previous day low bounce, Tier 3, base size 60 USDC.
- `PDH_REJECTION_SHORT` — previous day high rejection, Tier 3, base size 60 USDC.

Notes:

- PWL/PWH are checked before PDL/PDH.
- The level itself is the signal; no separate ATF indicator signal is required.
- No old PD-bias gate.
- Correlation limits still apply.

## Fib retracement entries inside main scanner

`fib_retracement_signals()` can create:

- `FIB_618`
- `FIB_786`

These use Fib levels from the snapshot, with configured SL buffers and normal bot filters.

## Separate HL Fib scanner

`scripts/fib_hl_scanner.py` is a separate scanner moved into `hl_bot`.

Purpose:

- Scan HL candles on `1h` and `4h`.
- Check Fib retracement levels 88.2 and 94.1.
- 88.2 is check/message logic.
- 94.1 is the trade trigger.

Current config highlights:

- Timeframes: `1h`, `4h`.
- Lookback: 100 bars.
- EMA bias: EMA50 enabled.
- Wick-rejection is required: wick must touch/pierce the Fib level and close back on the trade side.
- Inducement/sweep required with lookback 10 bars.
- Minimum candle age before trade: 10 minutes.
- SL distance filter: min 0.1%, max 8%.
- Optional filters available but off by default: EMA200 trend bias, volume >= 1.5 x SMA20, and UTC session 06:00-20:00.
- Alt size: 300 USDC.
- BTC Fib size: 350 USDC.
- TP: Fib 61.8.
- TP1 close: 50%.
- Cooldown: 6h.

## Correlation and market regime gates

Correlation is scored on the configured 2h timeframe.

- BTC weight: 2.0.
- ETH weight: 1.5.
- Other configured symbols default to 1.0.
- Longs are blocked when bear score reaches the configured limit.
- Shorts are blocked when bull score reaches the configured limit.
- Hard caps prevent trading in extreme opposite regimes.
- Optional correlation size multiplier can reduce size.

Current important values:

- `long_bear_score_max`: 21.
- `short_bull_score_max`: 15.
- Bear hard cap: 21.
- Bull hard cap: 17.

## Short safety: BTC bullish-current-bar block

For alt shorts, the bot can block entries when BTC's current bar is bullish (`close > open`). BTC shorts themselves are not blocked by this filter.

This applies especially to short reversal/sweep/structural setups where broad market squeeze risk is high.

## Funding logic

Funding is fetched from Hyperliquid into `state/funding_cache.json`.

Uses:

- Accepted candidates are sorted by funding edge after tier.
- For Tier 3/4 candidates, adverse funding can veto entries when fresh funding data is available.
- Current adverse threshold: -0.0004 hourly edge.
- Funding squeeze config exists but is disabled placeholder logic.

## Range, chase, and anti-chase filters

The bot avoids bad entries even when a setup exists.

Main protections:

- Sideways/range-position filter using PDL/PDH or Fib fallback.
- Tier-2 score-100 setups get a relaxed range-position exemption.
- Chase checks reject entries too far from signal/EMA/level.
- ADX-dependent chase table:
  - lower ADX: tighter chase limit
  - stronger ADX: slightly wider chase limit
- Anti-chase candle-body limits for Tier 1/2 and Tier 3/4.
- Bar range max filters on certain pattern types.

## Volume and spread filters

- Volume is generally required for active pattern setups.
- Default volume filter uses 1h volume vs SMA multiplier.
- Max spread cap is 20 bps.
- Dynamic symbol list already filters low-volume/low-OI markets.

## Sizing

General tier notional defaults:

- Tier 1: 300 USDC.
- Tier 2: 240 USDC.
- Tier 3: 140 USDC.
- Tier 4: 110 USDC.

Special fixed/base sizes:

- Strong Coin Momentum: 300 USDC.
- Double Bottom / Double Top: 300 USDC.
- Liquidity Sweep: 300 USDC.
- PWL/PWH structural Tier 2: 300 USDC.
- PDL/PDH structural Tier 3: 60 USDC.
- Fib HL alts: 300 USDC.
- Fib HL BTC: 350 USDC.
- Range: 45 USDC.

Risk limits:

- Default leverage: 5x.
- Account equity setting: 1000 USD.
- Max margin: 120 USDC.
- Daily drawdown stop: 15%.
- Min SL distance: 1%.
- Max SL distance: 5% in general risk config; Fib HL allows up to 8%.
- Min TP1 RR: 0.75.

## Entry execution

`execute.py` opens positions with:

- Symbol
- Side
- Entry price
- SL
- TP2 target passed as `--tp`
- Optional TP3
- TP1 percent
- Signal tier/kind
- Optional quality pattern metadata

When live trading is enabled through all parent and strategy gates, `execute.py` calls `scripts/live_order.js` with the signing backend.

State is written before/around live order handling so positions can be reconciled later.

## TP/SL management

`execute.py --action check_sl_tp` manages open positions.

Main behavior:

- Software SL closes when price crosses SL.
- Software SuperTrend SL can close if enabled.
- TP1 is halfway between entry and TP2 unless overridden by trade construction.
- Normal TP1 marks partial bank percent and moves SL to breakeven.
- TP2 closes if no TP3 exists.
- If TP3 exists, TP2 marks partial and waits for TP3.
- TP3 closes remaining state.
- Manual close uses `--action close --reason ...`.

## Step-lock and trailing

- Step-lock is enabled.
- Profit lock starts only after configured profit threshold, currently around +1%.
- SuperTrend trailing only updates SL when it is protective relative to current price.
- Exchange SL backstop is deeper than software logic using configured multipliers.

## Quality patterns

`patterns.py` can tag high-quality structures such as:

- `staircase`
- `double_bottom`
- `double_top`

When a trade is tagged:

- The scanner passes pattern anchors to `execute.py`.
- State stores `quality_pattern` and `pattern_anchors`.
- Pattern trades can use TP1 full close.
- If the pattern degrades while trade PnL is positive, the bot closes with `QUALITY_PATTERN_DEGRADED_PROFIT`.
- If underwater, degraded patterns are left to normal SL handling.

Degradation examples:

- Staircase long must respect EMA20 buffer.
- Double bottom must respect support anchor.
- Double top must respect resistance anchor.

## Cooldowns

Cooldowns are written per symbol.

Relevant cooldown types include:

- Normal cooldown after exit.
- Profit cooldown after profitable proactive close.
- SL-trend-intact cooldown.
- TP2/TP3 path cooldown.
- Fib HL scanner has its own 6h cooldown.

Same-coin re-entry is currently disabled via `allow_same_coin_reentry: false`.

## Health and stale-data gates

The bot tracks MCP/snapshot health.

- Max snapshot age: 900s.
- Recovery mode can cap symbols scanned after failures.
- MCP calls have explicit timeouts so one stuck TradingView symbol should not freeze the bot forever.
- If entries are not allowed due to health, the bot can still manage existing positions.

## Logging and reports

Outputs:

- `logs/hl_bot.log` — runtime log.
- `logs/performance.csv` — trade open/close events.
- `reports/latest_report.md` — latest scan summary with candidates, accepted entries, health, funding, and reasons.
- Telegram notifications for important live events.

## Operational notes

- Live order signing is externalized through the Dopamine/HL bridge.
- `confirm_live_required` remains true in config, and live execution is disabled unless the parent wrapper and strategy config both explicitly allow it.
- Backup files `*.bak-*` are local safety snapshots and should normally remain uncommitted.
- If `git push` fails with HTTPS username errors, configure GitHub auth or switch remote to SSH before pushing.
