# Cooldown Policy

Only active customization requested in this pass: #3 short cooldown after profitable proactive close.

## Proactive close re-entry

When `execute.py` closes a position, it writes a cooldown file with:

- `closed_at`
- `close_reason`
- `position`
- `pnl_pct`

The entry gate in `scripts/hl_bot_once.py` applies:

- **15 minutes** only if:
  - `close_reason == PROACTIVE_EMA20_PROFIT`
  - `pnl_pct > 0`
  - current 4H Supertrend still points in the same direction as the closed trade
- **60 minutes** for all other closes.

This recycles winning proactive EMA20 exits without shortening cooldown after losses, SL, ST close, manual close, or trend reversal.

## v24/v30 — Dynamic Universe + Funding Addenda (2026-06-10)

- Symbol universe uses Hyperliquid `metaAndAssetCtxs` in `scripts/refresh_symbols.py`.
- Floors: `scanner.min_day_volume_usd=5_000_000`, `scanner.min_open_interest_usd=1_000_000`, `scanner.max_symbols=25`.
- Blacklist: `PAXG`, `FARTCOIN`, `MORPHO`.
- Current refresh result: 18 symbols (`BTC ETH HYPE ZEC SOL WLD NEAR XRP LIT VVV TON SUI ADA XLM ENA CRV DOGE ONDO`).
- Funding cache is written in one all-asset call to `state/funding_cache.json`; `execute.py --action refresh_funding` is available.
- Funding sorting: tier ASC → funding_edge DESC → vol_ratio DESC.
- Tier 3/4 adverse-funding veto rejects `adverse_funding` if funding edge is below `-0.0004/h`; stale cache disables the veto.
- Scan health skips stale snapshots over 240s and logs/notifies `SCAN_SLOW` when a scan takes over 200s.
