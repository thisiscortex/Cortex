# Loop trade logic — quality pattern TP1 full close

## Entry

The scanner uses the same fetched OHLCV bars and EMA20 already present in the snapshot:

```python
from patterns import quality_patterns_for_signal

patterns = quality_patterns_for_signal(signal, bars, data)
if patterns:
    signal["quality_pattern"] = "+".join(p["name"] for p in patterns)
    signal["pattern_anchors"] = {
        p["name"]: {"anchor": p["anchor"], "anchor_type": p["anchor_type"]}
        for p in patterns
    }
    signal["tp1_full_close"] = True
```

When an accepted entry is sent to `execute.py`, the scanner passes both the full anchor map and the primary compatibility flag:

```bash
--tp1-full \
--quality-pattern staircase \
--pattern-anchor <anchor> \
--pattern-anchor-type ema20 \
--pattern-anchors '{"staircase":{"anchor":...,"anchor_type":"ema20"}}'
```

`execute.py` stores these in `state/state_SYMBOL.json` before the live order is placed.

## Open-position management

Every tick:

```python
from patterns import check_degraded

if not check_degraded(current_price, state, data) and position_pnl > 0:
    close(reason="QUALITY_PATTERN_DEGRADED_PROFIT")
```

No full pattern re-detection is done after entry for double bottoms/tops, so the 8-bar window cannot drift away from the original structure.

## Degradation anchors

- `staircase`: intact while price respects EMA20 buffer
  - long: `price > ema20 × 0.998`
  - short: `price < ema20 × 1.002`
- `double_bottom`: intact while `price > support_anchor × 0.998`
- `double_top`: intact while `price < resistance_anchor × 1.002`
