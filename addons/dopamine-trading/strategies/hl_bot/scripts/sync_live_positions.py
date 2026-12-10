#!/usr/bin/env python3
from __future__ import annotations
import json, os
from datetime import datetime, timezone
from pathlib import Path
from urllib import request
ROOT=Path(__file__).resolve().parents[1]
STATE=ROOT/'state'; STATE.mkdir(exist_ok=True)
INFO=os.environ.get('HL_INFO_URL','https://api.hyperliquid.xyz/info')

def load_env(p):
    try: lines=Path(p).read_text().splitlines()
    except Exception: return
    for line in lines:
        line=line.strip()
        if not line or line.startswith('#') or '=' not in line: continue
        k,v=line.split('=',1); os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
load_env(ROOT/'.env')
skill_root=os.environ.get('DOPAMINE_TRADING_SKILL_ROOT')
if skill_root:
    load_env(Path(skill_root)/'.env')
else:
    load_env(ROOT.parents[1]/'.env')

def post(body):
    req=request.Request(INFO,data=json.dumps(body).encode(),headers={'Content-Type':'application/json'},method='POST')
    with request.urlopen(req,timeout=15) as r: return json.loads(r.read().decode())

def save(p,d):
    t=p.with_suffix(p.suffix+'.tmp'); t.write_text(json.dumps(d,indent=2,sort_keys=True)+'\n'); t.replace(p)

def now(): return datetime.now(timezone.utc).isoformat()
addr=os.environ.get('HYPERLIQUID_ADDRESS') or os.environ.get('HL_ADDRESS')
if not addr: raise SystemExit('missing HYPERLIQUID_ADDRESS')
ch=post({'type':'clearinghouseState','user':addr})
orders=post({'type':'openOrders','user':addr})
mids={k.upper():float(v) for k,v in post({'type':'allMids'}).items()}
count=0
for ap in ch.get('assetPositions',[]):
    p=ap.get('position') or {}
    coin=(p.get('coin') or '').upper()
    szi=float(p.get('szi') or 0)
    if not coin or szi==0: continue
    pos='long' if szi>0 else 'short'
    entry=float(p.get('entryPx') or 0)
    size=abs(szi)
    coin_orders=[o for o in orders if str(o.get('coin')).upper()==coin and o.get('reduceOnly')]
    pxs=[float(o.get('limitPx')) for o in coin_orders]
    if pos=='short':
        sls=[x for x in pxs if x>entry]; tps=[x for x in pxs if x<entry]
        sl=max(sls) if sls else entry*1.06
        tp2=min(tps) if tps else entry-(sl-entry)*2
        tp1=max(tps) if tps else entry-(sl-entry)
    else:
        sls=[x for x in pxs if x<entry]; tps=[x for x in pxs if x>entry]
        sl=min(sls) if sls else entry*0.94
        tp2=max(tps) if tps else entry+(entry-sl)*2
        tp1=min(tps) if tps else entry+(entry-sl)
    st={
        'symbol':coin,'position':pos,'entry':entry,'sl_price':sl,'st_price':sl,
        'tp1_price':tp1,'tp2_price':tp2,'size':float(p.get('positionValue') or 0),
        'coin_size':str(size),'above_ema20_since_entry':False,'tp1_hit':False,
        'opened_at':now(),'updated_at':now(),'dry_run':False,'live':True,
        'source':'sync_live_positions','unrealized_pnl':p.get('unrealizedPnl'),
        'liquidationPx':p.get('liquidationPx'),'protective_orders':coin_orders,
        'last_mid':mids.get(coin)
    }
    save(STATE/f'state_{coin}.json', st)
    count+=1
print(f'synced {count} live positions')
