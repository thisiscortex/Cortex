#!/usr/bin/env python3
from __future__ import annotations
import json, os
from datetime import datetime, timezone
from pathlib import Path
from urllib import request

ROOT=Path(__file__).resolve().parents[1]
INFO=os.environ.get('HL_INFO_URL','https://api.hyperliquid.xyz/info')

def load_config():
    try: return json.loads((ROOT/'config'/'default_config.json').read_text())
    except Exception: return {}

CFG=load_config()
MAX_SYMBOLS=int(os.environ.get('HL_BOT_MAX_SYMBOLS') or CFG.get('scanner',{}).get('max_symbols',25))
MIN_DAY_VOLUME_USD=float(os.environ.get('HL_BOT_MIN_DAY_VOLUME_USD') or CFG.get('scanner',{}).get('min_day_volume_usd',5_000_000))
MIN_OI_USD=float(os.environ.get('HL_BOT_MIN_OPEN_INTEREST_USD') or CFG.get('scanner',{}).get('min_open_interest_usd',1_000_000))
BLACKLIST={str(x).upper() for x in (CFG.get('scanner',{}).get('blacklist') or ['PAXG','FARTCOIN','MORPHO'])}

def post(p):
    req=request.Request(INFO,data=json.dumps(p).encode(),headers={'Content-Type':'application/json'},method='POST')
    with request.urlopen(req,timeout=15) as r: return json.loads(r.read().decode())

def fnum(v, default=0.0):
    try: return float(v or 0)
    except Exception: return default

def atomic_write(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.tmp')
    tmp.write_text(json.dumps(data,indent=2,sort_keys=True)+'\n')
    tmp.replace(path)

meta=post({'type':'metaAndAssetCtxs'})
universe=meta[0].get('universe',[]) if isinstance(meta,list) else meta.get('universe',[])
ctxs=meta[1] if isinstance(meta,list) and len(meta)>1 else []
rows=[]
funding={}
now=datetime.now(timezone.utc).isoformat()
for i,u in enumerate(universe):
    ctx=ctxs[i] if i < len(ctxs) and isinstance(ctxs[i], dict) else {}
    coin=(u.get('name') or u.get('coin') or '').upper()
    if not coin or u.get('isDelisted') or coin in BLACKLIST: continue
    mark=fnum(ctx.get('markPx') or ctx.get('midPx'))
    day_vol=fnum(ctx.get('dayNtlVlm'))
    oi=fnum(ctx.get('openInterest'))
    oi_usd=oi*mark if mark else 0.0
    rate=fnum(ctx.get('funding'))
    funding[coin]=rate
    if day_vol < MIN_DAY_VOLUME_USD or oi_usd < MIN_OI_USD:
        continue
    rows.append({
        'symbol':coin,
        'szDecimals':u.get('szDecimals',4),
        'source':'hyperliquid_meta',
        'volume_usd_24h':day_vol,
        'open_interest':oi,
        'open_interest_usd':oi_usd,
        'mark_px':mark,
        'funding_rate_hourly':rate,
    })
rows.sort(key=lambda x: x.get('volume_usd_24h') or 0, reverse=True)
keep=[]
seen=set()
def add(row):
    sym=(row.get('symbol') or '').upper()
    if sym and sym not in seen:
        keep.append(row); seen.add(sym)
for s in ['BTC','ETH']:
    row=next((x for x in rows if x['symbol']==s), None)
    if not row:
        idx=next((i for i,u in enumerate(universe) if (u.get('name') or u.get('coin') or '').upper()==s), None)
        ctx=ctxs[idx] if idx is not None and idx < len(ctxs) and isinstance(ctxs[idx], dict) else {}
        mark=fnum(ctx.get('markPx') or ctx.get('midPx'))
        oi=fnum(ctx.get('openInterest'))
        row={'symbol':s,'szDecimals':5 if s=='BTC' else 4,'source':'forced','volume_usd_24h':fnum(ctx.get('dayNtlVlm')),'open_interest':oi,'open_interest_usd':oi*mark if mark else 0.0,'mark_px':mark,'funding_rate_hourly':fnum(ctx.get('funding'))}
    add(row)
for r in rows:
    add(r)
    if len(keep)>=MAX_SYMBOLS: break
out={'generated_at':now,'max_symbols':MAX_SYMBOLS,'min_day_volume_usd':MIN_DAY_VOLUME_USD,'min_open_interest_usd':MIN_OI_USD,'blacklist':sorted(BLACKLIST),'symbols':keep[:MAX_SYMBOLS]}
atomic_write(ROOT/'config'/'symbol_list.json', out)
atomic_write(ROOT/'state'/'funding_cache.json', {'generated_at':now,'source':'hyperliquid_metaAndAssetCtxs','funding':funding})
print(json.dumps(out,indent=2,sort_keys=True))
