#!/usr/bin/env python3
"""One deterministic hl_bot scan pass.

Input: config/mcp_snapshot.json (or mcp_snapshot.json) with per-symbol TradingView data.
The snapshot keeps LLM/OpenClaw out of recurring loops while still implementing the v23 gates.
"""
from __future__ import annotations

import json, os, subprocess, sys, math, time
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib import request
from typing import Any, Dict, List, Optional
try:
    from zoneinfo import ZoneInfo
except Exception:
    ZoneInfo = None

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from patterns import check_degraded, quality_patterns_for_signal
STATE = ROOT / "state"
LOGS = ROOT / "logs"
REPORTS = ROOT / "reports"
for d in (STATE, LOGS, REPORTS): d.mkdir(parents=True, exist_ok=True)
if (ROOT / "STOP").exists():
    print(f"{datetime.now(timezone.utc).isoformat()} STOP_FILE_PRESENT hl_bot_once skipped")
    raise SystemExit(0)
EXEC = [sys.executable, str(ROOT / "execute.py")]
INFO_URL = os.environ.get("HL_INFO_URL", "https://api.hyperliquid.xyz/info")
MAX_OPEN = 7
MAX_DIR = 3


def now(): return datetime.now(timezone.utc)
def iso(): return now().isoformat()

def log(msg):
    line=f"{iso()} {msg}"
    print(line)
    with (LOGS/'hl_bot.log').open('a') as f: f.write(line+'\n')

def load(path, default):
    try: return json.loads(Path(path).read_text())
    except Exception: return default

CFG = load(ROOT/'config'/'default_config.json', {})
GLOBAL_SNAP = {}

def to_float(v, default=0.0):
    """Parse TV/JSON numeric fields, including strings like '64,356.6'."""
    try:
        if v is None or v == '':
            return default
        if isinstance(v, (int, float)):
            return float(v)
        txt=str(v).strip().replace(',', '')
        if txt.endswith('%'):
            txt=txt[:-1]
        return float(txt)
    except Exception:
        return default

def data_num(data, *keys, default=0.0):
    for key in keys:
        if not key:
            continue
        if key in data:
            val=to_float(data.get(key), None)
            if val is not None:
                return val
        for raw_key in ('raw_entry','raw_1h','raw_2h','raw_4h','raw_15m'):
            raw=data.get(raw_key) or {}
            if key in raw:
                val=to_float(raw.get(key), None)
                if val is not None:
                    return val
    return default

def cfg_max_open():
    try: return int(CFG.get('max_open', MAX_OPEN))
    except Exception: return MAX_OPEN

def cfg_max_dir(direction):
    try:
        cap=CFG.get('directional_cap', {}) or {}
        return int(cap.get(direction, MAX_DIR))
    except Exception:
        return MAX_DIR

def cluster_cap_block(sym):
    cfg=(CFG.get('filters', {}) or {}).get('cluster_cap', {}) or {}
    if not cfg.get('enabled', True): return False
    anchors={str(x).upper() for x in cfg.get('anchors', ['BTC','ETH'])}
    limit=int(cfg.get('max_open_alts_without_anchor', 2))
    open_syms=[]
    for st in open_states():
        s=str(st.get('symbol') or '').upper()
        if s: open_syms.append(s)
    if any(s in anchors for s in open_syms): return False
    if str(sym).upper() in anchors: return False
    alt_count=sum(1 for s in open_syms if s not in anchors)
    return alt_count >= limit

def sideways_filters():
    return CFG.get('filters', {}).get('sideways', {}) or {}

def sideways_adx_min():
    f=sideways_filters()
    if not f.get('enabled', True): return 0.0
    try: return float(os.environ.get('HL_BOT_SIDEWAYS_ADX_MIN', f.get('adx_min', 14)))
    except Exception: return 14.0

def range_position(price, data):
    try:
        lo=float(data.get('pdl') or data.get('PDL') or data.get('fib_0') or 0)
        hi=float(data.get('pdh') or data.get('PDH') or data.get('fib_100') or 0)
        px=float(price or 0)
        if lo<=0 or hi<=0 or abs(hi-lo)/max(lo,hi) < 0.005: return None
        a,b=sorted([lo,hi])
        return max(0.0, min(1.0, (px-a)/(b-a)))
    except Exception:
        return None

def is_ema20_pb_signal(sig):
    kind=str(sig.get('kind') or '')
    ma_name=str(sig.get('ma_name') or '').lower()
    signal=str(sig.get('signal') or '')
    return (
        kind in ('ATF_V8_EMA20_PULLBACK', 'ATF_V8_EMA20_PULLBACK_SELL')
        or (kind == 'EMA20_BOUNCE_REGIME' and (ma_name in ('', 'ema20') or 'EMA20' in signal.upper()))
    )

def range_position_block_reason(price, data, sig):
    f=sideways_filters()
    if not f.get('avoid_range_middle', True): return None
    kind=sig.get('kind')
    # v44: EMA20_PB LONG/SHORT does not use range-position gating;
    # 1H SuperTrend + EMA50 trend/regime filters remain responsible.
    if is_ema20_pb_signal(sig):
        return None
    # Tier 1 momentum breakouts override range position.
    try:
        if int(sig.get('tier', 99)) == 1:
            return None
    except Exception:
        pass
    pos=range_position(price, data)
    if pos is None: return None
    direction=sig.get('direction')
    long_max=float(f.get('range_long_max', f.get('range_pos_long_max', 0.45)))
    short_min=float(f.get('range_short_min', f.get('range_pos_short_min', 0.55)))
    # Relax range-position only for the strongest Tier 2 setups. This keeps the
    # anti-chase filter for weaker entries, but lets score-100 T2 structures
    # trade closer to range extremes. Short bottom-chase is still blocked at
    # <=0.10; long top-chase is still blocked at >=0.90.
    try:
        strong_t2 = int(sig.get('tier', 99)) == 2 and float(sig.get('quality_score') or 0) >= float(f.get('t2_relax_min_score', 100))
    except Exception:
        strong_t2 = False
    if strong_t2:
        long_max=float(f.get('t2_score100_long_max', 0.90))
        short_min=float(f.get('t2_score100_short_min', 0.10))
    if direction == 'long' and pos >= long_max:
        return f'range_pos_{pos:.2f}_long_block'
    if direction == 'short' and pos <= short_min:
        return f'range_pos_{pos:.2f}_short_block'
    return None

def load_env_file(path):
    try: lines=Path(path).read_text().splitlines()
    except Exception: return
    for line in lines:
        line=line.strip()
        if not line or line.startswith('#') or '=' not in line: continue
        k,v=line.split('=',1); os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
load_env_file(ROOT/'.env')

def live_enabled():
    cfg=load(ROOT/'config'/'default_config.json', {})
    return bool(cfg.get('live_trading_enabled')) and os.environ.get('HL_BOT_LIVE_TRADING_ENABLED') == '1'

def save(path, data):
    p=Path(path); tmp=p.with_suffix(p.suffix+'.tmp'); tmp.write_text(json.dumps(data,indent=2,sort_keys=True)+'\n'); tmp.replace(p)

def post(payload):
    req=request.Request(INFO_URL, data=json.dumps(payload).encode(), headers={'Content-Type':'application/json'}, method='POST')
    with request.urlopen(req, timeout=15) as resp: return json.loads(resp.read().decode())

def all_mids(): return {k.upper(): float(v) for k,v in post({'type':'allMids'}).items()}

def atomic_save(path, data):
    save(path, data)

def parse_dt(v):
    if not v: return None
    try:
        return datetime.fromisoformat(str(v).replace('Z','+00:00'))
    except Exception:
        return None

def age_seconds(v):
    dt=parse_dt(v)
    if not dt: return None
    if dt.tzinfo is None: dt=dt.replace(tzinfo=timezone.utc)
    return max(0.0, (now()-dt.astimezone(timezone.utc)).total_seconds())

def meta_and_asset_ctxs():
    return post({'type':'metaAndAssetCtxs'})

def refresh_funding_cache(force=False):
    cfg=CFG.get('funding',{}) or {}
    if not cfg.get('enabled', True): return load(STATE/'funding_cache.json', {})
    path=STATE/'funding_cache.json'
    interval=float(cfg.get('refresh_seconds', 300))
    old=load(path,{})
    stale=force or old.get('generated_at') is None or (age_seconds(old.get('generated_at')) or 1e9) > interval
    if not stale: return old
    try:
        meta=meta_and_asset_ctxs()
        universe=meta[0].get('universe',[]) if isinstance(meta,list) else meta.get('universe',[])
        ctxs=meta[1] if isinstance(meta,list) and len(meta)>1 else []
        funding={}
        for i,u in enumerate(universe):
            coin=(u.get('name') or u.get('coin') or '').upper()
            if not coin or u.get('isDelisted'): continue
            ctx=ctxs[i] if i < len(ctxs) and isinstance(ctxs[i],dict) else {}
            try: funding[coin]=float(ctx.get('funding') or 0)
            except Exception: funding[coin]=0.0
        out={'generated_at':iso(),'source':'hyperliquid_metaAndAssetCtxs','funding':funding}
        save(path,out)
        return out
    except Exception as e:
        log(f'FUNDING_CACHE_REFRESH_FAILED {type(e).__name__}: {e}')
        return old

def funding_cache_fresh(cache=None, multiplier=1.0):
    cfg=CFG.get('funding',{}) or {}
    cache=cache if cache is not None else load(STATE/'funding_cache.json', {})
    max_age=float(cfg.get('refresh_seconds',300))*float(multiplier)
    age=age_seconds(cache.get('generated_at'))
    return age is not None and age <= max_age

def funding_rate(sym, cache=None):
    cache=cache if cache is not None else load(STATE/'funding_cache.json', {})
    try: return float((cache.get('funding') or {}).get(sym.upper()) or 0)
    except Exception: return 0.0

def apply_funding_edges(candidates, cache=None):
    cache=cache if cache is not None else load(STATE/'funding_cache.json', {})
    for c in candidates:
        if not isinstance(c, dict):
            continue
        wrapped=isinstance(c.get('signal'), dict)
        sig=c['signal'] if wrapped else c
        sym=(c.get('symbol') if wrapped else None) or sig.get('symbol') or ''
        rate=funding_rate(sym, cache)
        direction=sig.get('direction')
        edge=rate if direction=='short' else -rate if direction=='long' else 0.0
        sig['funding_rate']=rate
        sig['funding_edge']=edge
    return candidates

def snapshot_fresh_for_symbol(sym, data, snap):
    health=CFG.get('scan_health',{}) or CFG.get('scanner',{}).get('scan_health',{}) or {}
    max_age=float(health.get('max_snapshot_age_seconds', 0) or 0)
    if max_age <= 0: return True, None
    stamp=data.get('captured_at') or data.get('generated_at') or snap.get('generated_at')
    age=age_seconds(stamp)
    if age is not None and age > max_age:
        return False, f'stale_snapshot_{int(age)}s'
    return True, None

def symbols():
    p=ROOT/'config'/'symbol_list.json'
    data=load(p, {'symbols':[{'symbol':'BTC'},{'symbol':'ETH'}]})
    max_symbols=int(CFG.get('scanner',{}).get('max_symbols',13))
    out=[]
    for row in data.get('symbols',[])[:max_symbols]:
        s=(row.get('symbol') or row.get('coin') or '').upper().replace('USDT','').replace('USD','')
        if s: out.append(s)
    for s in ['BTC','ETH']:
        if s not in out: out.insert(0,s)
    return out[:max_symbols]

def run_exec(args):
    if live_enabled() and '--confirm-live' not in args:
        args=args+['--confirm-live']
    cmd=EXEC+args
    log('EXEC '+' '.join(cmd))
    return subprocess.run(cmd, cwd=ROOT, text=True, capture_output=True, timeout=60)

def notify_user(text):
    try:
        subprocess.run(['node', str(ROOT / 'scripts' / 'notify_telegram.js'), text], cwd=ROOT, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass

def notify_event(kind, key, text, cooldown_seconds=0):
    """Send compact Telegram events with optional per-event cooldown."""
    p=STATE/f'notify_{kind}_{key}.json'
    if cooldown_seconds:
        old=load(p, None)
        if old:
            try: last=datetime.fromisoformat(old.get('sent_at',''))
            except Exception: last=None
            if last and now()-last < timedelta(seconds=cooldown_seconds):
                return False
    notify_user(text)
    save(p, {'sent_at': iso(), 'kind': kind, 'key': key})
    return True

def open_states():
    vals=[]
    for p in STATE.glob('state_*.json'):
        d=load(p,{})
        if d: vals.append(d)
    return vals

def normalize_coin(sym):
    return str(sym or '').upper().replace('-PERP','').replace('PERP','').replace('USD','').replace('USDT','')

def live_exchange_open_symbols():
    """Return coins with any live Hyperliquid position on the configured wallet.

    This is an entry safety gate only. If the lookup fails we log and let the
    older local-state gates decide, so transient API failures do not halt open
    position management.
    """
    address=os.environ.get('HYPERLIQUID_ADDRESS') or os.environ.get('HL_ADDRESS')
    if not address: return set()
    try:
        ch=post({'type':'clearinghouseState','user':address})
        out=set()
        for ap in ch.get('assetPositions', []) or []:
            p=ap.get('position') or {}
            coin=normalize_coin(p.get('coin'))
            try: szi=float(p.get('szi') or 0)
            except Exception: szi=0.0
            if coin and abs(szi)>0: out.add(coin)
        return out
    except Exception as e:
        log(f'LIVE_POSITION_GATE_WARN clearinghouse_failed={type(e).__name__}: {e}')
        return set()

def external_service_open_symbols():
    """Coins marked open by the Dopamine service.

    The user explicitly does not want hl_bot opening/reversing a coin that is
    already open in the other local trading service. This cross-service read is
    intentionally conservative: any status=open for the same coin blocks new
    hl_bot entries, regardless of side.
    """
    skill_root=os.environ.get('DOPAMINE_TRADING_SKILL_ROOT')
    path=(Path(skill_root) if skill_root else ROOT.parents[1])/'config'/'positions-state.json'
    data=load(path, {})
    out=set()
    for pos in (data.get('positions') or {}).values():
        if not isinstance(pos, dict): continue
        if str(pos.get('status') or '').lower() != 'open': continue
        coin=normalize_coin(pos.get('coin') or pos.get('positionKey'))
        if coin: out.add(coin)
    return out

def is_symbol_open(sym):
    sym=normalize_coin(sym)
    if any(normalize_coin(s.get('symbol'))==sym for s in open_states()): return True
    if sym in external_service_open_symbols(): return True
    if sym in live_exchange_open_symbols(): return True
    return False

def allow_same_coin_reentry():
    return bool(CFG.get('allow_same_coin_reentry', False))

def cooldown_ok(sym, data=None, price=None):
    d=load(STATE/f'cooldown_{sym}.json', None)
    if not d: return True
    try: closed=datetime.fromisoformat(d['closed_at'])
    except Exception: return True
    reason=d.get('close_reason') or d.get('reason')
    pnl=float(d.get('pnl_pct') or 0)
    pos=(d.get('position') or '').lower()
    st4=0.0
    try: st4=float((data or {}).get('st_4h') or (data or {}).get('supertrend_4h') or 0)
    except Exception: st4=0.0
    trend_ok=bool(price and st4 and ((pos=='long' and price>st4) or (pos=='short' and price<st4)))
    filters=CFG.get('filters',{})
    cfg_cd=float(filters.get('cooldown_minutes_after_exit', 60))
    profit_cd=float(filters.get('profit_cooldown_minutes_after_exit', min(15, cfg_cd)))
    sl_trend_cd=float(filters.get('sl_trend_intact_cooldown_minutes_after_exit', cfg_cd))
    tp2_cd=float(filters.get('tp2_cooldown_minutes_after_exit', cfg_cd))
    tp2_path=bool(d.get('tp2_hit')) or reason in ('TP2','TP3')
    if reason=='PROACTIVE_EMA20_PROFIT' and pnl>0 and trend_ok:
        minutes=profit_cd
    elif reason=='SL' and trend_ok:
        minutes=sl_trend_cd
    elif tp2_path:
        minutes=tp2_cd
    else:
        minutes=cfg_cd
    return now()-closed >= timedelta(minutes=minutes)

def daily_ok():
    d=load(ROOT/'daily_pnl.json', {'date': now().date().isoformat(), 'realized_pnl_pct':0})
    if d.get('date') != now().date().isoformat():
        save(ROOT/'daily_pnl.json', {'date': now().date().isoformat(), 'realized_pnl_pct':0.0, 'realized_usdc':0.0}); return True
    stop_pct=float((CFG.get('risk', {}) or {}).get('daily_drawdown_stop_pct', 0.15))
    # daily_pnl realized_pnl_pct is stored in percent units, so 0.15 => -15%.
    return float(d.get('realized_pnl_pct',0)) > -(stop_pct*100.0)

def asia_pause():
    cfg=CFG.get('asia_pause_utc') or CFG.get('filters',{}).get('asia_pause_utc') or {}
    if cfg and not cfg.get('entry_pause', cfg.get('enabled', True)): return False
    start=int(cfg.get('start', cfg.get('start_hour', 0)))
    end=int(cfg.get('end', cfg.get('end_hour', 6)))
    tz=cfg.get('timezone')
    t=now()
    if tz and ZoneInfo:
        try: t=t.astimezone(ZoneInfo(str(tz)))
        except Exception: pass
    h=t.hour
    if start == end: return False
    return (start <= h < end) if start < end else (h >= start or h < end)

def snapshot():
    for p in [ROOT/'mcp_snapshot.json', ROOT/'config'/'mcp_snapshot.json']:
        if p.exists(): return load(p, {'symbols':{}})
    return {'symbols':{}}

def _parse_dt(v):
    if not v: return None
    try:
        return datetime.fromisoformat(str(v).replace('Z', '+00:00'))
    except Exception:
        return None

def cache_is_fresh(path, max_age_seconds):
    d=load(path, None)
    if not d: return None
    ts=_parse_dt(d.get('generated_at') or d.get('updated_at'))
    if not ts or now()-ts > timedelta(seconds=max_age_seconds): return None
    return d

def bar_vol_ok(bars):
    if len(bars)<21: return False
    v=float(bars[-2].get('volume',0)); sma=sum(float(b.get('volume',0)) for b in bars[-21:-2])/19.0
    threshold=float(os.environ.get('HL_BOT_VOLUME_SMA_MULT', str(CFG.get('filters',{}).get('volume_sma_mult', 0.35))))
    return v > threshold*sma if sma>0 else False

def bar_dir_ok(bars, direction):
    if not bars: return False
    b=bars[-1]; return float(b.get('close',0)) > float(b.get('open',0)) if direction=='long' else float(b.get('close',0)) < float(b.get('open',0))

def btc_bullish_current_bar():
    cfg=(CFG.get('filters', {}) or {}).get('btc_short_confirmation', {}) or {}
    if not cfg.get('enabled', False):
        return False
    btc=((GLOBAL_SNAP.get('symbols') or {}).get('BTC') or {})
    bars=btc.get('bars') or btc.get('ohlcv') or []
    if not bars:
        return False
    b=bars[-1]
    try:
        o=to_float(b.get('open'), 0.0); c=to_float(b.get('close'), 0.0)
        min_body=float(cfg.get('min_bull_body_pct', 0.0) or 0.0)
        return bool(o > 0 and c > o and (c-o)/o >= min_body)
    except Exception:
        return False

def previous_bar_touched_ema20(bars, ema20, band=0.002, lookback=2):
    if not bars or not ema20 or ema20 <= 0: return False
    closed=bars[-max(1, int(lookback))-1:-1] if len(bars) > 1 else []
    for b in closed:
        try:
            if float(b.get('low', 0) or 0) <= ema20 * (1 + band):
                return True
        except Exception:
            continue
    return False

def ema20_4h_slope_positive(data):
    raw=data.get('raw_4h') or {}
    try:
        cur=float(data.get('ema20_4h') or raw.get('EMA20') or 0)
        prev=float(raw.get('EMA20 Previous') or raw.get('EMA20 prev') or raw.get('Prev EMA20') or 0)
        return bool(cur and prev and cur > prev)
    except Exception:
        return False

def ema20_4h_slope_negative(data):
    raw=data.get('raw_4h') or {}
    try:
        cur=float(data.get('ema20_4h') or raw.get('EMA20') or 0)
        prev=float(raw.get('EMA20 Previous') or raw.get('EMA20 prev') or raw.get('Prev EMA20') or 0)
        return bool(cur and prev and cur < prev)
    except Exception:
        return False

def atf_v8_long_context(data, price):
    cfg=CFG.get('atf_v8_long_strategy', {}) or {}
    if not cfg.get('enabled', False): return False, ['atf_v8_disabled']
    reasons=[]
    regime=data.get('regime_entry', data.get('regime'))
    try: regime=float(regime)
    except Exception: regime=None
    adx=float(data.get('adx_entry') or data.get('adx_1h') or data.get('adx') or 0)
    st1=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
    ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
    ema200=float(data.get('ema200_entry') or data.get('ema200_1h') or data.get('ema200') or 0)
    st2=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0)
    st4=float(data.get('st_4h') or data.get('supertrend_4h') or 0)
    if regime is None or regime != float(cfg.get('regime', 2)): reasons.append('regime')
    if adx < float(cfg.get('regime_adx_min', 30)): reasons.append('adx30')
    if cfg.get('require_entry_st_bullish', True) and not (st1 and price > st1): reasons.append('st_1h')
    if cfg.get('require_price_above_ema20', True) and not (ema20 and price > ema20): reasons.append('ema20')
    if cfg.get('require_price_above_ema200', True) and not (ema200 and price > ema200): reasons.append('ema200')
    if not (st2 and price > st2): reasons.append('st_2h')
    if cfg.get('use_4h_confirmation', True) and not ((st4 and price > st4) or ema20_4h_slope_positive(data)):
        reasons.append('confirm_4h')
    return not reasons, reasons

def atf_v8_long_signals(sym, data, price, corr):
    cfg=CFG.get('atf_v8_long_strategy', {}) or {}
    if not cfg.get('enabled', False) or not price: return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 3: return []
    ctx_ok, ctx_reasons=atf_v8_long_context(data, price)
    if not ctx_ok:
        return []
    out=[]
    ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
    ema50=float(data.get('ema50_entry') or data.get('ema50_1h') or data.get('ema50') or 0)
    adx=float(data.get('adx_entry') or data.get('adx_1h') or data.get('adx') or 0)
    b=bars[-1]; o=float(b.get('open',0) or 0); c=float(b.get('close', price) or price)
    vol_ok=bar_vol_ok(bars)
    chase=chase_ok(price,bars,adx)
    pull=cfg.get('ema20_pullback', {}) or {}
    if pull.get('enabled', False):
        touched=previous_bar_touched_ema20(bars, ema20, float(pull.get('touch_band_pct',0.002)), int(pull.get('touch_lookback_bars',2)))
        if (touched and c > o and adx >= float(pull.get('adx_min',20)) and chase and (vol_ok or not pull.get('require_volume', True))):
            out.append({'signal':'ATF_V8 EMA20_PULLBACK BUY','direction':'long','tier':2,'vol_required':bool(pull.get('require_volume', True)),'kind':'ATF_V8_EMA20_PULLBACK','quality_score':100,'quality_reasons':['regime2','adx30','st_1h','st_2h','ema20_touch','volume','chase_ok'],'size_usdc':float(cfg.get('base_size_usdc',80))})
    ema200_cfg=cfg.get('ema200_buy', {}) or {}
    signals=' '.join((x.get('signal') or x.get('name') or '') for x in data.get('signals', []))
    has_ema200_buy='EMA200 BUY' in signals.upper()
    if ema200_cfg.get('enabled', False) and (has_ema200_buy or not ema200_cfg.get('require_signal', True)):
        if ((not ema200_cfg.get('require_price_above_ema50', True) or (ema50 and price > ema50)) and c > o and chase and (vol_ok or not ema200_cfg.get('require_volume', True))):
            out.append({'signal':'ATF_V8 EMA200 BUY','direction':'long','tier':2,'vol_required':bool(ema200_cfg.get('require_volume', True)),'kind':'ATF_V8_EMA200_BUY','quality_score':100,'quality_reasons':['regime2','adx30','st_1h','st_2h','ema200_buy','volume','chase_ok'],'size_usdc':float(cfg.get('base_size_usdc',80))})
    return out

def previous_bar_touched_ema20_short(bars, ema20, band=0.005, lookback=2):
    if not bars or not ema20 or ema20 <= 0: return False
    closed=bars[-max(1, int(lookback))-1:-1] if len(bars) > 1 else []
    for b in closed:
        try:
            if float(b.get('high', 0) or 0) >= ema20 * (1 - band):
                return True
        except Exception:
            continue
    return False

def atf_v8_short_context(data, price):
    cfg=CFG.get('atf_v8_short_strategy', {}) or {}
    if not cfg.get('enabled', False): return False, ['atf_v8_short_disabled']
    reasons=[]
    regime=data.get('regime_entry', data.get('regime'))
    try: regime=float(regime)
    except Exception: regime=None
    adx=float(data.get('adx_entry') or data.get('adx_1h') or data.get('adx') or 0)
    st1=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
    ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
    ema200=float(data.get('ema200_entry') or data.get('ema200_1h') or data.get('ema200') or 0)
    st2=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0)
    st4=float(data.get('st_4h') or data.get('supertrend_4h') or 0)
    if regime is None or regime != float(cfg.get('regime', -2)): reasons.append('regime')
    if adx < float(cfg.get('regime_adx_min', 25)): reasons.append('adx25')
    if cfg.get('require_entry_st_bearish', True) and not (st1 and price < st1): reasons.append('st_1h')
    if cfg.get('require_price_below_ema20', True) and not (ema20 and price < ema20): reasons.append('ema20')
    if cfg.get('require_price_below_ema200', True) and not (ema200 and price < ema200): reasons.append('ema200')
    if not (st2 and price < st2): reasons.append('st_2h')
    if cfg.get('use_4h_confirmation', False) and not ((st4 and price < st4) or ema20_4h_slope_negative(data)):
        reasons.append('confirm_4h')
    return not reasons, reasons

def atf_v8_short_signals(sym, data, price, corr):
    cfg=CFG.get('atf_v8_short_strategy', {}) or {}
    if not cfg.get('enabled', False) or not price: return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 3: return []
    ctx_ok, ctx_reasons=atf_v8_short_context(data, price)
    if not ctx_ok:
        return []
    out=[]
    ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
    ema50=float(data.get('ema50_entry') or data.get('ema50_1h') or data.get('ema50') or 0)
    adx=float(data.get('adx_entry') or data.get('adx_1h') or data.get('adx') or 0)
    b=bars[-1]; o=float(b.get('open',0) or 0); c=float(b.get('close', price) or price)
    vol_ok=bar_vol_ok(bars)
    chase=chase_ok(price,bars,adx)
    pull=cfg.get('ema20_pullback', {}) or {}
    if pull.get('enabled', False):
        touched=previous_bar_touched_ema20_short(bars, ema20, float(pull.get('touch_band_pct',0.005)), int(pull.get('touch_lookback_bars',2)))
        if (touched and c < o and adx >= float(pull.get('adx_min',20)) and chase and (vol_ok or not pull.get('require_volume', True))):
            out.append({'signal':'ATF_V8 EMA20_PULLBACK SELL','direction':'short','tier':2,'vol_required':bool(pull.get('require_volume', True)),'kind':'ATF_V8_EMA20_PULLBACK_SELL','quality_score':100,'quality_reasons':['regime-2','adx25','st_1h','st_2h','ema20_touch','volume','chase_ok'],'size_usdc':float(cfg.get('base_size_usdc',80))})
    ema200_cfg=cfg.get('ema200_sell', {}) or {}
    signals=' '.join((x.get('signal') or x.get('name') or '') for x in data.get('signals', []))
    has_ema200_sell='EMA200 SELL' in signals.upper()
    if ema200_cfg.get('enabled', False) and (has_ema200_sell or not ema200_cfg.get('require_signal', True)):
        if ((not ema200_cfg.get('require_price_below_ema50', True) or (ema50 and price < ema50)) and c < o and chase and (vol_ok or not ema200_cfg.get('require_volume', True))):
            out.append({'signal':'ATF_V8 EMA200 SELL','direction':'short','tier':2,'vol_required':bool(ema200_cfg.get('require_volume', True)),'kind':'ATF_V8_EMA200_SELL','quality_score':100,'quality_reasons':['regime-2','adx25','st_1h','st_2h','ema200_sell','volume','chase_ok'],'size_usdc':float(cfg.get('base_size_usdc',80))})
    return out

def bar_range_ok(bars):
    if not bars: return False
    b=bars[-1]; c=float(b.get('close',0) or 0)
    limit=float((CFG.get('filters',{}) or {}).get('bar_range_max_pct', 0.05))
    return c>0 and (float(b.get('high',0))-float(b.get('low',0)))/c <= limit

def chase_ok(price, bars, adx):
    if not bars: return False
    # v44: chase_pct is measured against the latest candle close, not the open.
    ref=float(bars[-1].get('close',0) or bars[-1].get('open',0) or 0)
    if ref<=0: return False
    raw=CFG.get('filters',{}).get('chase_max_pct', None)
    if raw is not None:
        try:
            limit=float(raw)
        except Exception:
            limit=0.02 if adx>=30 else 0.015 if adx>=20 else 0.01
    else:
        # Table rule: ADX-dependent chase band, 1.0%–2.0%.
        limit=0.02 if adx>=30 else 0.015 if adx>=20 else 0.01
    hard=float((CFG.get('filters',{}) or {}).get('chase_hard_max_pct', limit))
    limit=min(limit, hard)
    return abs(price-ref)/ref <= limit

def anti_chase_ok(price, bars, tier):
    if not bars: return False
    b=bars[-1]
    o=float(b.get('open',0) or 0)
    c=float(b.get('close',0) or price or 0)
    if o<=0: return False
    cfg=CFG.get('anti_chase', {})
    limit=float(cfg.get('tier34_max_body_pct', 0.007) if tier>=3 else cfg.get('tier12_max_body_pct', 0.012))
    return abs(c-o)/o <= limit

def ema_from_bars(bars, length=20):
    closes=[float(b.get('close',0) or 0) for b in bars if float(b.get('close',0) or 0)>0]
    if len(closes) < length+2: return None, None
    k=2.0/(length+1.0)
    ema=sum(closes[:length])/length
    prev=None
    for c in closes[length:]:
        prev=ema
        ema=c*k+ema*(1-k)
    return ema, prev

def pre_st_flip_signals(sym, data, price, corr):
    cfg=CFG.get('pre_st_flip', {}) or {}
    if not cfg.get('enabled', False): return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 22 or not price: return []
    st=float(data.get('st_15m') or data.get('supertrend_15m') or data.get('st_entry') or data.get('supertrend_entry') or 0)
    if st<=0: return []
    dist=abs(float(price)-st)/float(price)
    min_dist=float(cfg.get('min_st_distance_pct', 0.0015))
    max_dist=float(cfg.get('max_st_distance_pct', 0.008))
    if dist < min_dist or dist > max_dist: return []
    ema20=float(data.get('ema20_15m') or data.get('ema20_entry') or data.get('ema20') or 0)
    ema50=float(data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50') or 0)
    st_htf=float(data.get('st_1h') or data.get('supertrend_1h') or 0)
    adx=float(data.get('adx_1h') or data.get('adx') or 0)
    b=bars[-1]; o=float(b.get('open',0) or 0); c=float(b.get('close',price) or price); h=float(b.get('high',0) or 0); l=float(b.get('low',0) or 0)
    ema_calc, ema_prev=ema_from_bars(bars, 20)
    if ema20<=0 and ema_calc: ema20=ema_calc
    slope=((ema_calc-ema_prev)/ema_prev) if ema_calc and ema_prev and ema_prev>0 else 0.0
    vol_ok=bar_vol_ok(bars)
    body=abs(c-o)/max(c, 1e-9)
    body_max=float(cfg.get('max_body_pct', 0.012))
    body_min=float(cfg.get('min_body_pct', 0.0015))
    min_score=float(cfg.get('min_score_live', 75))
    alert_score=float(cfg.get('min_score_alert', 60))
    out=[]
    for direction in ('long','short'):
        # Pre-flip means price is still on the old side of the 15m ST but close enough to challenge it.
        if direction=='long' and not price < st: continue
        if direction=='short' and not price > st: continue
        score=0; reasons=[]
        score += 20; reasons.append('near_st')
        if direction=='long':
            if slope > float(cfg.get('ema20_slope_min_pct', 0.00025)): score+=20; reasons.append('ema20_slope')
            if ema20 and price > ema20: score+=15; reasons.append('ema20_reclaim')
            if vol_ok: score+=15; reasons.append('volume')
            if ema50 and st_htf and price > ema50 and price > st_htf: score+=15; reasons.append('htf')
            if corr.get('bear',0) < float(cfg.get('corr_block_score', 13)): score+=10; reasons.append('corr')
            if c>o and body_min <= body <= body_max and h>st*(1-float(cfg.get('wick_touch_pct',0.001))): score+=5; reasons.append('candle')
        else:
            if slope < -float(cfg.get('ema20_slope_min_pct', 0.00025)): score+=20; reasons.append('ema20_slope')
            if ema20 and price < ema20: score+=15; reasons.append('ema20_loss')
            if vol_ok: score+=15; reasons.append('volume')
            if ema50 and st_htf and price < ema50 and price < st_htf: score+=15; reasons.append('htf')
            if corr.get('bull',0) < float(cfg.get('corr_block_score', 13)): score+=10; reasons.append('corr')
            if c<o and body_min <= body <= body_max and l<st*(1+float(cfg.get('wick_touch_pct',0.001))): score+=5; reasons.append('candle')
        if score >= alert_score:
            out.append({
                'signal':'PRE_ST_FLIP '+('BUY' if direction=='long' else 'SELL'),
                'direction':direction,
                'tier':int(cfg.get('tier', 1)),
                'vol_required':False,
                'kind':'PRE_ST_FLIP',
                'quality_score':score,
                'quality_reasons':reasons,
                'st':st,
                'ema20_slope_pct':slope,
                'size_mult':float(cfg.get('size_mult', 0.6)),
                'min_score_live':min_score,
            })
    return out

def classify_signal(item):
    txt=(item.get('signal') or item.get('name') or item.get('signalName') or '').upper()
    direction='long' if 'BUY' in txt or item.get('direction')=='long' else 'short' if 'SELL' in txt or item.get('direction')=='short' else None
    if not direction: return None
    if 'ST FLIP' in txt: tier=1; vol_req=False; kind='ST_FLIP'
    elif 'ST+ADX' in txt or ('ST' in txt and 'ADX' in txt): tier=1; vol_req=False; kind='ST_ADX'
    elif 'RANGE' in txt: tier=4; vol_req=True; kind='RANGE'
    elif 'FIB' in txt or 'EMA200' in txt: tier=2; vol_req=True; kind='FIB_EMA200'
    elif 'RE-ENTRY' in txt or 'REENTRY' in txt or 'MID' in txt: tier=3; vol_req=True; kind='REENTRY_MID'
    else: tier=4; vol_req=True; kind='SHAPE'
    return {**item, 'direction': direction, 'tier': tier, 'vol_required': vol_req, 'kind': kind}

def pending_gate(sym, sig, data):
    if sig['kind']!='ST_FLIP': return True, 'not_st_flip'
    p=STATE/f'pending_{sym}.json'
    old=load(p,None)
    bars=data.get('bars') or []
    bar_time=str((bars[-1] if bars else {}).get('time') or data.get('bar_time') or '')
    cfg=CFG.get('st_flip_confirmation', {})
    if not cfg.get('enabled', True): return True, 'st_flip_confirmation_disabled'
    required=max(1, int(cfg.get('bars', 2)))
    if old:
        try: age=now()-datetime.fromisoformat(old.get('created_at', old.get('bar_time','')))
        except Exception: age=timedelta(hours=99)
        if age>timedelta(hours=float(cfg.get('max_age_hours',3))):
            p.unlink(missing_ok=True); return False, 'pending_expired'
        if old.get('direction') != sig['direction']:
            p.unlink(missing_ok=True); return False, 'pending_flipped'
        if old.get('bar_time')==bar_time: return False, 'st_flip_confirm_wait_same_bar'
        old_bt=str(old.get('bar_time') or '')
        passed=0
        for b in bars:
            bt=str(b.get('time') or '')
            if old_bt and bt and bt>old_bt:
                passed+=1
        if passed >= required:
            p.unlink(missing_ok=True)
            sig['kind']='ST_FLIP_CONFIRMED'
            sig['signal']='ST_FLIP_2BAR_CONFIRMED '+('BUY' if sig['direction']=='long' else 'SELL')
            return True, 'st_flip_2bar_confirmed'
        return False, 'st_flip_2bar_wait'
    save(p, {'type':'ST_FLIP_2BAR_CONFIRM','signal':sig.get('signal') or sig.get('name'), 'bar_time':bar_time, 'direction':sig['direction'], 'created_at':iso()})
    return False, 'st_flip_pending_created'

def default_leverage():
    try: return float(CFG.get('risk', {}).get('default_leverage', 5))
    except Exception: return 5.0
def max_margin_usdc():
    try: return float(CFG.get('risk', {}).get('max_margin_usdc', 30))
    except Exception: return 30.0
def base_size(tier, kind=None):
    if kind in ('ATF_V8_EMA20_PULLBACK','ATF_V8_EMA200_BUY','ATF_V8_EMA20_PULLBACK_SELL','ATF_V8_EMA200_SELL'):
        return float((CFG.get('atf_v8_short_strategy' if str(kind).endswith('_SELL') else 'atf_v8_long_strategy', {}) or {}).get('base_size_usdc', 80))
    if kind == 'RANGE':
        return float(CFG.get('risk', {}).get('range_notional_usdc', 45))
    tier_map=CFG.get('risk', {}).get('tier_notional_usdc') or {}
    if str(tier) in tier_map:
        return float(tier_map[str(tier)])
    lev=max(default_leverage(), 1.0)
    max_notional=max_margin_usdc()*lev
    pct=1.0 if tier==1 else 0.85 if tier==2 else 0.70
    return round(max_notional*pct, 2)

def session_mult():
    h=now().hour
    return 1.0 if 7 <= h < 17 else 0.70 if (h>=22 or h<4) else 0.85

def ema20_slope_pct_for(sym):
    state=load(STATE/'ema_slope_monitor.json', {}) or {}
    try:
        return float(((state.get(sym) or {}).get('ema20') or {}).get('slope_pct') or 0.0)
    except Exception:
        return 0.0

def apply_corr_override(sig, reason, corr, data, price):
    """Allow strong per-coin setups to bypass global correlation blocks at reduced size."""
    if reason not in ('corr_bear', 'corr_bull'):
        return False
    cfg=CFG.get('correlation', {}) or {}
    if not cfg.get('strong_coin_override_enabled', False):
        return False
    direction=sig.get('direction')
    if reason == 'corr_bear' and direction != 'long':
        return False
    if reason == 'corr_bull' and direction != 'short':
        return False
    score_key='bear' if reason == 'corr_bear' else 'bull'
    hard_key='bear_hard_cap_score' if reason == 'corr_bear' else 'bull_hard_cap_score'
    try:
        if float(corr.get(score_key, 0)) >= float(cfg.get(hard_key, cfg.get(f'{score_key}_block_score', 999))):
            return False
    except Exception:
        return False
    try:
        if float(sig.get('quality_score') or 0) < float(cfg.get('strong_coin_min_quality_score', 100)):
            return False
    except Exception:
        return False
    try:
        r=effective_regime(data, price)
        min_regime=float(cfg.get('strong_coin_min_regime', 1))
        if direction == 'long' and r < min_regime:
            return False
        if direction == 'short' and r > -min_regime:
            return False
    except Exception:
        return False
    px=float(price or 0)
    st2=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0)
    st4=float(data.get('st_4h') or data.get('supertrend_4h') or st2 or 0)
    ema50=float(data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50_entry') or data.get('ema50') or 0)
    if direction == 'long':
        if st2 and px <= st2: return False
        if st4 and px <= st4: return False
        if ema50 and px <= ema50: return False
    else:
        if st2 and px >= st2: return False
        if st4 and px >= st4: return False
        if ema50 and px >= ema50: return False
    mult=float(cfg.get('strong_coin_size_mult', 0.5))
    sig['size_mult']=min(float(sig.get('size_mult', 1.0)), mult)
    sig['corr_override']=reason
    sig.setdefault('quality_reasons', []).append(f'{reason}_strong_coin_override')
    return True

def maybe_add_reason(reasons, reason, sig, corr, data, price):
    if not apply_corr_override(sig, reason, corr, data, price):
        reasons.append(reason)

def effective_regime(data, price):
    regime=data.get('regime_entry', data.get('regime'))
    try:
        return float(regime)
    except Exception:
        pass
    try:
        px=float(price or 0)
        ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
        ema50=float(data.get('ema50_entry') or data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50') or 0)
        ema200=float(data.get('ema200_entry') or data.get('ema200_1h') or data.get('ema200') or 0)
        st1=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
        st2=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0)
        if px and ema20 and ema50 and st1 and px > ema20 and px > ema50 and px > st1:
            return 2.0 if (ema200 and st2 and px > ema200 and px > st2) else 1.0
        if px and ema20 and ema50 and st1 and px < ema20 and px < ema50 and px < st1:
            return -2.0 if (ema200 and st2 and px < ema200 and px < st2) else -1.0
    except Exception:
        pass
    return 0.0

def cfg_regime_ok(cfg, data, price):
    r=effective_regime(data, price)
    if 'regime_min' in cfg and r < float(cfg.get('regime_min')): return False, r
    if 'regime_max' in cfg and r > float(cfg.get('regime_max')): return False, r
    if 'regime' in cfg and 'regime_min' not in cfg and 'regime_max' not in cfg and r != float(cfg.get('regime')): return False, r
    return True, r

def btc_regime_ok(cfg):
    btc=((GLOBAL_SNAP.get('symbols') or {}).get('BTC') or {})
    if not btc: return True
    btc_px=0.0
    try:
        bars=btc.get('bars') or []
        btc_px=float((bars[-1] if bars else {}).get('close') or btc.get('price') or 0)
    except Exception:
        btc_px=0.0
    r=effective_regime(btc, btc_px)
    if 'btc_regime_min' in cfg and r < float(cfg.get('btc_regime_min')): return False
    if 'btc_regime_max' in cfg and r > float(cfg.get('btc_regime_max')): return False
    return True

def ma_bounce_persistence_ok(bars, ma_value, direction, band, min_reject, require_bar_rejection, price):
    """One-bar persistence window for EMA20/EMA50 pullback/bounce entries.

    If the latest closed bar already rejected from the EMA and the prior bar
    touched the EMA, keep the setup alive for the next live/current bar while
    price remains on the correct side of the EMA. This avoids losing a valid
    short just because the live bar opens/flips green after the rejection.
    """
    if len(bars) < 2 or not ma_value or ma_value <= 0 or not price:
        return False
    touch_bar=bars[-2]
    signal_bar=bars[-1]
    try:
        th=to_float(touch_bar.get('high'), 0.0); tl=to_float(touch_bar.get('low'), 0.0)
        so=to_float(signal_bar.get('open'), 0.0); sc=to_float(signal_bar.get('close'), float(price))
        px=float(price)
    except Exception:
        return False
    if direction == 'short':
        touched=th >= ma_value*(1-band)
        rejected=sc <= ma_value*(1-min_reject) and (not require_bar_rejection or sc < so)
        still_valid=px < ma_value
    else:
        touched=tl <= ma_value*(1+band)
        rejected=sc >= ma_value*(1+min_reject) and (not require_bar_rejection or sc > so)
        still_valid=px > ma_value
    return bool(touched and rejected and still_valid)

def ma_bounce_regime_signals(sym, data, price):
    setups=[]
    for cfg_name in (
        'ema20_bounce_regime', 'ema20_bounce_regime_long',
        'ema50_bounce_regime', 'ema50_bounce_regime_long',
        'ema200_bounce_regime', 'ema200_bounce_regime_long',
    ):
        cfg=CFG.get(cfg_name, {}) or {}
        if not cfg.get('enabled', False): continue
        bars=data.get('bars') or []
        if not bars or not price: continue
        direction=str(cfg.get('direction','short')).lower()
        ma_name=str(cfg.get('ma') or ('ema20' if cfg_name.startswith('ema20_') else 'ema50' if cfg_name.startswith('ema50_') else 'ema200')).lower()
        ma_value=float(data.get(f'{ma_name}_15m') or data.get(f'{ma_name}_entry') or data.get(ma_name) or 0)
        if ma_value<=0: continue
        regime_ok, regime=cfg_regime_ok(cfg, data, price)
        if not regime_ok: continue
        if not btc_regime_ok(cfg): continue
        ema20=float(data.get('ema20_entry') or data.get('ema20_1h') or data.get('ema20') or 0)
        ema50=float(data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50_entry') or data.get('ema50') or 0)
        st1=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
        st4=float(data.get('st_4h') or data.get('supertrend_4h') or 0)
        if cfg.get('require_st_bullish', False) and not (st1 and price > st1): continue
        if cfg.get('require_st_bearish', False) and not (st1 and price < st1): continue
        if cfg.get('require_4h_st_bullish', False) and not (st4 and price > st4): continue
        if cfg.get('require_4h_st_bearish', False) and not (st4 and price < st4): continue
        slope=ema20_slope_pct_for(sym)
        slope_floor=float(cfg.get('ema20_slope_min_pct', -0.00005))
        slope_ceiling=float(cfg.get('ema20_slope_max_pct', -0.00005))
        if cfg.get('require_ema20_flat_or_rising', False) and slope < slope_floor: continue
        if cfg.get('require_ema20_declining', False) and slope > slope_ceiling: continue
        b=bars[-1]
        o=float(b.get('open',0) or 0); h=float(b.get('high',0) or 0); l=float(b.get('low',0) or 0); c=float(b.get('close', price) or price)
        band=float(cfg.get('touch_band_pct', 0.003))
        min_reject=float(cfg.get('min_reject_pct', 0.0))
        require_bar_rejection=cfg.get('require_bar_rejection', True)
        if direction=='short':
            touched=h >= ma_value*(1-band)
            rejected=c <= ma_value*(1-min_reject) and (not require_bar_rejection or c < o)
        else:
            touched=l <= ma_value*(1+band)
            rejected=c >= ma_value*(1+min_reject) and (not require_bar_rejection or c > o)
        persistence_ok=False
        if not (touched and rejected):
            persistence_ok=ma_bounce_persistence_ok(bars, ma_value, direction, band, min_reject, require_bar_rejection, price)
        if not ((touched and rejected) or persistence_ok): continue
        adx=float(data.get('adx_1h') or data.get('adx') or 0)
        if adx < float(cfg.get('adx_min', 15)): continue
        quality_reasons=['tier2c',f'{ma_name}_touch','adx','st','btc_regime','ema20_slope']
        if persistence_ok:
            quality_reasons.append('one_bar_persistence')
        setups.append({
            'signal': f'{ma_name.upper()} BOUNCE '+('SELL' if direction=='short' else 'BUY'),
            'direction': direction,
            'tier': int(cfg.get('tier', 2)),
            'tier_label': cfg.get('tier_label'),
            'quality_score': 100,
            'quality_reasons': quality_reasons,
            'vol_required': bool(cfg.get('require_volume', True)),
            'kind': f'{ma_name.upper()}_BOUNCE_REGIME',
            'ma_name': ma_name,
            'ma_value': ma_value,
            'ema20': ma_value if ma_name == 'ema20' else data.get('ema20_15m'),
            'regime': regime if regime is not None else want,
            'vol_ratio': 1,
        })
    return setups


def previous_bar_touched_level(bars, level, band):
    if len(bars) < 2 or not level or level <= 0:
        return False
    b=bars[-2]
    try:
        h=to_float(b.get('high'), 0.0); l=to_float(b.get('low'), 0.0)
        return l <= level*(1+band) and h >= level*(1-band)
    except Exception:
        return False

def st_bullish(data, price, tf):
    px=float(price or 0)
    if tf == '1h': st=data_num(data, 'st_1h', 'supertrend_1h', default=0.0)
    elif tf == '2h': st=data_num(data, 'st_2h', 'supertrend_2h', 'st_htf', 'supertrend_htf', default=0.0)
    else: st=data_num(data, 'st_entry', 'supertrend_entry', default=0.0)
    return bool(px and st and px > st)

def st_bearish(data, price, tf):
    px=float(price or 0)
    if tf == '1h': st=data_num(data, 'st_1h', 'supertrend_1h', default=0.0)
    elif tf == '2h': st=data_num(data, 'st_2h', 'supertrend_2h', 'st_htf', 'supertrend_htf', default=0.0)
    else: st=data_num(data, 'st_entry', 'supertrend_entry', default=0.0)
    return bool(px and st and px < st)

def level_bounce_signals(sym, data, price, corr):
    cfg=CFG.get('structural_level_bounce', {}) or {}
    if not cfg.get('enabled', False):
        return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 2 or not price:
        return []
    px=float(price)
    b=bars[-1]
    o=to_float(b.get('open'), 0.0); c=to_float(b.get('close'), px)
    adx=data_num(data, 'adx_1h', 'adx_entry', 'adx', 'ADX Value', default=0.0)
    out=[]

    checks=[
        ('PWL_BOUNCE_LONG', 'long', 'pwl', ('pwl','PWL','• PWL','Previous Week Low'), 2, 0.02, 0.015, 15, 0.01, 80),
        ('PWH_REJECTION_SHORT', 'short', 'pwh', ('pwh','PWH','• PWH','Previous Week High'), 2, 0.02, 0.015, 15, 0.01, 80),
        ('PDL_BOUNCE_LONG', 'long', 'pdl', ('pdl','PDL','• PDL','Previous Day Low'), 3, 0.015, 0.01, 18, 0.008, 60),
        ('PDH_REJECTION_SHORT', 'short', 'pdh', ('pdh','PDH','• PDH','Previous Day High'), 3, 0.015, 0.01, 18, 0.008, 60),
    ]
    overrides=(cfg.get('levels') or {})
    for kind, direction, level_name, keys, tier, prox, touch, adx_min, sl_buf, base_usdc in checks:
        spec=overrides.get(level_name, {}) if isinstance(overrides, dict) else {}
        tier=int(spec.get('tier', tier)); prox=float(spec.get('proximity_pct', prox)); touch=float(spec.get('prev_touch_pct', touch))
        adx_min=float(spec.get('adx_min', adx_min)); sl_buf=float(spec.get('sl_buffer_pct', sl_buf)); base_usdc=float(spec.get('base_size_usdc', base_usdc))
        level=data_num(data, *keys, default=0.0)
        if level <= 0:
            continue
        if adx < adx_min:
            continue
        if direction == 'long':
            if not (level <= px <= level*(1+prox)):
                continue
            if not previous_bar_touched_level(bars, level, touch):
                continue
            if not (c > o):
                continue
            if not (st_bullish(data, px, '1h') and st_bullish(data, px, '2h')):
                continue
            if float(corr.get('bear', 0)) >= float(cfg.get('long_bear_score_max', 19)):
                continue
        else:
            if not (level*(1-prox) <= px <= level):
                continue
            if not previous_bar_touched_level(bars, level, touch):
                continue
            if not (c < o):
                continue
            if not (st_bearish(data, px, '1h') and st_bearish(data, px, '2h')):
                continue
            if float(corr.get('bull', 0)) >= float(cfg.get('short_bull_score_max', 15)):
                continue
        out.append({
            'signal': kind.replace('_', ' '),
            'direction': direction,
            'tier': tier,
            'quality_score': 100,
            'quality_reasons': [level_name, 'level_signal', 'prev_touch', 'bar_direction', '1h_2h_st', 'adx'],
            'vol_required': False,
            'kind': kind,
            'level_name': level_name.upper(),
            'level': level,
            'sl_buffer_pct': sl_buf,
            'tp_r': float(spec.get('tp_r', 2.0)),
            'size_usdc': base_usdc * session_mult(),
            'skip_range_filter': True,
            'skip_chase_filter': True,
            'skip_st_backstop': True,
            'skip_sl_distance_gate': True,
            'vol_ratio': 1,
        })
    return out

def strong_coin_momentum_signals(sym, data, price):
    cfg=CFG.get('strong_coin_momentum', {}) or {}
    if not cfg.get('enabled', False): return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if not bars or not price: return []
    direction=str(cfg.get('direction','long')).lower()
    if direction != 'long': return []
    px=float(price)
    regime_ok, regime=cfg_regime_ok(cfg, data, px)
    if not regime_ok: return []
    adx=float(data.get('adx_1h') or data.get('adx') or 0)
    if adx < float(cfg.get('adx_min', 18)): return []
    st1=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
    st2=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0)
    st4=float(data.get('st_4h') or data.get('supertrend_4h') or st2 or 0)
    ema50=float(data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50_entry') or data.get('ema50') or 0)
    ema20=float(data.get('ema20_1h') or data.get('ema20_entry') or data.get('ema20') or 0)
    ema200=float(data.get('ema200_1h') or data.get('ema200_entry') or data.get('ema200') or 0)
    if cfg.get('require_1h_2h_4h_st', True) and not (st1 and st2 and st4 and px > st1 and px > st2 and px > st4): return []
    if cfg.get('require_above_ema50', True) and not (ema50 and px > ema50): return []
    if cfg.get('require_above_ema200', False) and not (ema200 and px > ema200): return []
    if cfg.get('require_full_ema_alignment', False) and not (ema20 and ema50 and ema200 and ema20 > ema50 > ema200 and px > ema20): return []
    b=bars[-1]
    touch_band=float(cfg.get('ema20_touch_band_pct', 0.004))
    try:
        touched_ema20=float(b.get('low', 0) or 0) <= ema20*(1+touch_band) <= float(b.get('high', 0) or 0)*(1+touch_band)
    except Exception:
        touched_ema20=False
    if cfg.get('require_bar_touched_ema20', True) and not touched_ema20: return []
    chase=abs(px-ema20)/px if px else 999
    if chase > float(cfg.get('max_chase_pct', 0.025)): return []
    if cfg.get('require_current_bar_not_red', True) and float(b.get('close',px) or px) < float(b.get('open',px) or px): return []
    return [{
        'signal':'STRONG COIN MOMENTUM BUY',
        'direction':'long',
        'tier':int(cfg.get('tier', 3)),
        'quality_score':100,
        'quality_reasons':['strong_coin','breakout','1h_2h_4h_st','adx','own_trend'],
        'vol_required':bool(cfg.get('require_volume', False)),
        'kind':'STRONG_COIN_MOMENTUM',
        'breakout_level':ema20,
        'breakout_bar_time':b.get('time'),
        'fixed_size_usdc':float(cfg.get('fixed_size_usdc', 60)),
        'size_mult':float(cfg.get('size_mult', 0.55)),
        'vol_ratio':1,
    }]


def volume_ratio(bars):
    if len(bars) < 21:
        return 0.0
    try:
        latest=float(bars[-2].get('volume',0) or 0)
        sma=sum(float(b.get('volume',0) or 0) for b in bars[-21:-2])/19.0
        return latest/sma if sma > 0 else 0.0
    except Exception:
        return 0.0


def breakdown_short_signals(sym, data, price):
    """Tier 2F: vertical breakdown short, volume > 1.5x SMA20."""
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 21 or not price:
        return []
    b=bars[-1]
    o=to_float(b.get('open'), 0.0); c=to_float(b.get('close'), float(price)); h=to_float(b.get('high'), 0.0); l=to_float(b.get('low'), 0.0)
    if o <= 0 or c <= 0 or h <= 0 or l <= 0:
        return []
    drop=(o-c)/o
    vr=volume_ratio(bars)
    adx=data_num(data, 'adx_1h', 'adx_entry', 'adx', default=0.0)
    if drop < 0.012 or vr < 1.5 or adx < 15:
        return []
    return [{
        'signal':'BREAKDOWN SHORT SELL',
        'direction':'short',
        'tier':2,
        'tier_label':'2F',
        'quality_score':100,
        'quality_reasons':['vertical_drop','volume_1_5x','adx'],
        'vol_required':False,
        'kind':'BREAKDOWN_SHORT',
        'skip_st_backstop': True,
        'vol_ratio':vr,
    }]


def pdl_retest_short_signals(sym, data, price):
    """Tier 2G: dead-cat bounce / failed retest at previous day low."""
    bars=data.get('bars') or data.get('ohlcv') or []
    pdl=data_num(data, 'pdl', 'PDL', 'Previous Day Low', default=0.0)
    if len(bars) < 2 or not price or pdl <= 0:
        return []
    px=float(price); b=bars[-1]
    o=to_float(b.get('open'), 0.0); c=to_float(b.get('close'), px); h=to_float(b.get('high'), 0.0)
    adx=data_num(data, 'adx_1h', 'adx_entry', 'adx', default=0.0)
    touched=h >= pdl*0.995 and px <= pdl*1.01
    rejected=c < o and c <= pdl
    if not (touched and rejected and adx >= 15):
        return []
    return [{
        'signal':'PDL RETEST SHORT SELL',
        'direction':'short',
        'tier':2,
        'tier_label':'2G',
        'quality_score':100,
        'quality_reasons':['pdl_retest','dead_cat_reject','adx'],
        'vol_required':False,
        'kind':'PDL_RETEST_SHORT',
        'level':pdl,
        'sl_buffer_pct':0.01,
        'tp_r':2.0,
        'skip_st_backstop': True,
        'vol_ratio':1,
    }]


def double_reversal_signals(sym, data, price):
    """Tier 2I: 9 closed 1H bars double-bottom/top reversal breakouts."""
    cfg=CFG.get('double_reversal_patterns', {}) or {}
    if not cfg.get('enabled', False): return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 10 or not price: return []
    closed=bars[-10:-1]
    current=bars[-1]
    if len(closed) < 9: return []
    a=closed[0:3]; b=closed[3:6]; c=closed[6:9]
    px=float(price)
    cur_o=to_float(current.get('open'), px); cur_c=to_float(current.get('close'), px)
    adx=data_num(data, 'adx_1h', 'adx_entry', 'adx', default=0.0)
    if adx < float(cfg.get('adx_min', 15)): return []
    similarity=float(cfg.get('similarity_pct', 0.015))
    neckline_min=float(cfg.get('neckline_min_pct', 0.008))
    sl_buf=float(cfg.get('sl_buffer_pct', 0.007))
    out=[]
    if cfg.get('double_bottom_enabled', True):
        low_a=min(to_float(x.get('low'), 0.0) for x in a)
        low_c=min(to_float(x.get('low'), 0.0) for x in c)
        base=(low_a+low_c)/2.0
        neckline=max(to_float(x.get('high'), 0.0) for x in b)
        recent_close_break=any(to_float(x.get('close'), 0.0) > neckline for x in c)
        if base > 0 and neckline > 0 and abs(low_a-low_c)/base <= similarity and neckline >= base*(1+neckline_min) and recent_close_break and px > neckline and px > cur_o and cur_c >= cur_o:
            height=neckline-base
            if height > 0:
                out.append({
                    'signal':'DOUBLE BOTTOM LONG BUY',
                    'direction':'long',
                    'tier':int(cfg.get('tier', 2)),
                    'tier_label':cfg.get('double_bottom_tier_label', '2I'),
                    'quality_score':100,
                    'quality_reasons':['double_bottom','neckline_break','adx','volume','reversal'],
                    'vol_required':bool(cfg.get('require_volume', True)),
                    'kind':'DOUBLE_BOTTOM_LONG',
                    'level':neckline,
                    'pattern_low':min(low_a, low_c),
                    'pattern_height':height,
                    'sl_buffer_pct':sl_buf,
                    'size_usdc':float(cfg.get('base_size_usdc', 60))*session_mult(),
                    'skip_st_backstop': True,
                    'vol_ratio':1,
                })
    if cfg.get('double_top_enabled', True):
        high_a=max(to_float(x.get('high'), 0.0) for x in a)
        high_c=max(to_float(x.get('high'), 0.0) for x in c)
        top=(high_a+high_c)/2.0
        neckline=min(to_float(x.get('low'), 0.0) for x in b)
        recent_close_break=any(to_float(x.get('close'), 0.0) < neckline for x in c)
        if top > 0 and neckline > 0 and abs(high_a-high_c)/top <= similarity and neckline <= top*(1-neckline_min) and recent_close_break and px < neckline and px < cur_o and cur_c <= cur_o:
            height=top-neckline
            if height > 0:
                out.append({
                    'signal':'DOUBLE TOP SHORT SELL',
                    'direction':'short',
                    'tier':int(cfg.get('tier', 2)),
                    'tier_label':cfg.get('double_top_tier_label', '2I'),
                    'quality_score':100,
                    'quality_reasons':['double_top','neckline_break','adx','volume','reversal'],
                    'vol_required':bool(cfg.get('require_volume', True)),
                    'kind':'DOUBLE_TOP_SHORT',
                    'level':neckline,
                    'pattern_high':max(high_a, high_c),
                    'pattern_height':height,
                    'sl_buffer_pct':sl_buf,
                    'size_usdc':float(cfg.get('base_size_usdc', 60))*session_mult(),
                    'skip_st_backstop': True,
                    'vol_ratio':1,
                })
    return out


def liquidity_sweep_signals(sym, data, price):
    """Tier 2J: stop-hunt wick through older high/low, close back inside."""
    cfg=CFG.get('liquidity_sweep_patterns', {}) or {}
    if not cfg.get('enabled', False): return []
    bars=data.get('bars') or data.get('ohlcv') or []
    if len(bars) < 20 or not price: return []
    older=bars[-20:-6]
    sweep_window=bars[-6:-1]
    if len(older) < 14 or len(sweep_window) < 5: return []
    px=float(price)
    current=bars[-1]
    cur_o=to_float(current.get('open'), px); cur_c=to_float(current.get('close'), px)
    ref_low=min(to_float(b.get('low'), 0.0) for b in older)
    ref_high=max(to_float(b.get('high'), 0.0) for b in older)
    if ref_low <= 0 or ref_high <= 0: return []
    try:
        vol_bars=bars[-21:-1]
        sma20=sum(to_float(b.get('volume'), 0.0) for b in vol_bars)/max(len(vol_bars), 1)
    except Exception:
        sma20=0.0
    vol_mult=float(cfg.get('sweep_volume_sma_mult', 0.3))
    wick_pct=float(cfg.get('wick_break_pct', 0.002))
    sl_buf=float(cfg.get('sl_buffer_pct', 0.007))
    out=[]
    if cfg.get('long_enabled', True):
        sweeps=[]
        for b in sweep_window:
            low=to_float(b.get('low'), 0.0); close=to_float(b.get('close'), 0.0); vol=to_float(b.get('volume'), 0.0)
            if low <= ref_low*(1-wick_pct) and close > ref_low and (sma20 <= 0 or vol >= vol_mult*sma20):
                sweeps.append((b, low))
        if sweeps and px > ref_low and px > cur_o and cur_c >= cur_o:
            sweep_bar, sweep_low=min(sweeps, key=lambda x: x[1])
            out.append({
                'signal':'LIQUIDITY SWEEP LONG BUY',
                'direction':'long',
                'tier':int(cfg.get('tier', 2)),
                'tier_label':cfg.get('tier_label', '2J'),
                'quality_score':100,
                'quality_reasons':['liquidity_sweep','stop_hunt_low','close_reclaim','sweep_volume'],
                'vol_required':False,
                'kind':'LIQUIDITY_SWEEP_LONG',
                'level':ref_low,
                'sweep_extreme':sweep_low,
                'sl_buffer_pct':sl_buf,
                'tp_r':float(cfg.get('tp_r', 2.0)),
                'size_usdc':float(cfg.get('base_size_usdc', 60))*session_mult(),
                'skip_st_backstop': True,
                'vol_ratio':1,
            })
    if cfg.get('short_enabled', True):
        sweeps=[]
        for b in sweep_window:
            high=to_float(b.get('high'), 0.0); close=to_float(b.get('close'), 0.0); vol=to_float(b.get('volume'), 0.0)
            if high >= ref_high*(1+wick_pct) and close < ref_high and (sma20 <= 0 or vol >= vol_mult*sma20):
                sweeps.append((b, high))
        if sweeps and px < ref_high and px < cur_o and cur_c <= cur_o:
            sweep_bar, sweep_high=max(sweeps, key=lambda x: x[1])
            out.append({
                'signal':'LIQUIDITY SWEEP SHORT SELL',
                'direction':'short',
                'tier':int(cfg.get('tier', 2)),
                'tier_label':cfg.get('tier_label', '2J'),
                'quality_score':100,
                'quality_reasons':['liquidity_sweep','stop_hunt_high','close_reject','sweep_volume'],
                'vol_required':False,
                'kind':'LIQUIDITY_SWEEP_SHORT',
                'level':ref_high,
                'sweep_extreme':sweep_high,
                'sl_buffer_pct':sl_buf,
                'tp_r':float(cfg.get('tp_r', 2.0)),
                'size_usdc':float(cfg.get('base_size_usdc', 60))*session_mult(),
                'skip_st_backstop': True,
                'vol_ratio':1,
            })
    return out


def fib_retracement_signals(sym, data, price):
    """Tier 2H: Fib 61.8/78.6 L+S, ±0.7% band, SL ±1.2/1.4%."""
    lo=data_num(data, 'fib_0', 'Fib 0%', default=0.0)
    hi=data_num(data, 'fib_100', 'Fib 100%', default=0.0)
    if not price or lo <= 0 or hi <= 0 or abs(hi-lo)/max(hi,lo) < 0.005:
        return []
    a,b=sorted([lo,hi]); rng=b-a; px=float(price)
    out=[]
    for label, ratio, slbuf in [('FIB_618',0.618,0.012), ('FIB_786',0.786,0.014)]:
        level=a + rng*ratio
        if abs(px-level)/level > 0.007:
            continue
        # Direction follows the local side of the level and current candle.
        bar=(data.get('bars') or data.get('ohlcv') or [{}])[-1]
        o=to_float(bar.get('open'), px); c=to_float(bar.get('close'), px)
        direction='long' if c >= o and px >= level else 'short' if c < o and px <= level else None
        if not direction:
            continue
        out.append({
            'signal':f'{label.replace("_", " ")} '+('BUY' if direction=='long' else 'SELL'),
            'direction':direction,
            'tier':2,
            'tier_label':'2H',
            'quality_score':100,
            'quality_reasons':['fib_retracement','band_0_7pct'],
            'vol_required':True,
            'kind':label,
            'level':level,
            'sl_buffer_pct':slbuf,
            'tp_r':2.0,
            'skip_st_backstop': True,
            'vol_ratio':1,
        })
    return out


def correlation_size_mult(direction, corr):
    cfg=CFG.get('correlation', {}) or {}
    if not cfg.get('corr_size_mult_enabled', True):
        return 1.0
    if direction == 'long':
        score=float(corr.get('bear', 0) or 0)
        block=float(cfg.get('long_bear_score_max', cfg.get('bear_block_score', 19)))
    else:
        score=float(corr.get('bull', 0) or 0)
        block=float(cfg.get('short_bull_score_max', cfg.get('bull_block_score', 15)))
    if block <= 0 or score <= 1:
        return 1.0
    floor=float(cfg.get('corr_size_mult_floor', 0.5))
    # Linear reduction as the opposite-side correlation score approaches the block.
    return max(floor, min(1.0, 1.0 - ((score - 1.0) / max(block - 1.0, 1.0)) * (1.0 - floor)))

def build_order(sym, sig, data, price):
    direction=sig['direction']; ema50=float(data.get('ema50_1h') or data.get('ema50_htf') or data.get('ema50') or 0); st=float(data.get('st_1h') or data.get('supertrend_1h') or data.get('st_entry') or data.get('supertrend_entry') or data.get('st_15m') or data.get('supertrend_15m') or 0)
    level_kind=sig.get('kind') in ('PWL_BOUNCE_LONG','PWH_REJECTION_SHORT','PDL_BOUNCE_LONG','PDH_REJECTION_SHORT')
    if not level_kind and (ema50<=0 or st<=0): return None, 'missing_ema50_or_st'
    if level_kind and st<=0: st=float(sig.get('level') or 0)
    if sig.get('kind') == 'PRE_ST_FLIP':
        cfg=CFG.get('pre_st_flip', {}) or {}
        buf=float(cfg.get('sl_buffer_pct', 0.0025))
        min_entry_sl_pct=float(cfg.get('min_entry_sl_pct', 0.0) or 0.0)
        tp_r=float(cfg.get('tp_r', 1.6))
        if direction=='short':
            sl=st*(1+buf)
            if min_entry_sl_pct > 0:
                sl=max(sl, price*(1+min_entry_sl_pct))
            rr=sl-price; tp=price-tp_r*rr; rr_gate=tp_r if rr>0 else 0
        else:
            sl=st*(1-buf)
            if min_entry_sl_pct > 0:
                sl=min(sl, price*(1-min_entry_sl_pct))
            rr=price-sl; tp=price+tp_r*rr; rr_gate=tp_r if rr>0 else 0
    elif sig.get('kind') in ('ATF_V8_EMA20_PULLBACK','ATF_V8_EMA200_BUY','ATF_V8_EMA20_PULLBACK_SELL','ATF_V8_EMA200_SELL'):
        atf_cfg=CFG.get('atf_v8_short_strategy' if direction=='short' else 'atf_v8_long_strategy', {}) or {}
        st_source=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
        if st_source<=0: return None, 'missing_1h_st'
        if direction=='long':
            sl=st_source; rr=price-sl; tp=price+float(atf_cfg.get('tp2_r',2.0))*rr; rr_gate=float(atf_cfg.get('tp2_r',2.0)) if rr>0 else 0
        else:
            sl=st_source; rr=sl-price; tp=price-float(atf_cfg.get('tp2_r',2.0))*rr; rr_gate=float(atf_cfg.get('tp2_r',2.0)) if rr>0 else 0
    elif sig.get('kind') in ('PWL_BOUNCE_LONG','PWH_REJECTION_SHORT','PDL_BOUNCE_LONG','PDH_REJECTION_SHORT'):
        level=float(sig.get('level') or 0)
        if level<=0: return None, 'missing_level'
        buf=float(sig.get('sl_buffer_pct', 0.01))
        tp_r=float(sig.get('tp_r', 2.0))
        if direction=='long':
            sl=level*(1-buf); rr=price-sl; tp=price+tp_r*rr; rr_gate=tp_r if rr>0 else 0
        else:
            sl=level*(1+buf); rr=sl-price; tp=price-tp_r*rr; rr_gate=tp_r if rr>0 else 0
    elif sig.get('kind') in ('PDL_RETEST_SHORT','FIB_618','FIB_786'):
        level=float(sig.get('level') or 0)
        if level<=0: return None, 'missing_level'
        buf=float(sig.get('sl_buffer_pct', 0.012))
        tp_r=float(sig.get('tp_r', 2.0))
        if direction=='long':
            sl=level*(1-buf); rr=price-sl; tp=price+tp_r*rr; rr_gate=tp_r if rr>0 else 0
        else:
            sl=level*(1+buf); rr=sl-price; tp=price-tp_r*rr; rr_gate=tp_r if rr>0 else 0
    elif sig.get('kind') in ('DOUBLE_BOTTOM_LONG','DOUBLE_TOP_SHORT'):
        height=float(sig.get('pattern_height') or 0)
        if height<=0: return None, 'missing_pattern_height'
        buf=float(sig.get('sl_buffer_pct', 0.007))
        if direction=='long':
            floor=float(sig.get('pattern_low') or 0)
            if floor<=0: return None, 'missing_pattern_low'
            sl=floor*(1-buf); rr=height; tp=price+2.0*height; rr_gate=abs(tp-price)/abs(price-sl) if price>sl else 0
        else:
            top=float(sig.get('pattern_high') or 0)
            if top<=0: return None, 'missing_pattern_high'
            sl=top*(1+buf); rr=height; tp=price-2.0*height; rr_gate=abs(price-tp)/abs(sl-price) if sl>price else 0
    elif sig.get('kind') in ('LIQUIDITY_SWEEP_LONG','LIQUIDITY_SWEEP_SHORT'):
        extreme=float(sig.get('sweep_extreme') or 0)
        if extreme<=0: return None, 'missing_sweep_extreme'
        buf=float(sig.get('sl_buffer_pct', 0.007))
        tp_r=float(sig.get('tp_r', 2.0))
        if direction=='long':
            sl=extreme*(1-buf); rr=price-sl; tp=price+tp_r*rr; rr_gate=tp_r if rr>0 else 0
        else:
            sl=extreme*(1+buf); rr=sl-price; tp=price-tp_r*rr; rr_gate=tp_r if rr>0 else 0
    elif sig.get('kind') == 'BREAKDOWN_SHORT':
        bars=data.get('bars') or data.get('ohlcv') or []
        b=bars[-1] if bars else {}
        high=to_float(b.get('high'), 0.0)
        if high<=0: return None, 'missing_breakdown_high'
        sl=high*1.004; rr=sl-price; tp=price-2.0*rr; rr_gate=2.0 if rr>0 else 0
    elif sig.get('kind') == 'STRONG_COIN_MOMENTUM':
        cfg=CFG.get('strong_coin_momentum', {}) or {}
        breakout=float(sig.get('breakout_level') or 0)
        st_source=float(data.get('st_entry') or data.get('supertrend_entry') or data.get('st_1h') or data.get('supertrend_1h') or 0)
        if breakout<=0 or st_source<=0: return None, 'missing_breakout_or_st'
        buf=float(cfg.get('sl_buffer_pct', 0.012))
        sl=max(st_source, breakout*(1-buf))
        rr=price-sl; tp=price+float(cfg.get('tp_r', 2.0))*rr; rr_gate=float(cfg.get('tp_r', 2.0)) if rr>0 else 0
    elif sig.get('kind') in ('EMA20_BOUNCE_REGIME','EMA50_BOUNCE_REGIME','EMA200_BOUNCE_REGIME'):
        ma_name=str(sig.get('ma_name') or 'ema20').lower()
        ma_value=float(sig.get('ma_value') or data.get(f'{ma_name}_15m') or data.get(f'{ma_name}_entry') or data.get(ma_name) or 0)
        if ma_value<=0: return None, f'missing_{ma_name}'
        bounce_cfg=CFG.get(f'{ma_name}_bounce_regime_long' if direction=='long' else f'{ma_name}_bounce_regime', {})
        buf=float(bounce_cfg.get('sl_buffer_pct', 0.002))
        tp_r=float(bounce_cfg.get('tp_r', 2.0))
        if direction=='short':
            sl=ma_value*(1+buf); rr=sl-price; tp=price-tp_r*rr; rr_gate=tp_r if rr>0 else 0
        else:
            sl=ma_value*(1-buf); rr=price-sl; tp=price+tp_r*rr; rr_gate=tp_r if rr>0 else 0
    elif direction=='long': sl=ema50*0.998; rr=price-ema50; tp=price+2*rr; rr_gate=(price+rr-price)/(price-sl) if price>sl else 0
    else: sl=ema50*1.002; rr=ema50-price; tp=price-2*rr; rr_gate=(price-(price-rr))/(sl-price) if sl>price else 0
    if (CFG.get('risk', {}) or {}).get('st_software_sl_backstop_enabled', True) and not sig.get('skip_st_backstop'):
        if direction=='long':
            rr=price-st
            sl=st*float((CFG.get('risk', {}) or {}).get('exchange_sl_backstop_long_mult', 0.98))
            tp=price+2.0*rr
            rr_gate=2.0 if rr>0 else 0
        else:
            rr=st-price
            sl=st*float((CFG.get('risk', {}) or {}).get('exchange_sl_backstop_short_mult', 1.02))
            tp=price-2.0*rr
            rr_gate=2.0 if rr>0 else 0
    st_dist=abs(st-price)/price
    if sig.get('kind') == 'PRE_ST_FLIP':
        cfg=CFG.get('pre_st_flip', {}) or {}
        if st_dist < float(cfg.get('min_st_distance_pct', 0.0015)) or st_dist > float(cfg.get('max_st_distance_pct', 0.008)):
            return None, f'pre_st_distance_{st_dist:.4f}_outside'
    if rr<=0: return None, 'bad_rr_unit'
    sl_dist=abs(price-st)/price if ((CFG.get('risk', {}) or {}).get('st_software_sl_backstop_enabled', True) and not sig.get('skip_st_backstop')) else abs(price-sl)/price
    min_sl_dist=float((CFG.get('risk', {}) or {}).get('min_sl_distance_pct', 0.01))
    max_sl_dist=float((CFG.get('risk', {}) or {}).get('max_sl_distance_pct', 0.06))
    if not sig.get('skip_sl_distance_gate') and (sl_dist < min_sl_dist or sl_dist > max_sl_dist):
        return None, f'sl_distance_{sl_dist:.4f}_outside'
    min_tp1_rr=float((CFG.get('risk', {}) or {}).get('min_tp1_rr', 0.75))
    risk_unit=abs(rr)
    tp1_rr=abs((price + (tp-price)/2.0) - price) / risk_unit if risk_unit>0 else 0
    if tp1_rr < min_tp1_rr: return None, f'tp1_rr_{tp1_rr:.2f}'
    if sig.get('fixed_size_usdc') is not None:
        size=float(sig.get('fixed_size_usdc'))
    elif sig.get('size_usdc') is not None:
        size=float(sig.get('size_usdc'))
    else:
        size=base_size(sig['tier'], sig.get('kind'))*session_mult()*float(sig.get('size_mult',1.0))
    size=max(size, 20.0)
    tp3_r=float((CFG.get('risk', {}) or {}).get('tp3_r', 3.0))
    tp3=price + tp3_r*rr if direction=='long' else price - tp3_r*rr
    adx=float(data.get('adx_1h') or data.get('adx') or 0)
    weak=float((CFG.get('risk', {}) or {}).get('adx_weak_threshold', 25))
    tp1_pct=float((CFG.get('risk', {}) or {}).get('tp1_weak_close_pct', 50) if adx <= weak else (CFG.get('risk', {}) or {}).get('tp1_close_pct', 25))
    return {'sl':sl,'tp':tp,'tp3':tp3,'tp1_pct':tp1_pct,'st':st,'ema50':ema50,'size':size}, 'ok'


def evaluate(sym, data, price, corr, counts):
    bars=data.get('bars') or data.get('ohlcv') or []
    signals=[classify_signal(x) for x in data.get('signals', [])]
    signals=[s for s in signals if s]
    signals.extend(atf_v8_long_signals(sym, data, price, corr))
    signals.extend(atf_v8_short_signals(sym, data, price, corr))
    signals.extend(pre_st_flip_signals(sym, data, price, corr))
    signals.extend(ma_bounce_regime_signals(sym, data, price))
    signals.extend(level_bounce_signals(sym, data, price, corr))
    signals.extend(strong_coin_momentum_signals(sym, data, price))
    signals.extend(breakdown_short_signals(sym, data, price))
    signals.extend(pdl_retest_short_signals(sym, data, price))
    signals.extend(double_reversal_signals(sym, data, price))
    signals.extend(liquidity_sweep_signals(sym, data, price))
    signals.extend(fib_retracement_signals(sym, data, price))
    allowed=(CFG.get('entry_signals', {}) or {}).get('allowed_kinds')
    if allowed:
        allowed=set(str(x) for x in allowed)
        signals=[s for s in signals if str(s.get('kind')) in allowed]
    apply_funding_edges(signals)
    signals.sort(key=lambda s: (s['tier'], -float(s.get('funding_edge',0)), -float(s.get('vol_ratio',1))))
    vol_ok=bar_vol_ok(bars); adx=float(data.get('adx_1h') or data.get('adx') or 0)
    ema50=float(data.get('ema50_1h') or data.get('ema50_entry') or data.get('ema50') or 0); st_entry=float(data.get('st_1h') or data.get('supertrend_1h') or data.get('st_entry') or data.get('supertrend_entry') or 0); st1=st_entry; st_htf=float(data.get('st_2h') or data.get('supertrend_2h') or data.get('st_htf') or data.get('supertrend_htf') or 0); st4=float(data.get('st_4h') or data.get('supertrend_4h') or st_htf or st1); ema20_4h=float(data.get('ema20_4h') or data.get('ema20_1h') or data.get('ema20_htf') or data.get('ema20') or 0)
    out=[]
    for sig in signals:
        direction=sig['direction']; tier=sig['tier']
        reasons=[]
        if not allow_same_coin_reentry() and is_symbol_open(sym): reasons.append('already_open')
        if len(open_states()) >= cfg_max_open(): reasons.append('max_open')
        if cluster_cap_block(sym): reasons.append('cluster_cap')
        if not cooldown_ok(sym, data, price): reasons.append('cooldown')
        if not daily_ok(): reasons.append('daily_dd_stop')
        if asia_pause(): reasons.append('asia_pause_entries')
        ok_pending, pending_reason=pending_gate(sym, sig, data)
        if not ok_pending: reasons.append(pending_reason)
        if sig['vol_required'] and not vol_ok: reasons.append('vol')
        if not sig.get('skip_chase_filter') and not chase_ok(price,bars,adx): reasons.append('chase')
        if not anti_chase_ok(price,bars,tier): reasons.append('red_green_candle_chase')
        if not bar_dir_ok(bars,direction): reasons.append('bar_dir')
        if not bar_range_ok(bars): reasons.append('bar_range')
        if direction=='long' and counts['long']>=cfg_max_dir('long'): reasons.append('long_cap')
        if direction=='short' and counts['short']>=cfg_max_dir('short'): reasons.append('short_cap')
        if direction=='short' and sym.upper() != 'BTC' and btc_bullish_current_bar(): reasons.append('btc_bullish_current_bar')
        try:
            regime=float(data.get('regime_entry', data.get('regime')))
        except Exception:
            regime=None
        if direction=='long' and regime == -1: reasons.append('strong_bear_regime')
        if sig.get('kind') == 'PRE_ST_FLIP':
            min_score=float(sig.get('min_score_live') or (CFG.get('pre_st_flip',{}) or {}).get('min_score_live', 75))
            if float(sig.get('quality_score') or 0) < min_score: reasons.append('pre_st_score')
        elif sig.get('kind') in ('ATF_V8_EMA20_PULLBACK','ATF_V8_EMA200_BUY','ATF_V8_EMA20_PULLBACK_SELL','ATF_V8_EMA200_SELL'):
            if direction == 'short':
                if corr['bull'] >= float((CFG.get('atf_v8_short_strategy', {}) or {}).get('correlation_bull_block_score', (CFG.get('correlation', {}) or {}).get('short_bull_score_max', 15))): maybe_add_reason(reasons, 'corr_bull', sig, corr, data, price)
            else:
                if corr['bear'] >= float((CFG.get('atf_v8_long_strategy', {}) or {}).get('correlation_bear_block_score', (CFG.get('correlation', {}) or {}).get('long_bear_score_max', 19))): maybe_add_reason(reasons, 'corr_bear', sig, corr, data, price)
        elif sig.get('kind') == 'RANGE':
            range_adx_max=float(CFG.get('filters',{}).get('range',{}).get('adx_max', 20))
            if adx >= range_adx_max: reasons.append('range_adx')
        elif sig.get('kind') in ('EMA20_BOUNCE_REGIME','EMA50_BOUNCE_REGIME','EMA200_BOUNCE_REGIME'):
            # The synthetic EMA20 bounce already verifies the HTF regime/structure
            # before creating a candidate. Do not require 15m Supertrend alignment here:
            # during a pullback the 15m ST can be on the other side and would block
            # the exact setup this signal is meant to catch.
            if direction == 'long':
                if corr['bear'] >= float((CFG.get('correlation', {}) or {}).get('bear_block_score', 15)): maybe_add_reason(reasons, 'corr_bear', sig, corr, data, price)
                if not (ema50 and st_htf and price > ema50 and price > st_htf): reasons.append('htf_trend')
            else:
                if corr['bull'] >= float((CFG.get('correlation', {}) or {}).get('bull_block_score', 15)): maybe_add_reason(reasons, 'corr_bull', sig, corr, data, price)
                if not (ema50 and st_htf and price < ema50 and price < st_htf): reasons.append('htf_trend')
        elif direction=='long':
            if (CFG.get('atf_v8_long_strategy', {}) or {}).get('enabled', False) and sig.get('kind') == 'FIB_EMA200':
                reasons.append('use_atf_v8_entry')
            pullback=sig['kind'] in ('FIB_EMA200','REENTRY_MID') and bool(data.get('ema20_4h_bullish')) and ema50 and price>ema50 and vol_ok and chase_ok(price,bars,adx)
            override=price>st_entry and price>st4 and ema50 and price>ema50 and vol_ok
            corr_cfg=CFG.get('correlation', {}) or {}
            bear_block=float(corr_cfg.get('bear_block_score', 15))
            bear_hard=float(corr_cfg.get('bear_hard_cap_score', 17))
            if corr['bear']>=bear_hard or (corr['bear']>=bear_block and not override): maybe_add_reason(reasons, 'corr_bear', sig, corr, data, price)
            if not ((st1 and ema50 and st4 and price>st_entry and price>ema50 and price>st4) or pullback): reasons.append('trend')
            if tier>=3 and ema20_4h and price>ema20_4h*1.10: reasons.append('overextended')
            if tier>=3 and data.get('fib_100') and price>=float(data['fib_100'])*0.995: reasons.append('at_hh')
        else:
            corr_cfg=CFG.get('correlation', {}) or {}
            bull_block=float(corr_cfg.get('bull_block_score', 15))
            bull_hard=float(corr_cfg.get('bull_hard_cap_score', corr_cfg.get('bull_block_score', 15)))
            if corr['bull']>=bull_hard or corr['bull']>=bull_block: maybe_add_reason(reasons, 'corr_bull', sig, corr, data, price)
            if not (st1 and ema50 and st4 and price<st_entry and price<ema50 and price<st4): reasons.append('trend')
            if tier>=3 and ema20_4h and price<ema20_4h*0.90: reasons.append('overextended')
            if tier>=3 and data.get('fib_0') and price<=float(data['fib_0'])*1.005: reasons.append('at_ll')
        funding_cfg=CFG.get('funding',{}) or {}
        funding_cache=load(STATE/'funding_cache.json', {})
        if funding_cfg.get('adverse_veto_enabled', True) and tier>=3 and funding_cache_fresh(funding_cache, float(funding_cfg.get('veto_stale_multiplier', 2))):
            edge=float(sig.get('funding_edge', 0) or 0)
            threshold=float(funding_cfg.get('adverse_veto_threshold_hourly', -0.0004))
            if edge < threshold: reasons.append('adverse_funding')
        adx_min=float(os.environ.get('HL_BOT_TIER34_ADX_MIN', str(CFG.get('filters',{}).get('tier34_adx_min', 12))))
        if tier>=3 and adx<adx_min: reasons.append('adx')
        sadx=sideways_adx_min()
        if sadx and adx<sadx: reasons.append('sideways_adx')
        range_reason=None if sig.get('skip_range_filter') else range_position_block_reason(price, data, sig)
        if range_reason: reasons.append(range_reason)
        if not reasons:
            patterns=quality_patterns_for_signal(sig, bars, data)
            if patterns:
                sig['quality_pattern']='+'.join(p['name'] for p in patterns)
                sig['pattern_anchors']={p['name']:{'anchor':p.get('anchor'),'anchor_type':p.get('anchor_type')} for p in patterns}
                sig['tp1_full_close']=True
        order=None; order_reason='skipped'
        if not reasons:
            sig['size_mult']=float(sig.get('size_mult', 1.0))*correlation_size_mult(direction, corr)
            order, order_reason=build_order(sym,sig,data,price)
        if not order and not reasons: reasons.append(order_reason)
        out.append({'symbol':sym,'signal':sig,'accepted':not reasons,'reasons':reasons,'order':order})
        if not reasons: break
    return out

def correlation(syms, snap, mids, use_cache=True):
    cache_path=STATE/'correlation_cache.json'
    ttl=int(CFG.get('scanner',{}).get('correlation_cache_ttl_seconds', 1200))
    if use_cache:
        cached=cache_is_fresh(cache_path, ttl)
        cached_syms=set((cached or {}).get('symbols') or [])
        if cached and set(syms).issubset(cached_syms):
            return {'bull':float(cached.get('bull',0)), 'bear':float(cached.get('bear',0)), 'cached':True, 'generated_at':cached.get('generated_at')}
    # Equal-weight basket by default. BTC/ETH are not special anchors here;
    # per-coin trend strength decides whether a setup can override corr_bear/corr_bull.
    weights=(CFG.get('correlation', {}) or {}).get('symbol_weights') or {}
    bull=bear=0.0; covered=[]
    for s in syms:
        d=(snap.get('symbols') or {}).get(s,{})
        p=float(mids.get(s) or d.get('price') or 0)
        tf=str((CFG.get('correlation', {}) or {}).get('timeframe', '2h')).lower()
        if tf == '4h':
            st=float(d.get('st_4h') or d.get('supertrend_4h') or 0)
        else:
            st=float(d.get('st_2h') or d.get('supertrend_2h') or d.get('st_htf') or d.get('supertrend_htf') or 0)
        w=float(weights.get(s,1.0))
        if p and st:
            covered.append(s)
            if p>st: bull+=w
            elif p<st: bear+=w
    out={'bull':bull,'bear':bear,'cached':False,'generated_at':iso()}
    if len(set(covered)) >= 2:
        save(cache_path, {**out, 'symbols': sorted(set(syms)), 'covered_symbols': sorted(set(covered)), 'ttl_seconds': ttl})
    return out

def manage_open(mids, snap):
    for st in open_states():
        sym=st.get('symbol'); price=mids.get(sym)
        if not sym or not price: continue
        data=(snap.get('symbols') or {}).get(sym,{})
        st_arg=[]
        if data.get('st_15m') or data.get('st_1h'): st_arg=['--st',str(data['st_1h'])]
        run_exec(['--symbol',sym,'--action','check_sl_tp','--price',str(price)]+st_arg)
        state=load(STATE/f'state_{sym}.json',None)
        if not state: continue
        pattern=state.get('quality_pattern')
        if pattern:
            pos=state.get('position')
            entry=float(state.get('entry',0) or 0)
            pnl=(price-entry)/entry if pos=='long' and entry else (entry-price)/entry if pos=='short' and entry else 0.0
            still_ok=check_degraded(price, state, data)
            if not still_ok and pnl > 0:
                run_exec(['--symbol',sym,'--action','close','--price',str(price),'--reason','QUALITY_PATTERN_DEGRADED_PROFIT'])
                continue
        # EMA20 profit-only proactive close.
        ema20=float(data.get('ema20_1h') or data.get('ema20') or 0)
        if ema20<=0: continue
        pos=state.get('position'); entry=float(state.get('entry',0))
        flag=(pos=='long' and price>ema20) or (pos=='short' and price<ema20)
        if flag and not state.get('above_ema20_since_entry'):
            state['above_ema20_since_entry']=True; save(STATE/f'state_{sym}.json', state)
        crossed=(pos=='long' and price<ema20 and price>entry) or (pos=='short' and price>ema20 and price<entry)
        if state.get('above_ema20_since_entry') and crossed:
            run_exec(['--symbol',sym,'--action','close','--price',str(price),'--reason','PROACTIVE_EMA20_PROFIT'])

def mcp_health():
    return load(STATE/'mcp_health.json', {})

def entries_allowed_by_mcp_health():
    h=mcp_health()
    fails=int(h.get('consecutive_failures') or 0)
    if fails >= 2:
        notify_event('mcp_unstable', 'cdp', f"⚠️ HL bot MCP unstable\nCDP/snapshot failed {fails} ticks in a row.\nNew entries paused; open position management continues.", cooldown_seconds=1800)
        return False
    return True

def ema_slope_monitor(syms, snap, mids):
    cfg=CFG.get('ema_slope_monitor', {}) or {}
    if not cfg.get('enabled', False): return []
    emas=[str(x).lower() for x in (cfg.get('emas') or ['ema20','ema50'])]
    min_delta=float(cfg.get('min_delta_pct', 0.0005))
    cooldown=int(cfg.get('cooldown_seconds', 3600))
    allowed=set(cfg.get('alert_on') or ['bullish_turn','bearish_turn'])
    state_path=STATE/'ema_slope_monitor.json'
    old=load(state_path, {}) or {}
    new_state={}
    alerts=[]
    for sym in syms:
        data=(snap.get('symbols') or {}).get(sym) or {}
        price=float(mids.get(sym) or data.get('price') or 0)
        sym_old=old.get(sym, {}) if isinstance(old.get(sym, {}), dict) else {}
        sym_new={}
        for ema in emas:
            val=float(data.get(f'{ema}_15m') or data.get(f'{ema}_entry') or data.get(ema) or 0)
            if val<=0: continue
            prev_val=float((sym_old.get(ema) or {}).get('value') or 0)
            prev_slope=float((sym_old.get(ema) or {}).get('slope_pct') or 0)
            slope=0.0
            if prev_val>0:
                slope=(val-prev_val)/prev_val
            turn=None
            if prev_val>0 and prev_slope <= min_delta and slope > min_delta:
                turn='bullish_turn'
            elif prev_val>0 and prev_slope >= -min_delta and slope < -min_delta:
                turn='bearish_turn'
            sym_new[ema]={'value': val, 'slope_pct': slope, 'updated_at': iso()}
            if turn and turn in allowed:
                direction='BULLISH' if turn=='bullish_turn' else 'BEARISH'
                side='above' if price and price>val else 'below' if price else 'n/a'
                msg=(
                    f"⚠️ EMA slope early warning {sym} {ema.upper()} {direction}\n"
                    f"EMA: {val:.6g} | slope: {slope*100:.3f}% per scan\n"
                    f"Price: {price:.6g} ({side} EMA)\n"
                    f"Context: watch for ST flip / bear_score-bull_score release before entries."
                )
                key=f'{sym}_{ema}_{turn}'
                if notify_event('ema_slope', key, msg, cooldown_seconds=cooldown):
                    alerts.append({'symbol': sym, 'ema': ema, 'turn': turn, 'value': val, 'slope_pct': slope, 'price': price})
        if sym_new:
            new_state[sym]=sym_new
    save(state_path, new_state)
    return alerts

def main():
    global GLOBAL_SNAP
    scan_started=time.monotonic()
    run_exec(['--action','reconcile'])
    funding_cache=refresh_funding_cache()
    mids=all_mids(); syms=symbols(); snap=snapshot(); GLOBAL_SNAP=snap; manage_open(mids,snap)
    slope_alerts=ema_slope_monitor(syms, snap, mids)
    entries_allowed=entries_allowed_by_mcp_health()
    corr=correlation(syms,snap,mids); counts={'long':0,'short':0}
    for s in open_states(): counts[s.get('position','long')]+=1
    candidates=[]; entries=0
    if entries_allowed:
        for sym in syms:
            data=(snap.get('symbols') or {}).get(sym)
            price=mids.get(sym)
            if not data or not price: continue
            fresh, stale_reason=snapshot_fresh_for_symbol(sym, data, snap)
            if not fresh:
                candidates.append({'symbol':sym,'signal':{'kind':'SNAPSHOT','direction':'n/a','tier':99,'quality_score':'n/a'},'accepted':False,'reasons':[stale_reason],'order':None})
                continue
            evs=evaluate(sym,data,price,corr,counts); candidates.extend(evs)
    for c in candidates:
        sig=c['signal']; sym=c['symbol']
        if sig.get('kind') == 'PRE_ST_FLIP':
            notify_event(
                'pre_st_watch',
                f"{sym}_{sig.get('direction')}",
                (
                    f"👀 HL bot Pre-ST watch {sym} {sig.get('direction','').upper()}\n"
                    f"Score: {sig.get('quality_score')} / live≥{sig.get('min_score_live')}\n"
                    f"Quality: {', '.join(sig.get('quality_reasons') or [])}\n"
                    f"Status: {'LIVE-ELIGIBLE' if c['accepted'] else 'watch only'}\n"
                    f"Blockers: {', '.join(c['reasons']) or 'none'}"
                ),
                cooldown_seconds=int((CFG.get('pre_st_flip', {}) or {}).get('alert_cooldown_seconds', 900)),
            )
    accepted=[c for c in candidates if c['accepted']]
    apply_funding_edges(accepted, funding_cache)
    accepted.sort(key=lambda c: (c['signal']['tier'], -float(c['signal'].get('funding_edge',0)), -float(c['signal'].get('vol_ratio',1))))
    for c in accepted:
        sig=c['signal']; sym=c['symbol']; o=c['order']
        notify_event(
            'accepted',
            sym,
            f"🟢 HL bot accepted candidate {sym} {sig['direction'].upper()}\nSignal: {sig.get('kind')} tier={sig.get('tier')} score={sig.get('quality_score','n/a')}\nEntry: {mids.get(sym)}\nSL: {o.get('sl') if o else 'n/a'}\nTP2: {o.get('tp') if o else 'n/a'}",
            cooldown_seconds=900,
        )
    for c in accepted:
        if len(open_states()) >= cfg_max_open(): break
        o=c['order']; sig=c['signal']; sym=c['symbol']
        action='long' if sig['direction']=='long' else 'short'
        cmd=['--symbol',sym,'--action',action,'--price',str(mids[sym]),'--sl',str(o['sl']),'--tp',str(o['tp']),'--tp3',str(o.get('tp3')),'--tp1-pct',str(o.get('tp1_pct',25)),'--ema50',str(o['ema50']),'--st',str(o['st']),'--size-usdc',str(o['size']),'--signal-tier',str(sig.get('tier')),'--signal-kind',str(sig.get('kind'))]
        if sig.get('tp1_full_close'):
            cmd.append('--tp1-full')
        if sig.get('quality_pattern'):
            cmd.extend(['--quality-pattern', str(sig.get('quality_pattern'))])
        if sig.get('pattern_anchors'):
            anchors=sig.get('pattern_anchors') or {}
            primary=str(sig.get('quality_pattern') or '').split('+')[0]
            primary_info=anchors.get(primary) if isinstance(anchors, dict) else None
            if primary_info and primary_info.get('anchor') is not None:
                cmd.extend(['--pattern-anchor', str(primary_info.get('anchor'))])
                if primary_info.get('anchor_type'):
                    cmd.extend(['--pattern-anchor-type', str(primary_info.get('anchor_type'))])
            cmd.extend(['--pattern-anchors', json.dumps(anchors)])
        res=run_exec(cmd)
        if res.returncode==0:
            entries+=1; counts[action]+=1
            notify_event(
                'entry_attempted',
                sym,
                (
                    f"🚀 HL bot entry sent {sym} {action.upper()}\n"
                    f"Signal: {sig.get('kind')} tier={sig.get('tier')} score={sig.get('quality_score','n/a')}\n"
                    f"Entry: {mids.get(sym)}\n"
                    f"SL: {o.get('sl')}\n"
                    f"TP2: {o.get('tp')}\n"
                    f"Size: {o.get('size')} USDC"
                ),
                cooldown_seconds=60,
            )
    cache_note='cached' if corr.get('cached') else 'fresh'
    health=mcp_health()
    report=['# hl_bot report',f'time_utc: {iso()}',f'asia_pause: {asia_pause()} bull_score: {corr["bull"]} bear_score: {corr["bear"]} correlation={cache_note}',f'mcp_health: {health.get("status","unknown")} failures={health.get("consecutive_failures",0)} entries_allowed={entries_allowed}',f'ema_slope_alerts: {len(slope_alerts)}',f'funding_cache: age_s={int(age_seconds(funding_cache.get("generated_at")) or -1)} fresh={funding_cache_fresh(funding_cache)}',f'symbols: {", ".join(syms)}',f'candidates: {len(candidates)} accepted: {len(accepted)} entries_attempted: {entries}','', '## candidates']
    for c in candidates:
        report.append(f"- {c['symbol']} {c['signal']['kind']} {c['signal']['direction']} tier={c['signal']['tier']} score={c['signal'].get('quality_score','n/a')} accepted={c['accepted']} reasons={','.join(c['reasons']) or 'ok'}")
    report.append('\n## open state')
    for s in open_states(): report.append(f"- {s.get('symbol')} {s.get('position')} entry={s.get('entry')} sl={s.get('sl_price')} tp2={s.get('tp2_price')}")
    if len(report)<8: report.append('none')
    (REPORTS/'latest_report.md').write_text('\n'.join(report)+'\n')
    top=[]
    for c in candidates[:6]:
        sig=c['signal']
        reasons=','.join(c['reasons']) or 'ok'
        top.append(f"- {c['symbol']} {sig.get('kind')} {sig.get('direction')} T{sig.get('tier')} score={sig.get('quality_score','n/a')} accepted={c['accepted']} reasons={reasons}")
    hourly_msg='\n'.join([
        '📊 HL bot hourly candidate potential',
        f"Time: {iso()}",
        f"Candidates: {len(candidates)} | Accepted: {len(accepted)} | Entries: {entries}",
        f"Market score: bull={corr['bull']} bear={corr['bear']} ({cache_note})",
        f"Open local positions: {len(open_states())}",
        f"MCP health: {health.get('status','unknown')} failures={health.get('consecutive_failures',0)} entries_allowed={entries_allowed}",
        f"EMA slope alerts this scan: {len(slope_alerts)}",
        'Top candidates:',
        *(top if top else ['- none']),
    ])
    notify_event('hourly_report', 'summary', hourly_msg, cooldown_seconds=3600)
    scan_elapsed=time.monotonic()-scan_started
    slow_threshold=float((CFG.get('scanner',{}) or {}).get('slow_scan_seconds', 200))
    if scan_elapsed > slow_threshold:
        log(f'SCAN_SLOW seconds={scan_elapsed:.1f} threshold={slow_threshold}')
        notify_event('scan_slow', 'main', f'⚠️ HL bot scan slow\nDuration: {scan_elapsed:.1f}s\nThreshold: {slow_threshold:.0f}s', cooldown_seconds=1800)
    log(f'SCAN_DONE candidates={len(candidates)} accepted={len(accepted)} entries={entries}')
if __name__=='__main__': main()
