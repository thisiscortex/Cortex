from __future__ import annotations

import json
from typing import Any, Dict, Iterable, List, Optional


def _num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except Exception:
        return default


def _closed_bars(bars: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    bars = list(bars or [])
    return list(bars[:-1]) if len(bars) > 1 else bars


def detect_staircase(bars: Iterable[Dict[str, Any]], ema20: float, direction: str = "long") -> Optional[Dict[str, Any]]:
    """Detect controlled stair-step structure on the last 8 closed bars only."""
    window = _closed_bars(bars)[-8:]
    ema20 = _num(ema20)
    if len(window) < 6 or ema20 <= 0:
        return None
    try:
        ranges = [(_num(b.get("high")) - _num(b.get("low"))) / max(_num(b.get("open")), 1e-12) for b in window]
        avg_range = sum(ranges) / len(ranges)
        if direction == "short":
            lower_highs = sum(1 for i in range(2, len(window)) if _num(window[i].get("high")) < _num(window[i - 2].get("high")))
            below_ema = sum(1 for b in window if _num(b.get("close")) < ema20 * 1.002)
            ok = lower_highs >= 3 and below_ema >= 3 and avg_range < 0.02
        else:
            higher_lows = sum(1 for i in range(2, len(window)) if _num(window[i].get("low")) > _num(window[i - 2].get("low")))
            above_ema = sum(1 for b in window if _num(b.get("close")) > ema20 * 0.998)
            ok = higher_lows >= 3 and above_ema >= 3 and avg_range < 0.02
        return {"name": "staircase", "anchor": ema20, "anchor_type": "ema20"} if ok else None
    except Exception:
        return None


def detect_double_bottom(bars: Iterable[Dict[str, Any]], ema20: float | None = None) -> Optional[Dict[str, Any]]:
    recent = _closed_bars(bars)[-8:]
    if len(recent) < 5:
        return None
    try:
        sorted_by_low = sorted(enumerate(recent), key=lambda x: _num(x[1].get("low")))
        i1, b1 = sorted_by_low[0]
        pair = next(((i, b) for i, b in sorted_by_low[1:] if abs(i - i1) >= 2), None)
        if not pair:
            return None
        i2, b2 = pair
        a, b = sorted([i1, i2])
        l1, l2 = _num(b1.get("low")), _num(b2.get("low"))
        lower_low = min(l1, l2)
        higher_of_lows = max(l1, l2)
        ranges = [(_num(x.get("high")) - _num(x.get("low"))) / max(_num(x.get("close")), 1e-12) for x in recent]
        avg_range = sum(ranges) / len(ranges)
        price = max(_num(recent[-1].get("close")), 1e-12)
        same_level = abs(l1 - l2) <= avg_range * price
        peak = max(_num(x.get("high")) for x in recent[a + 1 : b]) if b > a + 1 else 0.0
        real_peak = peak >= lower_low * (1 + 2 * avg_range)
        support_holds = _num(recent[-1].get("close")) > higher_of_lows
        second = recent[i2]
        bar_range = _num(second.get("high")) - _num(second.get("low"))
        wick_ratio = 0.0 if bar_range == 0 else (_num(second.get("close")) - _num(second.get("low"))) / bar_range
        rejection = wick_ratio >= 0.40
        if same_level and real_peak and support_holds and rejection:
            return {"name": "double_bottom", "anchor": higher_of_lows, "anchor_type": "above"}
        return None
    except Exception:
        return None


def detect_double_top(bars: Iterable[Dict[str, Any]], ema20: float | None = None) -> Optional[Dict[str, Any]]:
    recent = _closed_bars(bars)[-8:]
    if len(recent) < 5:
        return None
    try:
        sorted_by_high = sorted(enumerate(recent), key=lambda x: _num(x[1].get("high")), reverse=True)
        i1, b1 = sorted_by_high[0]
        pair = next(((i, b) for i, b in sorted_by_high[1:] if abs(i - i1) >= 2), None)
        if not pair:
            return None
        i2, b2 = pair
        a, b = sorted([i1, i2])
        h1, h2 = _num(b1.get("high")), _num(b2.get("high"))
        higher_high = max(h1, h2)
        lower_of_highs = min(h1, h2)
        ranges = [(_num(x.get("high")) - _num(x.get("low"))) / max(_num(x.get("close")), 1e-12) for x in recent]
        avg_range = sum(ranges) / len(ranges)
        price = max(_num(recent[-1].get("close")), 1e-12)
        same_level = abs(h1 - h2) <= avg_range * price
        trough = min(_num(x.get("low")) for x in recent[a + 1 : b]) if b > a + 1 else 1e99
        real_trough = trough <= higher_high * (1 - 2 * avg_range)
        resistance_holds = _num(recent[-1].get("close")) < lower_of_highs
        second = recent[i2]
        bar_range = _num(second.get("high")) - _num(second.get("low"))
        wick_ratio = 0.0 if bar_range == 0 else (_num(second.get("high")) - _num(second.get("close"))) / bar_range
        rejection = wick_ratio >= 0.40
        if same_level and real_trough and resistance_holds and rejection:
            return {"name": "double_top", "anchor": lower_of_highs, "anchor_type": "below"}
        return None
    except Exception:
        return None


def quality_patterns_for_signal(sig: Dict[str, Any], bars: Iterable[Dict[str, Any]], data: Dict[str, Any]) -> List[Dict[str, Any]]:
    ema20 = _num(data.get("ema20_1h") or data.get("ema20_entry") or data.get("ema20"))
    direction = sig.get("direction")
    found: List[Dict[str, Any]] = []
    staircase = detect_staircase(bars, ema20, str(direction or "long"))
    if staircase:
        found.append(staircase)
    if direction == "long":
        double_bottom = detect_double_bottom(bars, ema20)
        if double_bottom:
            found.append(double_bottom)
    elif direction == "short":
        double_top = detect_double_top(bars, ema20)
        if double_top:
            found.append(double_top)
    return found


def apply_pattern_to_state(state: Dict[str, Any], pattern: Dict[str, Any] | List[Dict[str, Any]] | None) -> Dict[str, Any]:
    patterns = pattern if isinstance(pattern, list) else ([pattern] if pattern else [])
    patterns = [p for p in patterns if isinstance(p, dict) and p.get("name")]
    if not patterns:
        return state
    state["quality_pattern"] = "+".join(str(p["name"]) for p in patterns)
    state["pattern_anchors"] = {str(p["name"]): {"anchor": p.get("anchor"), "anchor_type": p.get("anchor_type")} for p in patterns}
    # Compatibility for older single-anchor code and easier manual inspection.
    first = patterns[0]
    state["pattern_anchor"] = first.get("anchor")
    state["pattern_anchor_type"] = first.get("anchor_type")
    state["tp1_full_close"] = True
    return state


def check_degraded(current_price: float, state: Dict[str, Any], data: Dict[str, Any] | None = None) -> bool:
    """Return True when the stored quality pattern is still intact."""
    pattern = str(state.get("quality_pattern") or "")
    if not pattern:
        return True
    data = data or {}
    anchors = state.get("pattern_anchors") or {}
    if isinstance(anchors, str):
        try:
            anchors = json.loads(anchors)
        except Exception:
            anchors = {}
    price = _num(current_price)
    for pat in pattern.split("+"):
        info = anchors.get(pat) if isinstance(anchors, dict) else None
        if pat == "staircase":
            ema20 = _num(data.get("ema20_1h") or data.get("ema20_entry") or data.get("ema20") or (info or {}).get("anchor"))
            pos = state.get("position")
            if ema20 > 0 and ((pos == "short" and price < ema20 * 1.002) or (pos != "short" and price > ema20 * 0.998)):
                return True
        elif pat == "double_bottom":
            anchor = _num((info or {}).get("anchor") or state.get("pattern_anchor"))
            if anchor > 0 and price > anchor * 0.998:
                return True
        elif pat == "double_top":
            anchor = _num((info or {}).get("anchor") or state.get("pattern_anchor"))
            if anchor > 0 and price < anchor * 1.002:
                return True
    return False
