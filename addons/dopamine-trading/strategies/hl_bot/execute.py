#!/usr/bin/env python3
"""HL bot executor (v23-compatible command surface).

Default is safe/dry-run. Live order placement is intentionally gated behind:
  HL_BOT_LIVE_TRADING_ENABLED=1, --confirm-live, live_trading_enabled=true,
  and dry_run=false.
It requires the bundled Dopamine Hyperliquid signing backend. State/SL/TP
management works locally so the scanner can be exercised safely first.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional
from urllib import request, error
from patterns import apply_pattern_to_state

ROOT = Path(__file__).resolve().parent
STATE_DIR = ROOT / "state"
LOG_DIR = ROOT / "logs"
for d in (STATE_DIR, LOG_DIR):
    d.mkdir(parents=True, exist_ok=True)

INFO_URL = os.environ.get("HL_INFO_URL", "https://api.hyperliquid.xyz/info")


def load_dotenv_file(path: Path) -> None:
    """Tiny dotenv loader; never logs values."""
    try:
        lines = path.read_text().splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        os.environ.setdefault(k, v)


load_dotenv_file(ROOT / ".env")


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


def log(msg: str) -> None:
    line = f"{utcnow()} {msg}"
    print(line)
    with (LOG_DIR / "hl_bot.log").open("a") as f:
        f.write(line + "\n")


def load_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default
    except json.JSONDecodeError:
        return default


def save_json(path: Path, data: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
    tmp.replace(path)


def config() -> Dict[str, Any]:
    return load_json(ROOT / "config" / "default_config.json", {})


def default_leverage() -> int:
    try:
        return int(config().get("risk", {}).get("default_leverage", 3))
    except Exception:
        return 3


def post_info(payload: Dict[str, Any], timeout: int = 12) -> Any:
    body = json.dumps(payload).encode()
    req = request.Request(INFO_URL, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with request.urlopen(req, timeout=timeout) as resp:  # nosec - fixed public endpoint
        return json.loads(resp.read().decode())


def all_mids() -> Dict[str, float]:
    data = post_info({"type": "allMids"})
    return {k.upper(): float(v) for k, v in data.items()}


def state_path(sym: str) -> Path:
    return STATE_DIR / f"state_{sym.upper()}.json"


def cooldown_path(sym: str) -> Path:
    return STATE_DIR / f"cooldown_{sym.upper()}.json"


def daily_pnl_path() -> Path:
    return ROOT / "daily_pnl.json"


def performance_log_path() -> Path:
    return ROOT / "logs" / "performance.csv"


def append_performance(row: Dict[str, Any]) -> None:
    path = performance_log_path()
    fields = [
        "event", "time", "symbol", "side", "signal_kind", "tier", "entry", "exit",
        "sl", "tp1", "tp2", "size", "pnl_pct", "rr", "reason", "live", "opened_at", "closed_at"
    ]
    exists = path.exists() and path.stat().st_size > 0
    with path.open("a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        if not exists:
            w.writeheader()
        w.writerow({k: row.get(k, "") for k in fields})


def latest_close_fill_for_symbol(address: str, sym: str) -> Optional[Dict[str, Any]]:
    """Return the latest exchange close fill group for a symbol, if available.

    Reconcile can discover that an exchange-native TP/SL closed a position before
    the local scanner saw the trigger. Without this lookup the bot removes stale
    state and the CSV silently misses the loss/win. Hyperliquid may split one
    close into several fills with the same hash/time; aggregate those into one
    effective close price.
    """
    try:
        fills = post_info({"type": "userFills", "user": address})
    except Exception:
        return None
    if not isinstance(fills, list):
        return None
    closes = [
        f for f in fills
        if str(f.get("coin", "")).upper() == sym.upper()
        and str(f.get("dir", "")).startswith("Close")
    ]
    if not closes:
        return None
    latest_time = max(int(f.get("time") or 0) for f in closes)
    latest_hashes = {f.get("hash") for f in closes if int(f.get("time") or 0) == latest_time and f.get("hash")}
    if latest_hashes:
        group = [f for f in closes if f.get("hash") in latest_hashes]
    else:
        group = [f for f in closes if int(f.get("time") or 0) == latest_time]
    total_sz = 0.0
    weighted_px = 0.0
    closed_pnl = 0.0
    fees = 0.0
    for f in group:
        try:
            sz = abs(float(f.get("sz") or 0))
            px = float(f.get("px") or 0)
            total_sz += sz
            weighted_px += sz * px
            closed_pnl += float(f.get("closedPnl") or 0)
            fees += float(f.get("fee") or 0)
        except Exception:
            continue
    if total_sz <= 0 or weighted_px <= 0:
        return None
    return {
        "price": weighted_px / total_sz,
        "closed_pnl": closed_pnl,
        "fees": fees,
        "time": latest_time,
        "fills": len(group),
    }


def log_exchange_closed_state(sym: str, st: Dict[str, Any], address: str) -> None:
    entry = float(st.get("entry", 0) or 0)
    pos = st.get("position", "long")
    fill = latest_close_fill_for_symbol(address, sym)
    price = float(fill.get("price")) if fill else None
    if price is None:
        try:
            price = float(all_mids().get(sym.upper()) or 0)
        except Exception:
            price = None
    pnl_pct = ""
    rr = ""
    if price and entry:
        pnl_pct = side_sign(pos) * (price - entry) / entry * 100.0
        try:
            sl0 = float(st.get("sl_price") or 0)
            risk = abs(entry - sl0)
            if risk > 0:
                rr = side_sign(pos) * (price - entry) / risk
        except Exception:
            rr = ""
    append_performance({
        "event": "close", "time": utcnow(), "symbol": sym, "side": pos,
        "signal_kind": st.get("signal_kind"), "tier": st.get("signal_tier"),
        "entry": entry, "exit": price or "", "sl": st.get("sl_price"),
        "tp1": st.get("tp1_price"), "tp2": st.get("tp2_price"),
        "size": st.get("size"), "pnl_pct": pnl_pct, "rr": rr,
        "reason": "EXCHANGE_CLOSED", "live": True,
        "opened_at": st.get("opened_at"), "closed_at": utcnow(),
    })
    pnl_note = f" pnl_pct={float(pnl_pct):.4f}" if pnl_pct != "" else ""
    fill_note = f" fill_pnl={fill.get('closed_pnl'):.4f} fees={fill.get('fees'):.4f}" if fill else ""
    log(f"EXCHANGE_CLOSED_LOGGED {sym} price={price}{pnl_note}{fill_note}")


def daily_pnl() -> Dict[str, Any]:
    today = datetime.now(timezone.utc).date().isoformat()
    d = load_json(daily_pnl_path(), {"date": today, "realized_pnl_pct": 0.0, "realized_usdc": 0.0})
    if d.get("date") != today:
        d = {"date": today, "realized_pnl_pct": 0.0, "realized_usdc": 0.0}
        save_json(daily_pnl_path(), d)
    return d


def is_live(args: argparse.Namespace) -> bool:
    cfg = config()
    return bool(
        args.confirm_live
        and os.environ.get("HL_BOT_LIVE_TRADING_ENABLED") == "1"
        and cfg.get("live_trading_enabled")
        and not cfg.get("dry_run", True)
    )




def notify_user(text: str) -> None:
    try:
        subprocess.run(["node", str(ROOT / "scripts" / "notify_telegram.js"), text], cwd=ROOT, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass

def live_bridge(args_list: list[str]) -> Optional[Dict[str, Any]]:
    cmd = ["node", str(ROOT / "scripts" / "live_order.js"), *args_list]
    res = subprocess.run(cmd, cwd=ROOT, text=True, capture_output=True, timeout=90)
    if res.returncode != 0:
        log(f"LIVE_ERROR {res.stderr.strip() or res.stdout.strip()}")
        return None
    try:
        data = json.loads(res.stdout)
    except Exception:
        data = {"ok": True, "raw": res.stdout.strip()}
    log(f"LIVE_OK {data.get('action')} {data.get('symbol')} oid={data.get('entryOid') or data.get('oid')}")
    return data


def replace_exchange_sl_if_live(sym: str, st: Dict[str, Any], pos: str) -> None:
    if not st.get("live") or not st.get("coin_size") or not st.get("sl_price"):
        return
    old_sl = next((o for o in st.get("protective_orders", []) if o.get("kind") == "sl" and o.get("oid")), None)
    args = [
        "--action", "replace-sl", "--symbol", sym, "--side", pos,
        "--sz", str(st.get("coin_size")), "--sl", str(st.get("sl_price")),
    ]
    if old_sl:
        args += ["--old-oid", str(old_sl.get("oid"))]
    live = live_bridge(args)
    if live and live.get("ok"):
        st["protective_orders"] = [o for o in st.get("protective_orders", []) if o.get("kind") != "sl"]
        st["protective_orders"].insert(0, {"kind": "sl", "oid": live.get("oid"), "triggerPx": live.get("triggerPx"), "sz": live.get("sz")})
        log(f"EXCHANGE_SL_REPLACED {sym} old={old_sl.get('oid') if old_sl else None} new={live.get('oid')} sl={st.get('sl_price')}")
    else:
        log(f"EXCHANGE_SL_REPLACE_FAILED {sym} sl={st.get('sl_price')}")


def require_symbol(args: argparse.Namespace) -> str:
    if not args.symbol:
        raise SystemExit("--symbol is required for this action")
    return args.symbol.upper().replace("USDT", "").replace("USD", "")


def side_sign(pos: str) -> int:
    return 1 if pos.lower() == "long" else -1


def compute_tp1(entry: float, tp2: float, position: str) -> float:
    # execute.py contract: --tp is TP2. TP1 is 1R halfway to TP2 when TP2 is 2R.
    return entry + (tp2 - entry) / 2.0


def open_position(args: argparse.Namespace, position: str) -> None:
    sym = require_symbol(args)
    if args.price is None or args.sl is None or args.tp is None:
        raise SystemExit("--price --sl --tp are required for long/short")
    entry = float(args.price)
    sl = float(args.sl)
    tp2 = float(args.tp)
    tp3 = float(args.tp3) if args.tp3 is not None else None
    tp1_pct = float(args.tp1_pct) if args.tp1_pct is not None else 25.0
    st = float(args.st) if args.st is not None else sl
    ema50 = float(args.ema50) if args.ema50 is not None else None
    size = float(args.size_usdc or args.usdc or 0.0)
    if size <= 0:
        size = 20.0
    pattern_anchors = {}
    if getattr(args, "pattern_anchors", None):
        try:
            pattern_anchors = json.loads(args.pattern_anchors)
        except Exception:
            pattern_anchors = {}
    elif getattr(args, "pattern_anchor", None) is not None and getattr(args, "quality_pattern", None):
        pattern_anchors = {str(args.quality_pattern).split("+")[0]: {"anchor": args.pattern_anchor, "anchor_type": args.pattern_anchor_type}}
    state = {
        "symbol": sym,
        "position": position,
        "entry": entry,
        "sl_price": sl,
        "st_price": st,
        "ema50_at_entry": ema50,
        "tp1_price": compute_tp1(entry, tp2, position),
        "tp2_price": tp2,
        "tp3_price": tp3,
        "tp1_close_pct": tp1_pct,
        "size": size,
        "signal_tier": args.signal_tier,
        "signal_kind": args.signal_kind,
        "quality_pattern": args.quality_pattern,
        "pattern_anchors": pattern_anchors,
        "pattern_anchor": args.pattern_anchor,
        "pattern_anchor_type": args.pattern_anchor_type,
        "tp1_full_close": bool(args.tp1_full),
        "above_ema20_since_entry": False,
        "tp1_hit": False,
        "tp2_hit": False,
        "opened_at": utcnow(),
        "updated_at": utcnow(),
        "dry_run": not is_live(args),
        "last_action": "open_" + position,
    }
    if args.quality_pattern and pattern_anchors:
        state = apply_pattern_to_state(state, [dict({"name": k}, **(v or {})) for k, v in pattern_anchors.items()])
    if is_live(args):
        bridge_args = [
            "--action", "open", "--symbol", sym, "--side", position,
            "--usd", str(size), "--entry", str(entry), "--sl", str(sl), "--tp", str(tp2), "--tp1-pct", str(tp1_pct), "--leverage", str(default_leverage()),
        ]
        if tp3 is not None:
            bridge_args.extend(["--tp3", str(tp3)])
        if args.tp1_full:
            bridge_args.append("--tp1-full")
        live = live_bridge(bridge_args)
        if live and live.get("ok"):
            state["live"] = True
            state["coin_size"] = live.get("sz")
            state["entry_oid"] = live.get("entryOid")
            state["protective_orders"] = live.get("protective", [])
            tier_line = f"\nTier: {args.signal_tier}" if args.signal_tier else ""
            kind_line = f"\nSignal: {args.signal_kind}" if args.signal_kind else ""
            pattern_line = f"\nPattern: {args.quality_pattern} → TP1 full close" if args.quality_pattern else ""
            tp3_line = f"\nTP3: {tp3}" if tp3 is not None else ""
            notify_user(f"🚨 HL bot executed {position.upper()} {sym}{tier_line}{kind_line}{pattern_line}\nEntry: {entry}\nSL: {sl}\nTP1: {state.get('tp1_price')} ({tp1_pct:.0f}%)\nTP2: {tp2}{tp3_line}\nSize: {size} USDC\nEntry oid: {live.get('entryOid')}")
        else:
            state["live_error_at"] = utcnow()
            failed_path = STATE / f"failed_open_{sym}_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
            save_json(failed_path, state)
            notify_user(f"⚠️ HL bot live open failed {sym} {position.upper()} — no local open state kept. Check exchange/reconcile. Entry: {entry} Size: {size} USDC")
            raise SystemExit("live order failed; failed-open snapshot saved; no local open state kept")
        save_json(state_path(sym), state)
        append_performance({
            "event": "open", "time": utcnow(), "symbol": sym, "side": position,
            "signal_kind": args.signal_kind, "tier": args.signal_tier, "entry": entry,
            "sl": sl, "tp1": state.get("tp1_price"), "tp2": tp2, "size": size,
            "live": is_live(args), "opened_at": state.get("opened_at"),
        })
    else:
        save_json(state_path(sym), state)
        append_performance({
            "event": "open", "time": utcnow(), "symbol": sym, "side": position,
            "signal_kind": args.signal_kind, "tier": args.signal_tier, "entry": entry,
            "sl": sl, "tp1": state.get("tp1_price"), "tp2": tp2, "size": size,
            "live": is_live(args), "opened_at": state.get("opened_at"),
        })
        log(f"DRY_RUN open {position} {sym} entry={entry} sl={sl} tp2={tp2} size_usdc={size}")


def close_position(args: argparse.Namespace, reason: str = "manual") -> None:
    sym = require_symbol(args)
    path = state_path(sym)
    st = load_json(path, None)
    price = float(args.price) if args.price is not None else None
    if not st:
        log(f"CLOSE_NO_STATE {sym}")
        return
    entry = float(st.get("entry", 0))
    pos = st.get("position", "long")
    pnl_pct = 0.0 if not price or not entry else side_sign(pos) * (price - entry) / entry * 100.0
    cd = {
        "symbol": sym,
        "closed_at": utcnow(),
        "close_reason": reason,
        "reason": reason,
        "position": pos,
        "price": price,
        "pnl_pct": pnl_pct,
        "tp1_hit": bool(st.get("tp1_hit")),
        "tp2_hit": bool(st.get("tp2_hit")),
    }
    if is_live(args) and st.get("coin_size"):
        live = live_bridge([
            "--action", "close", "--symbol", sym, "--side", pos,
            "--sz", str(st.get("coin_size")),
        ])
        if live and live.get("ok"):
            cd["live_close_oid"] = live.get("oid")
            notify_user(f"✅ HL bot closed {sym} {pos.upper()}\nReason: {reason}\nPrice: {price}\nPnL: {pnl_pct:.4f}%\nClose oid: {live.get('oid')}")
        else:
            log(f"LIVE_CLOSE_FAILED_KEEP_STATE {sym}")
            st["live_close_error_at"] = utcnow()
            save_json(path, st)
            raise SystemExit("live close failed; state kept")
    rr = ""
    try:
        sl0 = float(st.get("sl_price") or 0)
        risk = abs(entry - sl0)
        if risk > 0 and price:
            rr = side_sign(pos) * (price - entry) / risk
    except Exception:
        rr = ""
    append_performance({
        "event": "close", "time": utcnow(), "symbol": sym, "side": pos,
        "signal_kind": st.get("signal_kind"), "tier": st.get("signal_tier"),
        "entry": entry, "exit": price, "sl": st.get("sl_price"), "tp1": st.get("tp1_price"),
        "tp2": st.get("tp2_price"), "size": st.get("size"), "pnl_pct": pnl_pct,
        "rr": rr, "reason": reason, "live": is_live(args),
        "opened_at": st.get("opened_at"), "closed_at": cd.get("closed_at"),
    })
    save_json(cooldown_path(sym), cd)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    log(f"CLOSE {sym} reason={reason} price={price} pnl_pct={pnl_pct:.4f} live={is_live(args)}")


def check_sl_tp(args: argparse.Namespace) -> None:
    sym = require_symbol(args)
    st = load_json(state_path(sym), None)
    if not st:
        log(f"CHECK_NO_STATE {sym}")
        return
    if args.price is None:
        mids = all_mids()
        price = float(mids[sym])
    else:
        price = float(args.price)
    pos = st.get("position", "long")
    entry = float(st["entry"])
    sign = side_sign(pos)
    pnl = sign * (price - entry) / entry
    sl = float(st["sl_price"])
    tp1 = float(st["tp1_price"])
    tp2 = float(st["tp2_price"])
    tp3 = float(st.get("tp3_price") or 0)
    st_price = float(args.st) if args.st is not None else float(st.get("st_price", sl))

    # Software SL: 1H SuperTrend. Exchange SL is only the deeper backstop.
    if (pos == "long" and price <= st_price) or (pos == "short" and price >= st_price):
        args.price = price
        close_position(args, "ST_SOFTWARE_SL")
        return

    # Exchange/software SL.
    if (pos == "long" and price <= sl) or (pos == "short" and price >= sl):
        args.price = price
        close_position(args, "SL")
        return

    # Profit lock: do not tighten/lock SL until the trade is at least +1% in profit.
    profit_lock_min_pct = float(CFG.get("risk", {}).get("profit_lock_min_pct", 0.01) or 0.01)
    new_sl = sl
    if pnl >= 0.025:
        new_sl = entry * (1 + sign * 0.012)
    elif pnl >= 0.018:
        new_sl = entry * (1 + sign * 0.006)
    elif pnl >= profit_lock_min_pct:
        new_sl = entry
    if (pos == "long" and new_sl > sl) or (pos == "short" and new_sl < sl):
        st["sl_price"] = new_sl
        st["last_action"] = "step_lock_sl"
        replace_exchange_sl_if_live(sym, st, pos)
        log(f"STEP_LOCK {sym} sl {sl} -> {new_sl} pnl={pnl*100:.3f}%")
        notify_user(f"🛡️ HL bot moved SL {sym} {pos.upper()}\nOld SL: {sl}\nNew SL: {new_sl}\nPnL: {pnl*100:.3f}%")

    # TP1 / TP2 handling.
    if not st.get("tp1_hit") and ((pos == "long" and price >= tp1) or (pos == "short" and price <= tp1)):
        if st.get("tp1_full_close"):
            st["tp1_hit"] = True
            st["tp1_bank_pct"] = 100
            args.price = price
            close_position(args, "TP1_FULL_PATTERN")
            return
        st["tp1_hit"] = True
        st["tp1_bank_pct"] = float(st.get("tp1_close_pct") or 25)
        old_sl = float(st.get("sl_price", sl))
        be_sl = entry
        st["sl_price"] = max(old_sl, be_sl) if pos == "long" else min(old_sl, be_sl)
        st["last_action"] = "tp1_hit_sl_to_be"
        if float(st["sl_price"]) != old_sl:
            replace_exchange_sl_if_live(sym, st, pos)
        log(f"TP1_HIT {sym} price={price} bank_pct={st['tp1_bank_pct']} sl_to_be={entry}")
        notify_user(f"🎯 HL bot TP1 hit {sym} {pos.upper()}\nPrice: {price}\nSL moved to: {st['sl_price']}\nEntry: {entry}")
    if not st.get("tp2_hit") and ((pos == "long" and price >= tp2) or (pos == "short" and price <= tp2)):
        st["tp2_hit"] = True
        st["tp2_bank_pct"] = 50
        if tp3 > 0:
            st["last_action"] = "tp2_hit_wait_tp3"
            st["updated_at"] = utcnow()
            save_json(state_path(sym), st)
            notify_user(f"🎯 HL bot TP2 hit {sym} {pos.upper()}\nPrice: {price}\nWaiting for TP3: {tp3}")
            return
        args.price = price
        close_position(args, "TP2")
        return
    if tp3 > 0 and st.get("tp2_hit") and not st.get("tp3_hit") and ((pos == "long" and price >= tp3) or (pos == "short" and price <= tp3)):
        st["tp3_hit"] = True
        args.price = price
        close_position(args, "TP3")
        return

    # ST trail tighter only, and mirror the tighter level to exchange SL.
    # Guard: never move a long SL above/equal current price, or a short SL below/equal current price.
    old_st = float(st.get("st_price", st_price))
    old_sl = float(st.get("sl_price", sl))
    st_tightened = (pos == "long" and st_price > old_st) or (pos == "short" and st_price < old_st)
    st_protective = (pos == "long" and old_sl < st_price < price) or (pos == "short" and price < st_price < old_sl)
    profit_lock_allowed = pnl >= profit_lock_min_pct
    if st_tightened:
        if not profit_lock_allowed:
            st["last_action"] = "trail_st_ignored_before_profit_lock"
            log(f"ST_TRAIL_IGNORED_BEFORE_LOCK {sym} {old_st} -> {st_price} pnl={pnl*100:.3f}% min={profit_lock_min_pct*100:.3f}%")
        elif st_protective:
            st["st_price"] = st_price
            st["sl_price"] = st_price
            replace_exchange_sl_if_live(sym, st, pos)
            st["last_action"] = "trail_st"
            log(f"ST_TRAIL {sym} {old_st} -> {st_price} sl {old_sl} -> {st.get('sl_price')}")
        else:
            st["st_price"] = st_price
            st["last_action"] = "trail_st_ignored_not_protective"
            log(f"ST_TRAIL_IGNORED {sym} {old_st} -> {st_price} price={price} sl={old_sl}")

    st["updated_at"] = utcnow()
    save_json(state_path(sym), st)
    log(f"CHECK_OK {sym} price={price} pnl={pnl*100:.3f}%")



def refresh_funding(args: argparse.Namespace) -> None:
    meta = post_info({"type": "metaAndAssetCtxs"})
    universe = meta[0].get("universe", []) if isinstance(meta, list) else meta.get("universe", [])
    ctxs = meta[1] if isinstance(meta, list) and len(meta) > 1 else []
    funding = {}
    for i, u in enumerate(universe):
        coin = str(u.get("name") or u.get("coin") or "").upper()
        if not coin or u.get("isDelisted"):
            continue
        ctx = ctxs[i] if i < len(ctxs) and isinstance(ctxs[i], dict) else {}
        try:
            funding[coin] = float(ctx.get("funding") or 0)
        except Exception:
            funding[coin] = 0.0
    out = {"generated_at": utcnow(), "source": "hyperliquid_metaAndAssetCtxs", "funding": funding}
    save_json(STATE_DIR / "funding_cache.json", out)
    log(f"FUNDING_REFRESH_OK coins={len(funding)}")
    print(json.dumps(out, indent=2, sort_keys=True))

def reconcile(args: argparse.Namespace) -> None:
    # Lightweight safe reconcile: keeps daily PnL fresh. If address is configured, fetches clearinghouse state for visibility.
    daily_pnl()
    address = os.environ.get("HYPERLIQUID_ADDRESS") or os.environ.get("HL_ADDRESS")
    if address:
        try:
            ch = post_info({"type": "clearinghouseState", "user": address})
            live_positions = {}
            for ap in ch.get("assetPositions", []):
                p = ap.get("position") or {}
                coin = (p.get("coin") or "").upper()
                try:
                    szi = float(p.get("szi") or 0)
                except Exception:
                    szi = 0.0
                if coin and abs(szi) > 0:
                    live_positions[coin] = "long" if szi > 0 else "short"
            open_coins = set(live_positions.keys())
            removed = []
            mismatched = []
            for sp in list(STATE_DIR.glob("state_*.json")):
                sym = sp.stem.replace("state_", "").upper()
                if sym not in open_coins:
                    stale_state = load_json(sp, {})
                    if stale_state:
                        log_exchange_closed_state(sym, stale_state, address)
                    try:
                        sp.unlink()
                        removed.append(sym)
                    except FileNotFoundError:
                        pass
                    continue
                local_state = load_json(sp, {}) or {}
                local_side = str(local_state.get("position") or "").lower()
                live_side = live_positions.get(sym)
                if local_side in ("long", "short") and live_side and local_side != live_side:
                    quarantine = STATE_DIR / f"mismatch_{sym}_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
                    local_state["quarantined_at"] = utcnow()
                    local_state["quarantine_reason"] = f"live side mismatch: local={local_side} exchange={live_side}"
                    local_state["exchange_side_at_quarantine"] = live_side
                    save_json(quarantine, local_state)
                    try:
                        sp.unlink()
                    except FileNotFoundError:
                        pass
                    mismatched.append(f"{sym}:{local_side}->{live_side}")
            log(f"RECONCILE_OK exchange_open={sorted(c for c in open_coins if c)} local={len(list(STATE_DIR.glob('state_*.json')))} removed_stale={removed} quarantined_mismatch={mismatched}")
            return
        except Exception as e:
            log(f"RECONCILE_WARN clearinghouse_fetch_failed={type(e).__name__}: {e}")
    log(f"RECONCILE_OK local_only={len(list(STATE_DIR.glob('state_*.json')))}")


def status(args: argparse.Namespace) -> None:
    sym = args.symbol.upper() if args.symbol else None
    files = [state_path(sym)] if sym else sorted(STATE_DIR.glob("state_*.json"))
    for p in files:
        if p.exists():
            print(json.dumps(load_json(p, {}), indent=2, sort_keys=True))
    if not any(p.exists() for p in files):
        print("no local state")


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--symbol")
    p.add_argument("--action", required=True, choices=["long", "short", "close", "check_sl_tp", "status", "reconcile", "refresh_funding"])
    p.add_argument("--price", type=float)
    p.add_argument("--sl", type=float)
    p.add_argument("--tp", type=float)
    p.add_argument("--tp3", type=float)
    p.add_argument("--tp1-pct", dest="tp1_pct", type=float)
    p.add_argument("--ema50", type=float)
    p.add_argument("--st", type=float)
    p.add_argument("--size-usdc", "--size_usdc", dest="size_usdc", type=float)
    p.add_argument("--usdc", type=float)
    p.add_argument("--confirm-live", action="store_true")
    p.add_argument("--reason", default="manual")
    p.add_argument("--signal-tier", dest="signal_tier")
    p.add_argument("--signal-kind", dest="signal_kind")
    p.add_argument("--quality-pattern", dest="quality_pattern")
    p.add_argument("--pattern-anchor", dest="pattern_anchor", type=float)
    p.add_argument("--pattern-anchor-type", dest="pattern_anchor_type")
    p.add_argument("--pattern-anchors", dest="pattern_anchors")
    p.add_argument("--tp1-full", dest="tp1_full", action="store_true")
    args = p.parse_args()

    if args.action == "long":
        open_position(args, "long")
    elif args.action == "short":
        open_position(args, "short")
    elif args.action == "close":
        close_position(args, args.reason)
    elif args.action == "check_sl_tp":
        check_sl_tp(args)
    elif args.action == "reconcile":
        reconcile(args)
    elif args.action == "refresh_funding":
        refresh_funding(args)
    elif args.action == "status":
        status(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
