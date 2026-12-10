#!/usr/bin/env python3
from __future__ import annotations
import json, subprocess, sys, time
from datetime import datetime, timezone
from pathlib import Path
from urllib import request

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / 'config' / 'default_config.json'
STATE = ROOT / 'state'
LOG = ROOT / 'logs' / 'fib-hl-scanner.log'
INFO = 'https://api.hyperliquid.xyz/info'
EXEC = [sys.executable, str(ROOT / 'execute.py')]


def utcnow(): return datetime.now(timezone.utc).isoformat()
def log(msg: str):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    line = f"{utcnow()} {msg}"
    print(line)
    with LOG.open('a') as f: f.write(line + '\n')

def load_json(p: Path, default):
    try: return json.loads(p.read_text())
    except Exception: return default

def save_json(p: Path, data):
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + '.tmp')
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + '\n')
    tmp.replace(p)

def cfg(): return load_json(CONFIG, {})
def post(payload):
    req = request.Request(INFO, data=json.dumps(payload).encode(), headers={'Content-Type':'application/json'}, method='POST')
    with request.urlopen(req, timeout=20) as r: return json.loads(r.read().decode())

def base_of(s): return str(s or '').upper().replace('-PERP','').replace('USDT','').replace('USD','')
def state_path(kind, key): return STATE / f"fib_{kind}_{key}.json"
def open_state_exists(sym): return (STATE / f"state_{sym.upper()}.json").exists()

def notify(text):
    try: subprocess.run(['node', str(ROOT/'scripts'/'notify_telegram.js'), text], cwd=ROOT, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception: pass

def notify_once(kind, key, text, cooldown=0):
    p = STATE / f"notify_fib_{kind}_{key}.json"
    old = load_json(p, None)
    now = time.time()
    if old and cooldown and now - float(old.get('ts', 0) or 0) < cooldown: return False
    notify(text)
    save_json(p, {'ts': now, 'text': text})
    return True

def fetch_candles(sym, interval, bars):
    interval_ms = 4*60*60*1000 if interval == '4h' else 60*60*1000
    end = int(time.time()*1000)
    start = end - (bars + 5) * interval_ms
    data = post({'type':'candleSnapshot','req':{'coin':base_of(sym),'startTime':start,'endTime':end,'interval':interval}})
    out=[]
    for c in data if isinstance(data, list) else []:
        try: out.append({'t':int(c['t']),'o':float(c['o']),'h':float(c['h']),'l':float(c['l']),'c':float(c['c']),'v':float(c.get('v', 0) or 0)})
        except Exception: pass
    return out[-bars:]

def ema(values, period):
    vals = [float(v) for v in values if v is not None]
    if not vals: return []
    k = 2.0 / (float(period) + 1.0)
    out = [vals[0]]
    for v in vals[1:]:
        out.append(v * k + out[-1] * (1.0 - k))
    return out

def sma(values):
    vals = [float(v) for v in values if v is not None]
    if not vals: return None
    return sum(vals) / len(vals)

def in_session(candle_ms, start_hour, end_hour):
    try:
        hour = datetime.fromtimestamp(int(candle_ms) / 1000, tz=timezone.utc).hour
        start_hour, end_hour = int(start_hour), int(end_hour)
        if start_hour == end_hour:
            return True
        if start_hour < end_hour:
            return start_hour <= hour < end_hour
        return hour >= start_hour or hour < end_hour
    except Exception:
        return False

def fib_wick_rejection(last, level, direction):
    """Require a wick through the Fib level and a close back on the trade side."""
    try:
        o, h, l, c = float(last['o']), float(last['h']), float(last['l']), float(last['c'])
        level = float(level)
    except Exception:
        return False
    if direction == 'long':
        return l <= level <= h and c > level
    return l <= level <= h and c < level

def compute_signal(sym, tf, candles, fc):
    lookback = max(10, int(fc.get('lookback_bars', 100)))
    recent = candles[-lookback:]
    if len(recent) < min(20, lookback): return None
    hi_idx, hi_val = max(enumerate(recent), key=lambda x: x[1]['h'])
    lo_idx, lo_val = min(enumerate(recent), key=lambda x: x[1]['l'])
    hi, lo = hi_val['h'], lo_val['l']
    swing = hi - lo
    if swing <= 0 or lo <= 0: return None
    swing_pct = swing / lo * 100
    if swing_pct < float(fc.get('min_swing_pct_of_low', 0.5)): return None
    last = recent[-1]
    price = last['c']
    direction = 'long' if lo_idx < hi_idx else 'short'

    # EMA50 bias filter: only trade with price on the correct side of 1H/TF trend.
    ema_period = int(fc.get('ema_period', 50))
    if fc.get('ema50_bias_enabled', True):
        closes = [c['c'] for c in recent]
        es = ema(closes, ema_period)
        if len(es) < ema_period:
            return None
        ema50 = es[-1]
        if direction == 'long' and not (price > ema50):
            return None
        if direction == 'short' and not (price < ema50):
            return None
    else:
        ema50 = None

    # Optional stronger EMA200 trend filter for Fib sniper entries.
    if fc.get('ema200_bias_enabled', False):
        closes = [c['c'] for c in candles]
        es200 = ema(closes, 200)
        if len(es200) < 200:
            return None
        ema200 = es200[-1]
        if direction == 'long' and not (price > ema200):
            return None
        if direction == 'short' and not (price < ema200):
            return None
    else:
        ema200 = None

    # Inducement/sweep filter: the swing extreme must have swept prior liquidity.
    if fc.get('inducement_enabled', True):
        induce_lookback = int(fc.get('inducement_lookback', 20))
        if direction == 'short':
            prev_start = max(0, hi_idx - induce_lookback)
            if hi_idx <= prev_start:
                return None
            prev_high = max(c['h'] for c in recent[prev_start:hi_idx])
            if hi <= prev_high:
                return None
        else:
            prev_start = max(0, lo_idx - induce_lookback)
            if lo_idx <= prev_start:
                return None
            prev_low = min(c['l'] for c in recent[prev_start:lo_idx])
            if lo >= prev_low:
                return None

    ratios = [float(x) for x in fc.get('check_fib_ratios', [0.882, 0.941])]
    near_pct = float(fc.get('near_pct', 0.75))
    hits=[]
    for r in ratios:
        level = hi - r*swing if direction == 'long' else lo + r*swing
        touched = last['l'] <= level <= last['h']
        dist = abs(last['c'] - level) / level * 100 if level > 0 else 999
        if dist <= near_pct or touched:
            hits.append({'ratio':r,'level':level,'distance_pct':dist,'touched':touched})
    if not hits: return None
    hit = sorted(hits, key=lambda x: x['distance_pct'])[0]

    if fc.get('wick_rejection_enabled', True) and not fib_wick_rejection(last, hit['level'], direction):
        return None

    if fc.get('volume_filter_enabled', False):
        vol_window = int(fc.get('volume_sma_window', 20))
        vol_mult = float(fc.get('volume_sma_mult', 1.5))
        prev_vols = [c.get('v') for c in recent[-(vol_window + 1):-1]]
        vol_sma = sma(prev_vols)
        last_vol = float(last.get('v') or 0)
        if vol_sma is None or vol_sma <= 0 or last_vol < vol_sma * vol_mult:
            return None
    else:
        vol_sma = None
        last_vol = float(last.get('v') or 0)

    if fc.get('session_filter_enabled', False):
        start_hour = int(fc.get('session_start_utc_hour', 6))
        end_hour = int(fc.get('session_end_utc_hour', 20))
        if not in_session(last['t'], start_hour, end_hour):
            return None
    tp_ratio = float(fc.get('tp_fib_ratio', 0.618))
    tp = hi - tp_ratio*swing if direction == 'long' else lo + tp_ratio*swing
    sl = lo * 0.990 if direction == 'long' else hi * 1.010
    sl_dist = abs(price - sl) / price if price > 0 else 999
    min_sl = float(fc.get('min_sl_distance_pct', 0.01))
    max_sl = float(fc.get('max_sl_distance_pct', 0.08))
    if fc.get('sl_distance_filter_enabled', True) and not (min_sl <= sl_dist <= max_sl):
        return None
    return {
        'id': f"fib-{base_of(sym)}-{tf}-{str(hit['ratio']).replace('.','')}-{last['t']}",
        'symbol': base_of(sym), 'timeframe': tf, 'direction': direction,
        'price': price, 'fib_ratio': hit['ratio'], 'fib_level': round(hit['level'], 8),
        'fib_touched': bool(hit['touched']), 'distance_pct': round(hit['distance_pct'], 4),
        'candle_time': last['t'], 'candle_age_ms': max(0, int(time.time()*1000) - int(last['t'])),
        'candle_open': last['o'], 'candle_high': last['h'], 'candle_low': last['l'], 'candle_close': last['c'],
        'swing_high': hi, 'swing_low': lo, 'swing_pct': round(swing_pct, 4),
        'sl': round(sl, 8), 'sl_distance_pct': round(sl_dist * 100, 4), 'tp': round(tp, 8), 'tp_ratio': tp_ratio,
        'ema50': round(ema50, 8) if ema50 is not None else None,
        'ema200': round(ema200, 8) if ema200 is not None else None,
        'volume': round(last_vol, 8), 'volume_sma20': round(vol_sma, 8) if vol_sma is not None else None,
        'size_usdc': float(fc.get('btc_size_usdc', 150) if base_of(sym) == 'BTC' else fc.get('size_usdc', 100)),
    }

def live_positions():
    try:
        # execute.py already has reconcile, but use info directly for same-coin gate.
        import os
        wallet = os.environ.get('HL_WALLET_ADDRESS') or os.environ.get('HYPERLIQUID_WALLET_ADDRESS')
        if not wallet: return set()
        ch = post({'type':'clearinghouseState','user':wallet})
        out=set()
        for ap in ch.get('assetPositions', []):
            p = ap.get('position') or {}
            if abs(float(p.get('szi') or 0)) > 0: out.add(base_of(p.get('coin')))
        return out
    except Exception:
        return set()

def run_exec(args):
    cmd = EXEC + args + ['--confirm-live']
    log('EXEC ' + ' '.join(cmd))
    return subprocess.run(cmd, cwd=ROOT, text=True, capture_output=True, timeout=90)

def main():
    if (ROOT / 'STOP').exists():
        log('STOP_FILE_PRESENT fib_hl_scanner skipped')
        return
    c = cfg(); fc = c.get('fib_hl_scanner', {}) or {}
    if not fc.get('enabled', True):
        log('disabled')
        return 0
    syms = [base_of(r.get('symbol')) for r in load_json(ROOT/'config'/'symbol_list.json', {'symbols':[]}).get('symbols', [])]
    syms = [s for s in syms if s]
    if not syms: syms = ['BTC','ETH']
    syms = syms[:int((c.get('scanner') or {}).get('max_symbols', 20))]
    tfs = fc.get('timeframes', ['1h','4h'])
    trade_ratios = [float(x) for x in fc.get('trade_fib_ratios', [0.941])]
    min_age = int(fc.get('min_candle_age_for_trade_ms', 20*60*1000))
    cooldown = int(fc.get('cooldown_seconds', 6*60*60))
    live = live_positions()
    emitted = 0
    for sym in syms:
        for tf in tfs:
            try:
                bars_needed = int(fc.get('lookback_bars', 100))
                if fc.get('ema200_bias_enabled', False):
                    bars_needed = max(bars_needed, 220)
                if fc.get('volume_filter_enabled', False):
                    bars_needed = max(bars_needed, int(fc.get('volume_sma_window', 20)) + 5)
                sig = compute_signal(sym, tf, fetch_candles(sym, tf, bars_needed), fc)
                if not sig: continue
                key = f"{sym}_{tf}_{str(sig['fib_ratio']).replace('.','')}"
                direction_txt = sig['direction'].upper()
                msg = (f"{'🟢' if sig['direction']=='long' else '🔴'} HL bot Fib {sig['fib_ratio']:.3f} {direction_txt}\n"
                       f"{sym} {tf}\nPrice: {sig['price']}\nLevel: {sig['fib_level']}\nDist: {sig['distance_pct']}%\nStatus: ")
                if not any(abs(sig['fib_ratio']-r)<1e-9 for r in trade_ratios):
                    notify_once('check', key, msg + 'check only — no entry', cooldown)
                    log(f"check-only {sig['id']}")
                    continue
                if not sig['fib_touched']:
                    notify_once('near', key, msg + '94.1 nearby — waiting touch', 900)
                    log(f"wait-touch {sig['id']}")
                    continue
                if sig['candle_age_ms'] < min_age:
                    left = int((min_age - sig['candle_age_ms'] + 59999)//60000)
                    notify_once('age', key, msg + f'94.1 touched — waiting {left}m candle age', 900)
                    log(f"wait-age {sig['id']} ageMs={sig['candle_age_ms']} minAgeMs={min_age}")
                    continue
                seen = load_json(state_path('last', key), {})
                if seen.get('id') == sig['id']: continue
                if sym in live or open_state_exists(sym):
                    notify_once('blocked', key, msg + 'blocked — position already exists', 900)
                    log(f"blocked {sig['id']} already_open")
                    continue
                save_json(state_path('last', key), {'id': sig['id'], 'at': utcnow(), 'signal': sig})
                action = 'long' if sig['direction'] == 'long' else 'short'
                res = run_exec(['--symbol', sym, '--action', action, '--price', str(sig['price']), '--sl', str(sig['sl']), '--tp', str(sig['tp']), '--tp3', str(sig['tp']), '--tp1-pct', str(fc.get('tp1_close_pct', 50)), '--ema50', str(sig['fib_level']), '--st', str(sig['sl']), '--size-usdc', str(sig['size_usdc']), '--signal-tier', '2', '--signal-kind', 'FIB_941_HL'])
                if res.returncode == 0:
                    emitted += 1
                    notify_once('entry', key, msg + f"entry sent\nSL: {sig['sl']}\nTP 61.8: {sig['tp']}\nSize: {sig['size_usdc']} USDC", 60)
                    log(f"emitted {sig['id']} {action} {sym} {tf} fib={sig['fib_ratio']} price={sig['price']} level={sig['fib_level']}")
                else:
                    log(f"exec-failed {sig['id']} rc={res.returncode} stdout={res.stdout[-500:]} stderr={res.stderr[-500:]}")
            except Exception as e:
                log(f"scan-error {sym} {tf}: {type(e).__name__}: {e}")
            time.sleep(float(fc.get('request_delay_seconds', 0.5)))
    log(f"scan complete symbols={len(syms)} emitted={emitted}")
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
