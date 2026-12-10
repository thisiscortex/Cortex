#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const SIGNALS_URL = 'https://api.blockchain-infos.com/api/v1/signals';
const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      out[args[i].slice(2)] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
    }
  }
  return out;
}

function signalToSide(signalType) {
  const t = String(signalType || '').toLowerCase();
  if ([ 'greendot', 'bigbuy', 'buy' ].includes(t) || t.includes('buy') || t.includes('green')) return 'long';
  if ([ 'reddot', 'bigsell', 'sell' ].includes(t) || t.includes('sell') || t.includes('red')) return 'short';
  return null;
}

function coinFromPair(coinPair) {
  return String(coinPair || '').replace(/USDT$/i, '').replace(/USD$/i, '').toUpperCase();
}

function pnlPct(side, entry, price) {
  if (side === 'long') return ((price - entry) / entry) * 100;
  return ((entry - price) / entry) * 100;
}

function metricPctFromPositionPct(positionPct, metric, leverage) {
  const m = String(metric || 'ROE').toUpperCase();
  if (m === 'ROE' || m === 'PNLROE') {
    const lev = Number(leverage);
    const safeLev = Number.isFinite(lev) && lev > 0 ? lev : 1;
    return Number(positionPct) * safeLev;
  }
  return Number(positionPct);
}

function conditionHit(operator, lhs, rhs) {
  switch (operator) {
    case 'gte': return lhs >= rhs;
    case 'gt': return lhs > rhs;
    case 'lte': return lhs <= rhs;
    case 'lt': return lhs < rhs;
    case 'eq': return lhs === rhs;
    default: return false;
  }
}

function parseTrendValue(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 'neutral';
  return n > 0 ? 'bullish' : 'bearish';
}

function desiredTrendForSide(side) {
  return side === 'long' ? 'bullish' : 'bearish';
}

function applyTrendModeFilter(signals, mode, direction = 'long') {
  const trendState = new Map(); // key BTCUSD:tf -> bullish/bearish
  const out = [];
  const sorted = [...signals].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const modeNorm = String(mode || 'conservative').toLowerCase();

  for (const s of sorted) {
    const st = String(s.signalType || '').toLowerCase();
    const pair = String(s.coinPair || '').toUpperCase();
    const tf = String(s.resolution || '');

    if (st === 'trend' && pair === 'BTCUSD') {
      trendState.set(`BTCUSD:${tf}`, parseTrendValue(s.indicatorType));
      continue;
    }

    const side = signalToSide(st);
    if (!side) continue;
    if (direction === 'long' && side !== 'long') continue;
    if (direction === 'short' && side !== 'short') continue;

    // free mode: ignore trend filter entirely
    if (modeNorm === 'free') {
      out.push(s);
      continue;
    }

    const desired = desiredTrendForSide(side);
    const same = trendState.get(`BTCUSD:${tf}`);
    if (!same || same !== desired) continue;

    if (modeNorm === 'conservative' && tf === '1m') {
      const next = trendState.get('BTCUSD:7m');
      if (next && next !== desired) continue;
    }

    out.push(s);
  }

  return out;
}

async function fetchSignalsWindow(nowMs, lookbackHours) {
  const since = nowMs - Number(lookbackHours || 24) * 60 * 60 * 1000;
  const all = [];
  for (let page = 1; page <= 100; page++) {
    const r = await fetch(`${SIGNALS_URL}?page=${page}`);
    if (!r.ok) throw new Error(`signals page ${page} failed ${r.status}`);
    const j = await r.json();
    const arr = Array.isArray(j.data) ? j.data : [];
    if (arr.length === 0) break;

    let olderSeen = false;
    for (const s of arr) {
      const ts = Date.parse(s.createdAt);
      if (!Number.isFinite(ts)) continue;
      if (ts < since) {
        olderSeen = true;
        continue;
      }
      all.push(s);
    }
    if (olderSeen) break;
  }
  return all;
}

async function fetchCandles(coin, startMs, endMs) {
  const payload = { type: 'candleSnapshot', req: { coin, startTime: startMs, endTime: endMs, interval: '1m' } };
  const r = await fetch(HL_INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  if (!r.ok) throw new Error(`candles ${coin} failed ${r.status}`);
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

function simulateTrade(signal, candles, rules, feeModel, nowMs, opts = {}) {
  const side = signalToSide(signal.signalType);
  if (!side) return null;

  const entry = Number(signal.price);
  if (!Number.isFinite(entry) || entry <= 0) return null;

  const t0 = Date.parse(signal.createdAt);
  if (!Number.isFinite(t0)) return null;
  const tEnd = Math.min(nowMs, t0 + 24 * 60 * 60 * 1000);

  const stream = candles.filter(c => Number(c.t) >= t0 && Number(c.t) <= tEnd);
  if (stream.length === 0) return null;

  let remaining = 1.0;
  let localSl = null;
  const triggered = new Set();
  const exits = [];

  const entryFee = Number(feeModel.entryFeePct || 0);
  const exitFee = Number(feeModel.exitFeePct || 0);
  const slippage = Number(feeModel.slippagePct || 0);
  const metric = String(opts.metric || 'ROE').toUpperCase();
  const leverage = Number(opts.leverage || 1);
  let netPnl = -entryFee; // entry fee once on full size (in pct points of configured metric)

  const positionRules = rules.filter(r => Array.isArray(r.position) && r.position.includes(side));

  for (const c of stream) {
    const high = Number(c.h), low = Number(c.l), close = Number(c.c);
    if (![high, low, close].every(Number.isFinite)) continue;

    const favorablePx = side === 'long' ? high : low;
    const adversePx = side === 'long' ? low : high;

    const grossFavPos = pnlPct(side, entry, favorablePx);
    const grossAdvPos = pnlPct(side, entry, adversePx);
    const grossFav = metricPctFromPositionPct(grossFavPos, metric, leverage);
    const grossAdv = metricPctFromPositionPct(grossAdvPos, metric, leverage);
    const netFav = grossFav - (entryFee + exitFee + slippage);
    const netAdv = grossAdv - (entryFee + exitFee + slippage);

    for (const r of positionRules) {
      if (triggered.has(r.id)) continue;
      const target = Number(r?.doWhen?.pnl);
      if (!Number.isFinite(target)) continue;
      if (!conditionHit(r?.doWhen?.operator, netFav, target)) continue;

      triggered.add(r.id);
      const action = r?.action?.type;
      const value = Number(r?.action?.value);
      if (action === 'SET_SL' && Number.isFinite(value)) {
        localSl = value;
      } else if (action === 'CLOSE' && Number.isFinite(value) && remaining > 0) {
        const cut = Math.max(0, Math.min(remaining, remaining * (value / 100)));
        const grossAtClosePos = pnlPct(side, entry, close);
        const grossAtClose = metricPctFromPositionPct(grossAtClosePos, metric, leverage);
        netPnl += cut * (grossAtClose - (exitFee + slippage));
        remaining -= cut;
        exits.push({ kind: 'RULE_CLOSE', ruleId: r.id, pct: value, at: c.t, price: close });
        if (remaining <= 1e-9) {
          return { netPnlPct: netPnl, remaining: 0, exits, side, signalType: signal.signalType, resolution: signal.resolution, coinPair: signal.coinPair };
        }
      }
    }

    if (localSl !== null && remaining > 0 && netAdv <= localSl) {
      const grossAtSlPos = pnlPct(side, entry, adversePx);
      const grossAtSl = metricPctFromPositionPct(grossAtSlPos, metric, leverage);
      netPnl += remaining * (grossAtSl - (exitFee + slippage));
      exits.push({ kind: 'LOCAL_SL', sl: localSl, at: c.t, price: adversePx });
      remaining = 0;
      return { netPnlPct: netPnl, remaining: 0, exits, side, signalType: signal.signalType, resolution: signal.resolution, coinPair: signal.coinPair };
    }
  }

  if (remaining > 0) {
    const last = Number(stream[stream.length - 1].c);
    const grossPos = pnlPct(side, entry, last);
    const gross = metricPctFromPositionPct(grossPos, metric, leverage);
    netPnl += remaining * (gross - (exitFee + slippage));
    exits.push({ kind: 'TIMEOUT', at: Number(stream[stream.length - 1].t), price: last });
  }

  return { netPnlPct: netPnl, remaining, exits, side, signalType: signal.signalType, resolution: signal.resolution, coinPair: signal.coinPair };
}

function summarize(results, keyFn) {
  const m = new Map();
  for (const r of results) {
    const k = keyFn(r);
    if (!m.has(k)) m.set(k, { k, n: 0, wins: 0, net: 0 });
    const s = m.get(k);
    s.n += 1;
    if (r.netPnlPct > 0) s.wins += 1;
    s.net += r.netPnlPct;
  }
  return [...m.values()].map(x => ({
    key: x.k,
    trades: x.n,
    winRatePct: Number(((x.wins / x.n) * 100).toFixed(2)),
    netPnlPctSum: Number(x.net.toFixed(4)),
    avgNetPnlPct: Number((x.net / x.n).toFixed(4)),
  })).sort((a,b)=>b.netPnlPctSum-a.netPnlPctSum);
}

async function main() {
  const args = parseArgs();
  const configPath = path.resolve(process.cwd(), args.config || './config/service.json');
  const rulesPath = path.resolve(process.cwd(), args.rules || './config/rules.json');
  const outPath = path.resolve(process.cwd(), args.out || './backtest-24h-report.json');

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const rulesRoot = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  const rules = Array.isArray(rulesRoot.rules) ? rulesRoot.rules : [];
  const nowMs = Date.now();

  const lookbackHours = Number(args.lookbackHours || 24);
  const signals = await fetchSignalsWindow(nowMs, lookbackHours);
  const excluded = String(args.excludeSignalTypes || '').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
  const direction = String(args.direction || config?.signalSource?.filters?.direction || 'long').toLowerCase();
  const mode = String(args.mode || config?.trendFilter?.directionPolicy || 'conservative').toLowerCase();
  const allowedTfArg = args.timeframes ? String(args.timeframes).split(',').map(s=>s.trim().toLowerCase()).filter(Boolean) : [];
  const allowedTf = allowedTfArg.length > 0 ? allowedTfArg : (config?.signalSource?.filters?.allowedResolutions || []).map(s=>s.toLowerCase());

  const prefiltered = signals.filter(s => {
    const st = String(s.signalType || '').toLowerCase();
    if (st === 'trend') return true;
    if (!signalToSide(st)) return false;
    if (excluded.includes(st)) return false;
    if (allowedTf.length > 0 && !allowedTf.includes(String(s.resolution || '').toLowerCase())) return false;
    return true;
  });

  const tradable = applyTrendModeFilter(prefiltered, mode, direction);

  const coins = [...new Set(tradable.map(s => coinFromPair(s.coinPair)).filter(Boolean))];
  const since = nowMs - 24*60*60*1000;
  const candleMap = new Map();
  for (const c of coins) {
    try {
      const candles = await fetchCandles(c, since, nowMs);
      candleMap.set(c, candles);
    } catch {
      candleMap.set(c, []);
    }
  }

  const metric = String(args.metric || config?.risk?.rulesPnlMetric || 'ROE').toUpperCase();
  const leverage = Number(args.leverage || config?.risk?.maxLeverage || 1);

  const results = [];
  for (const s of tradable) {
    const coin = coinFromPair(s.coinPair);
    const candles = candleMap.get(coin) || [];
    const sim = simulateTrade(s, candles, rules, config.risk?.feeModel || {}, nowMs, { metric, leverage });
    if (sim) results.push(sim);
  }

  const overall = {
    trades: results.length,
    wins: results.filter(r => r.netPnlPct > 0).length,
    winRatePct: results.length ? Number((results.filter(r => r.netPnlPct > 0).length / results.length * 100).toFixed(2)) : 0,
    netPnlPctSum: Number(results.reduce((a,b)=>a+b.netPnlPct,0).toFixed(4)),
    avgNetPnlPct: results.length ? Number((results.reduce((a,b)=>a+b.netPnlPct,0)/results.length).toFixed(4)) : 0,
  };

  const bySignalType = summarize(results, r => String(r.signalType || '').toLowerCase());
  const byTimeframe = summarize(results, r => String(r.resolution || '').toLowerCase());

  const report = {
    generatedAt: new Date(nowMs).toISOString(),
    lookbackHours,
    source: SIGNALS_URL,
    pnlMetricForRules: metric,
    leverageUsed: leverage,
    trendMode: mode,
    direction,
    notes: [
      'Rules evaluated on net PnL using feeModel from service config.',
      `Configured rule metric: ${metric} (${metric === 'ROE' || metric === 'PNLROE' ? 'position% x leverage' : 'position%'}).`,
      'Simulation uses 1m candles and intrabar favorable/adverse checks.',
      'Signals are filtered by BTC trend mode (normal/conservative) before simulation.',
      'This is a deterministic candle-level backtest, not tick-level execution.'
    ],
    totals: overall,
    bySignalType,
    byTimeframe,
  };

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e)=>{ console.error(e); process.exit(1); });
