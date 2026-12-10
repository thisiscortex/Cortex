#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const fetch = require('node-fetch');
const { createHyperliquidSdk } = require('../lib/hl-core/client');
const { createOperationQueue } = require('../lib/state-operation-queue');
const { listenTradingViewWebhook } = require('../lib/tradingview/webhook-server');
const { requireLiveExecution } = require('../lib/live-safety');
require('dotenv').config();

// Cortex stores the public address and optional API-wallet signing key outside
// the replaceable runtime. Direct shell environment variables and a project
// .env keep precedence because dotenv never overwrites values by default.
const cortexExecutionEnv = process.env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE
  || path.resolve(__dirname, '..', '..', 'data', 'execution.env');
if (fs.existsSync(cortexExecutionEnv)) require('dotenv').config({ path: cortexExecutionEnv });
const cortexPublicConfig = path.resolve(path.dirname(cortexExecutionEnv), 'config.json');
if (!process.env.HYPERLIQUID_ADDRESS && fs.existsSync(cortexPublicConfig)) {
  try {
    const value = JSON.parse(fs.readFileSync(cortexPublicConfig, 'utf8'));
    if (typeof value.publicAddress === 'string') process.env.HYPERLIQUID_ADDRESS = value.publicAddress;
  } catch {}
}

function argValue(name, fallback) {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function resolveFrom(baseFile, value) {
  if (!value) return null;
  return path.isAbsolute(value) ? value : path.resolve(path.dirname(baseFile), value);
}

const configPath = path.resolve(process.cwd(), argValue('--config', './config/service.json'));
const rulesPath = path.resolve(process.cwd(), argValue('--rules', './config/rules.json'));

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const rulesRoot = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
if (!rulesRoot || !Array.isArray(rulesRoot.rules)) throw new Error('rules.json must use strict format: {"rules":[...]}');
const rules = rulesRoot.rules;

const stateFile = resolveFrom(configPath, config.runtime.stateFile || './positions-state.json');
const logFile = resolveFrom(configPath, config.runtime.logFile || '../service.log');
const signalSeen = new Map();
let lastMonitorNotifyAt = 0;
let lastDiagnosticAt = 0;
const trendState = new Map();
let signalWs = null;
let lastWsMessageAt = 0;
let lastWsRestartAt = 0;
const invalidTrendAlertAt = new Map();
const SIGNALS_API_URL = 'https://api.blockchain-infos.com/api/v1/signals';
let signalJsonlOffset = 0;
let signalJsonlRemainder = '';
let signalJsonlMissingLoggedAt = 0;
let signalJsonlPolling = false;
let tradingViewWebhook = null;
const enqueueStateOperation = createOperationQueue();
let monitorLoopPending = false;

const traceLevelArg = argValue('--trace-level', null);
if (traceLevelArg !== null) {
  const v = Number(traceLevelArg);
  if (Number.isInteger(v) && v >= 0 && v <= 3) {
    config.notifications = config.notifications || {};
    config.notifications.level = v;
  }
}

const walletAddress = process.env[config.hyperliquid.walletAddressEnv];
const privateKey = process.env[config.hyperliquid.privateKeyEnv];
if (!walletAddress) throw new Error(`Missing public account address ${config.hyperliquid.walletAddressEnv}`);
if (config.dryRun !== true) {
  requireLiveExecution(
    config,
    process.env,
    'Live service startup is locked. Keep dryRun=true, or explicitly set execution.allowLive=true and DOPAMINE_ALLOW_LIVE=1 after risk review.',
  );
  if (!privateKey) throw new Error(`Missing live signing credential ${config.hyperliquid.privateKeyEnv}`);
}

const maxLevArg = argValue('--max-leverage', null);
if (maxLevArg) {
  const v = Number(maxLevArg);
  if (Number.isFinite(v) && v > 0) config.risk.maxLeverage = v;
}

const signalModeArg = (argValue('--signal-mode', '') || '').toLowerCase();
if (['long', 'short', 'both'].includes(signalModeArg)) {
  config.signalSource.filters = config.signalSource.filters || {};
  config.signalSource.filters.direction = signalModeArg;
}
const tfArg = argValue('--timeframes', null);
if (tfArg) {
  config.signalSource.filters = config.signalSource.filters || {};
  config.signalSource.filters.allowedResolutions = tfArg
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

const sdk = createHyperliquidSdk({ privateKey, walletAddress, testnet: false, enableWs: false });

let metaCache = null;
let tradablePerpSet = null;
let assetIdToCoinMap = new Map();
async function loadMeta() {
  if (!metaCache) {
    metaCache = await sdk.info.perpetuals.getMeta();
    const u = Array.isArray(metaCache?.universe) ? metaCache.universe : [];
    tradablePerpSet = new Set(
      u.map((x) => {
        const n = String(x.name || '').toUpperCase();
        return n.endsWith('-PERP') ? n : `${n}-PERP`;
      })
    );
    assetIdToCoinMap = new Map();
    u.forEach((x, i) => {
      const n = String(x.name || '').toUpperCase();
      const coin = n.endsWith('-PERP') ? n : `${n}-PERP`;
      assetIdToCoinMap.set(String(i), coin);
    });
  }
  return metaCache;
}

function enrichErrorWithCoin(errorMessage, fallbackCoin) {
  const msg = String(errorMessage || 'unknown error');
  const m = msg.match(/asset=(\d+)/i);
  if (!m) return fallbackCoin ? `${msg} coin=${fallbackCoin}` : msg;
  const coin = assetIdToCoinMap.get(String(m[1])) || fallbackCoin;
  return coin ? `${msg} coin=${coin}` : msg;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
  catch { return { positions: {}, triggeredRules: {} }; }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  fs.appendFileSync(logFile, `${line}\n`);
}

async function sendTelegram(message) {
  if (!config.telegram?.enabled) return;
  const token = process.env[config.telegram.tokenEnv];
  const chatId = process.env[config.telegram.chatIdEnv];
  if (!token || !chatId) {
    log('telegram disabled at runtime: missing token/chat id env');
    return;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message })
    });
    const j = await r.json();
    if (!j?.ok) log(`telegram send failed: ${j?.description || 'unknown error'}`);
  } catch (e) {
    log(`telegram send exception: ${e.message}`);
  }
}

const TRACE_LEVEL_EVENTS = {
  0: new Set([
    'service_start',
    'signal_received',
    'signal_filtered',
    'unknown_signal',
    'open_attempt',
    'open_success',
    'open_error',
    'position_filled',
    'rule_trigger',
    'close_attempt',
    'close_success',
    'close_error',
    'pending_timeout_cancel',
    'pending_trend_cancel',
    'monitor_pending_fill',
    'monitor_snapshot',
    'diagnostic_snapshot',
  ]),
  1: new Set([
    'service_start',
    'unknown_signal',
    'open_attempt',
    'open_success',
    'open_error',
    'position_filled',
    'rule_trigger',
    'close_attempt',
    'close_success',
    'close_error',
    'pending_timeout_cancel',
    'pending_trend_cancel',
    'diagnostic_snapshot',
  ]),
  2: new Set([
    'service_start',
    'unknown_signal',
    'open_success',
    'open_error',
    'rule_trigger',
    'close_success',
    'close_error',
    'pending_timeout_cancel',
    'pending_trend_cancel',
  ]),
  3: new Set([
    'service_start',
    'unknown_signal',
    'open_error',
    'close_error',
  ]),
};

function notifEnabled(eventName) {
  const level = Number(config.notifications?.level ?? 0);
  const bucket = TRACE_LEVEL_EVENTS[level] || TRACE_LEVEL_EVENTS[0];
  return bucket.has(eventName);
}

function emojiForEvent(eventName) {
  const e = String(eventName || '').toLowerCase();
  if (e.includes('error')) return '⚠️';
  if (e.includes('signal')) return '📡';
  if (e.includes('attempt') || e.includes('pending')) return '⏳';
  if (e.includes('success') || e.includes('filled')) return '✅';
  if (e.includes('trend')) return '📈';
  if (e.includes('diagnostic') || e.includes('snapshot')) return '📊';
  if (e.includes('conflict') || e.includes('block')) return '🔒';
  return 'ℹ️';
}

function humanizeNotificationMessage(eventName, message) {
  const m = String(message || '');
  const e = String(eventName || '').toLowerCase();

  if (e === 'service_start') {
    return `Service started. ${m.replace(/^Starting service\.\s*/i, '')}`;
  }

  if (e === 'open_attempt') {
    return m
      .replace(/^OPEN attempt\s+/i, 'Entry attempt ')
      .replace(/\ssignal=/i, ' · signal=')
      .replace(/\stf=/i, ' · tf=');
  }

  if (e === 'open_success') {
    return m
      .replace(/^\[(LIVE|DRY_RUN)\]\s*OPEN ORDER PLACED \((maker|market)\)\s*/i, (_, mode, emode) => mode === 'LIVE' ? `Entry order placed (${emode}, live) ` : `Entry order simulated (${emode}) `)
      .replace(/\s+usd=/i, ' · size=')
      .replace(/\s+lev=/i, ' · lev=')
      .replace(/\s+ttl=/i, ' · ttl=');
  }

  if (e === 'monitor_pending_fill') {
    return m.replace(/order placed but no live position yet \(likely not filled yet\)/i, 'order pending fill');
  }

  if (e === 'pending_timeout_cancel') {
    return m
      .replace(/pending timeout reached -> cancel/i, 'pending timeout reached → order canceled')
      .replace(/orphan open order canceled/i, 'orphan open order canceled');
  }

  if (e === 'close_success') {
    return m.replace(/close confirmed \(position no longer live\)/i, 'position closed (confirmed)');
  }

  if (e === 'signal_filtered') {
    return m.replace(/^FILTERED signal\s+/i, 'Signal ignored ');
  }

  if (e === 'unknown_signal') {
    return m.replace(/^UNKNOWN signalType\s+/i, 'Unknown signal type: ');
  }

  if (e === 'trend_mismatch') {
    return m.replace(/^IGNORE trend_mismatch\s+/i, 'Trend mismatch, entry ignored ');
  }

  return m;
}

function formatNotif(eventName, message) {
  const icon = emojiForEvent(eventName);
  const label = String(eventName || 'event').toUpperCase();
  const body = humanizeNotificationMessage(eventName, message);
  return `${icon} ${label}\n${body}`;
}

async function notify(eventName, message) {
  if (!notifEnabled(eventName)) return;
  await sendTelegram(formatNotif(eventName, message));
}

async function forceNotify(eventName, message) {
  await sendTelegram(formatNotif(eventName, message));
}

function parseTrendValue(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 'neutral';
  return n > 0 ? 'bullish' : 'bearish';
}

async function hydrateTrendStateFromApi() {
  const tfCfg = config.trendFilter || {};
  if (tfCfg.enabled === false) return;

  const trendPair = String(tfCfg.trendCoinPair || 'BTCUSD').toUpperCase();
  const lookbackMs = 48 * 60 * 60 * 1000;
  const since = Date.now() - lookbackMs;
  const latestByTf = new Map();

  for (let page = 1; page <= 120; page++) {
    let arr = [];
    try {
      const r = await fetch(`${SIGNALS_API_URL}?page=${page}`);
      if (!r.ok) break;
      const j = await r.json();
      arr = Array.isArray(j?.data) ? j.data : [];
    } catch {
      break;
    }
    if (!arr.length) break;

    let olderSeen = false;
    for (const s of arr) {
      const ts = Date.parse(s?.createdAt);
      if (!Number.isFinite(ts)) continue;
      if (ts < since) {
        olderSeen = true;
        continue;
      }
      if (String(s?.signalType || '').toLowerCase() !== 'trend') continue;
      if (String(s?.coinPair || '').toUpperCase() !== trendPair) continue;

      const tf = String(s?.resolution || '?');
      const prev = latestByTf.get(tf);
      if (!prev || ts > prev.ts) {
        latestByTf.set(tf, { tf, indicatorType: s?.indicatorType, trend: parseTrendValue(s?.indicatorType), ts });
      }
    }
    if (olderSeen) break;
  }

  for (const [tf, v] of latestByTf.entries()) {
    const key = `${trendPair}:${tf}`;
    trendState.set(key, { trend: v.trend, indicatorType: v.indicatorType, at: v.ts });
  }

  const summary = [...latestByTf.values()]
    .sort((a, b) => (parseResolutionToMs(a.tf) || 0) - (parseResolutionToMs(b.tf) || 0))
    .map((x) => `${x.tf}:${x.trend}(${x.indicatorType})`)
    .join(' | ');
  log(`TREND_BOOTSTRAP ${trendPair} frames=${latestByTf.size} ${summary}`);
  if (latestByTf.size > 0) await forceNotify('trend_bootstrap', `${trendPair} ${summary}`);
}

function desiredTrendForSide(side) {
  return side === 'long' ? 'bullish' : 'bearish';
}

function isTrendFreedomActive(positionState) {
  const cfg = config.trendFreedom || {};
  if (cfg.enabled === false) return false;
  const side = String(positionState?.side || '').toLowerCase();
  if (!['long', 'short'].includes(side)) return false;

  const desired = desiredTrendForSide(side);
  const trendPair = String(config.trendFilter?.trendCoinPair || 'BTCUSD').toUpperCase();
  const entries = [];
  for (const [key, val] of trendState.entries()) {
    const [pair, tf] = key.split(':');
    if (String(pair || '').toUpperCase() !== trendPair) continue;
    if (String(tf || '').toLowerCase() === '1m') continue; // ignore noisy 1m for trend freedom
    entries.push({ tf, trend: val?.trend || 'neutral' });
  }
  if (!entries.length) return false;

  if (cfg.requireSameTf !== false) {
    const signalTf = String(positionState?.signal?.resolution || '');
    if (signalTf) {
      const same = entries.find((e) => e.tf === signalTf);
      if (!same || same.trend !== desired) return false;
    }
  }

  const aligned = entries.filter((e) => e.trend === desired).length;
  const ratio = aligned / entries.length;
  const threshold = Number(cfg.minAlignedRatio ?? 0.5);
  return ratio >= threshold;
}

function sortSnapshotPositions(positions) {
  const arr = Array.isArray(positions) ? [...positions] : [];
  arr.sort((a, b) => {
    const aLong = String(a?.side || '') === 'long' ? 0 : 1;
    const bLong = String(b?.side || '') === 'long' ? 0 : 1;
    if (aLong !== bLong) return aLong - bLong; // longs first
    return Number(b?.pnlPct || 0) - Number(a?.pnlPct || 0); // profit desc within side
  });
  return arr;
}

function getTrendSnapshotLines() {
  const tfCfg = config.trendFilter || {};
  const trendPair = String(tfCfg.trendCoinPair || 'BTCUSD').toUpperCase();

  const entries = [];
  for (const [key, val] of trendState.entries()) {
    const [pair, tf] = key.split(':');
    if (String(pair || '').toUpperCase() !== trendPair) continue;
    const tfMs = parseResolutionToMs(tf) || 0;
    entries.push({ tf, tfMs, trend: val?.trend || 'neutral', indicatorType: val?.indicatorType });
  }

  entries.sort((a, b) => a.tfMs - b.tfMs);
  const dotForTrend = (t) => (t === 'bullish' ? '🟢' : t === 'bearish' ? '🔴' : '⚪');
  if (!entries.length) return ['⚪ TREND no data'];
  return entries.map((e) => `${dotForTrend(e.trend)} TREND ${e.tf}=${e.trend} (${e.indicatorType})`);
}

function parseOpenOrderTriggerPx(o) {
  const direct = Number(o?.triggerPx);
  if (Number.isFinite(direct)) return direct;
  const nested = Number(o?.orderType?.trigger?.triggerPx);
  if (Number.isFinite(nested)) return nested;
  // Fallback: some HL openOrders payloads expose reduce-only protective orders with limitPx only.
  const limitPx = Number(o?.limitPx ?? o?.limit_px);
  if (Number.isFinite(limitPx)) return limitPx;
  return null;
}

function firstFinite(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function buildLiveExchangeSlMapFromPositions(chState) {
  const map = new Map();
  const aps = chState?.assetPositions || [];
  for (const x of aps) {
    const p = x?.position || x || {};
    const szi = Number(p.szi || 0);
    if (!Number.isFinite(szi) || szi === 0) continue;

    const coinPerp = String(p.coin || '').toUpperCase().endsWith('-PERP')
      ? String(p.coin || '').toUpperCase()
      : `${String(p.coin || '').toUpperCase()}-PERP`;
    const side = szi > 0 ? 'long' : 'short';

    // Try position-native SL fields first (if provided by HL for this account/mode).
    const slPx = firstFinite(
      p?.stopLoss?.triggerPx,
      p?.stopLoss?.px,
      p?.stopLossPx,
      p?.stopLossTriggerPx,
      p?.slTriggerPx,
      p?.slPx,
      p?.tpsl?.sl?.triggerPx,
      p?.tpsl?.sl?.px,
      p?.risk?.slTriggerPx,
      p?.risk?.stopLossPx,
    );
    // Some payload variants expose default 0 when no SL is set; treat <=0 as not active.
    if (!Number.isFinite(Number(slPx)) || Number(slPx) <= 0) continue;

    map.set(stateKey(coinPerp, side), { triggerPx: Number(slPx), oid: 'position_state' });
  }
  return map;
}

function buildLiveExchangeSlMap(openOrders = []) {
  const map = new Map();
  for (const o of openOrders) {
    const ro = o?.reduceOnly ?? o?.reduce_only;
    const isReduceOnly = ro === true || String(ro).toLowerCase() === 'true';
    if (!isReduceOnly) continue;

    const orderType = o?.orderType || o?.order_type;
    const orderTypeTxt = String(orderType || '').toLowerCase();
    const triggerMeta = String(o?.triggerCondition || '').toLowerCase();
    const hasTriggerStruct = !!(orderType && typeof orderType === 'object' && orderType.trigger);
    const triggerPx = parseOpenOrderTriggerPx(o);
    const isLikelySl = hasTriggerStruct || orderTypeTxt.includes('trigger') || triggerMeta.includes('sl') || triggerMeta.includes('stop');
    // Some API payload variants omit trigger metadata for reduce-only protective orders.
    // If we still have a concrete price on a reduce-only order, treat it as exchange-active protection.
    if (!isLikelySl && !Number.isFinite(Number(triggerPx))) continue;

    const coinPerp = String(o.coin || '').toUpperCase().endsWith('-PERP')
      ? String(o.coin || '').toUpperCase()
      : `${String(o.coin || '').toUpperCase()}-PERP`;
    // Protective sell belongs to long position; protective buy belongs to short position.
    // Exchange payloads can encode side as S/B or A/B (Ask/Bid).
    const sideCode = String(o.side || '').toUpperCase();
    const posSide = (sideCode === 'S' || sideCode === 'A') ? 'long' : 'short';
    const key = stateKey(coinPerp, posSide);
    const oid = normalizeOid(o.oid);
    map.set(key, { triggerPx, oid });
  }
  return map;
}

function getSlSnapshotLines(openStates = [], liveSlMap = new Map()) {
  if (!openStates.length) return ['🛡️ SL no open positions'];
  return openStates.map((ps) => {
    const live = liveSlMap.get(ps.positionKey);
    if (!live || !Number.isFinite(Number(live.triggerPx))) return `🛡️ ${ps.positionKey} SL=not_active_on_exchange`;
    return `🛡️ ${ps.positionKey} SL_exchange triggerPx=${Number(live.triggerPx).toFixed(6)} oid=${live.oid || 'n/a'}`;
  });
}

function evaluateTrendAlignment(signal, side) {
  const tfCfg = config.trendFilter || {};
  if (tfCfg.enabled === false) return { allow: true, reason: 'trend filter disabled' };

  const signalSource = String(signal?.source || signal?.extra?.source || '').toLowerCase();
  const skipSources = Array.isArray(tfCfg.skipForSources)
    ? tfCfg.skipForSources.map((x) => String(x).toLowerCase())
    : [];
  if (signalSource && skipSources.includes(signalSource)) {
    return { allow: true, reason: `trend filter skipped for source=${signalSource}` };
  }

  const trendPair = String(tfCfg.trendCoinPair || 'BTCUSD').toUpperCase();
  const desired = desiredTrendForSide(side);
  const onMissing = String(tfCfg.onMissingTrend || 'allow').toLowerCase();
  const signalTf = String(signal?.resolution || '');
  const mode = String(tfCfg.directionPolicy || 'conservative').toLowerCase(); // normal | conservative | super_conservative

  const entries = [];
  for (const [key, val] of trendState.entries()) {
    const [pair, tf] = key.split(':');
    if (String(pair || '').toUpperCase() !== trendPair) continue;
    const tfMs = parseResolutionToMs(tf) || 0;
    entries.push({ pair, tf, tfMs, trend: val?.trend || 'neutral' });
  }

  if (!entries.length) {
    return { allow: onMissing !== 'block', reason: 'missing trend' };
  }

  const byTf = new Map(entries.map((e) => [e.tf, e]));
  const sameTf = byTf.get(signalTf);
  if (!sameTf) {
    return { allow: onMissing !== 'block', reason: 'missing sameTF trend' };
  }
  if (sameTf.trend !== desired) {
    return { allow: false, reason: `sameTF trend=${sameTf.trend} desired=${desired}` };
  }

  const orderedTfs = ['1m', '7m', '15m', '30m', '45m', '1h'];
  const idx = orderedTfs.indexOf(signalTf);
  const nextTf = idx >= 0 ? orderedTfs[idx + 1] : null;
  const nextEntry = nextTf ? byTf.get(nextTf) : null;

  // normal: same-TF only
  if (mode === 'normal') {
    return { allow: true, reason: `sameTF trend=${sameTf.trend} desired=${desired}` };
  }

  // conservative: only 1m requires +7m alignment when available
  if (mode === 'conservative') {
    if (signalTf !== '1m') {
      return { allow: true, reason: `sameTF trend=${sameTf.trend} desired=${desired}` };
    }
    if (!nextEntry) {
      return { allow: true, reason: 'sameTF ok; higherTF missing (allowed)' };
    }
    return {
      allow: nextEntry.trend === desired,
      reason: `sameTF ok; nextTF ${nextTf} trend=${nextEntry.trend} desired=${desired}`,
    };
  }

  // super_conservative: require same-TF + next higher TF alignment when available
  if (mode === 'super_conservative') {
    if (!nextTf || !nextEntry) {
      return { allow: true, reason: 'sameTF ok; higherTF missing (allowed)' };
    }
    return {
      allow: nextEntry.trend === desired,
      reason: `sameTF ok; nextTF ${nextTf} trend=${nextEntry.trend} desired=${desired}`,
    };
  }

  // fallback to normal if unknown mode
  return { allow: true, reason: `sameTF trend=${sameTf.trend} desired=${desired}` };
}

function checkCondition(pnl, cond) {
  if (!cond) return false;
  const v = Number(cond.pnl);
  switch (cond.operator) {
    case 'gte': return pnl >= v;
    case 'gt': return pnl > v;
    case 'lte': return pnl <= v;
    case 'lt': return pnl < v;
    case 'eq': return pnl === v;
    default: return false;
  }
}

function getEntryExecutionMode() {
  const m = String(config.execution?.entryMode || 'maker').toLowerCase();
  if (m === 'market') return 'market';
  if (m === 'maker_fast') return 'maker_fast';
  return 'maker';
}

function getEntryFeePctForRules() {
  const fm = config.risk?.feeModel || {};
  const mode = getEntryExecutionMode();
  if (mode === 'market') {
    const taker = Number(fm.entryFeePctMarket ?? fm.entryFeePctTaker ?? fm.entryFeePct);
    return Number.isFinite(taker) ? taker : 0;
  }
  const maker = Number(fm.entryFeePctMaker ?? fm.entryFeePct);
  return Number.isFinite(maker) ? maker : 0;
}

function effectivePnlPct(livePos) {
  // IMPORTANT: rules are evaluated on ROE-based percentage (PNLROE), not raw position PnL.
  // livePos.pnlPct is built from returnOnEquity*100 (with a margin-based fallback).
  const metric = String(config.risk?.rulesPnlMetric || 'ROE').toUpperCase();
  const grossRoePct = Number(livePos?.pnlPct || 0);

  if (metric !== 'ROE') {
    // Safety fallback: keep historical behavior ROE to avoid silent metric drift.
    return grossRoePct;
  }

  const fm = config.risk?.feeModel || {};
  if (fm.useNetPnlForRules === false) return grossRoePct;
  const entryFee = getEntryFeePctForRules();
  const costs = entryFee + Number(fm.exitFeePct || 0) + Number(fm.slippagePct || 0);
  return grossRoePct - costs;
}

function normalizeCoin(coinPair) {
  const base = String(coinPair || '').replace(/USDT$/i, '').replace(/USD$/i, '').trim();
  return base ? `${base.toUpperCase()}-PERP` : null;
}

function signalToSide(signal) {
  const t = String(signal?.signalType || '').toLowerCase();
  if (['greendot', 'bigbuy', 'buy'].includes(t) || t.includes('buy') || t.includes('green')) return 'long';
  if (['reddot', 'bigsell', 'sell'].includes(t) || t.includes('sell') || t.includes('red')) return 'short';
  return null;
}

function isSignalAllowed(signal) {
  const f = config.signalSource?.filters || {};
  const rawMode = String(f.direction || 'long').toLowerCase().replace(/\s+/g, '').replace(/_/g, '-');
  const mode = rawMode === 'longonly' || rawMode === 'long-only'
    ? 'long'
    : rawMode === 'shortonly' || rawMode === 'short-only'
      ? 'short'
      : rawMode;
  const side = signalToSide(signal);
  if (!side) return false;
  if (mode === 'long' && side !== 'long') return false;
  if (mode === 'short' && side !== 'short') return false;

  const allowedRes = Array.isArray(f.allowedResolutions) ? f.allowedResolutions : [];
  if (allowedRes.length > 0) {
    const r = String(signal?.resolution || '').trim();
    if (!allowedRes.includes(r)) return false;
  }

  const allowedPairs = Array.isArray(f.allowedPairs) ? f.allowedPairs : [];
  if (allowedPairs.length > 0) {
    const p = String(signal?.coinPair || '').toUpperCase();
    const ok = allowedPairs.map((x) => String(x).toUpperCase()).includes(p);
    if (!ok) return false;
  }

  const allowedIndicatorTypes = Array.isArray(f.allowedIndicatorTypes) ? f.allowedIndicatorTypes : [];
  if (allowedIndicatorTypes.length > 0) {
    const indicator = String(signal?.indicatorType || '').trim().toLowerCase();
    const ok = allowedIndicatorTypes.map((value) => String(value).trim().toLowerCase()).includes(indicator);
    if (!ok) return false;
  }

  return true;
}

function signalSourceType() {
  return String(config.signalSource?.type || 'websocket').toLowerCase();
}

function extractSignalFromRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const nested = record.signalCreated
    || record.signal
    || record.payload?.data?.signalCreated
    || record.payload?.signal;
  if (nested) return nested;
  if (record.signalType && record.coinPair) return record;
  return null;
}

function stateKey(coin, side) { return `${coin}:${side}`; }

function ruleBucketKey(positionState) {
  const base = String(positionState?.positionKey || 'unknown');
  const openedAt = Number(positionState?.openedAt || 0);
  return openedAt > 0 ? `${base}@${openedAt}` : base;
}

function extractOidFromOrderResult(res) {
  return Number(res?.response?.data?.statuses?.[0]?.resting?.oid || 0) || null;
}

function parseResolutionToMs(resolution) {
  const r = String(resolution || '').trim().toLowerCase();
  const m = r.match(/^(\d+)\s*([mhd])$/);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2];
  if (!Number.isFinite(n) || n <= 0) return null;
  if (u === 'm') return n * 60 * 1000;
  if (u === 'h') return n * 60 * 60 * 1000;
  if (u === 'd') return n * 24 * 60 * 60 * 1000;
  return null;
}

function pendingTtlMsForResolution(resolution) {
  const base = parseResolutionToMs(resolution);
  const minMs = Number(config.runtime?.pendingMinTtlMs || 90000);
  const maxMs = Number(config.runtime?.pendingMaxTtlMs || 86400000);
  const mult = Number(config.runtime?.pendingTtlMultiplier || 1.5);
  if (!base) return minMs;
  return Math.min(maxMs, Math.max(minMs, Math.round(base * mult)));
}

function normalizeOid(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeCancelCoin(coinLike) {
  const raw = String(coinLike || '').trim().toUpperCase();
  if (!raw) return null;
  if (raw.endsWith('-PERP')) return raw;
  const base = raw.replace(/USDT$/i, '').replace(/USD$/i, '');
  return base ? `${base}-PERP` : null;
}

async function safeCancelOrderByCoinOid(coinLike, oidLike) {
  const oid = normalizeOid(oidLike);
  if (!oid) throw new Error('invalid entry oid');
  const coin = normalizeCancelCoin(coinLike);
  if (!coin) throw new Error('invalid cancel coin');
  if (config.dryRun) return { dryRun: true, coin, o: oid };
  return sdk.exchange.cancelOrder({ coin, o: oid });
}

async function safeCancelEntryOrder(positionLike) {
  return safeCancelOrderByCoinOid(positionLike?.coin, positionLike?.entryOid);
}

function activeLocalCoinPositions(state, coin) {
  return Object.values(state.positions || {}).filter((p) =>
    p && p.coin === coin && ['pending_fill', 'open', 'closing'].includes(p.status)
  );
}

async function applyConflictPolicy(signal, coin, side, state) {
  const actives = activeLocalCoinPositions(state, coin);
  if (actives.length === 0) return { allowOpen: true };

  const now = Date.now();
  state.conflictTracker = state.conflictTracker || {};
  state.lastFlipAtByCoin = state.lastFlipAtByCoin || {};

  const incomingTf = parseResolutionToMs(signal?.resolution) || 0;
  const oppositeActive = actives.find((p) => p.side !== side);
  const sameSideActive = actives.find((p) => p.side === side);

  if (sameSideActive && !oppositeActive) {
    return { allowOpen: false, reason: `same side already active on ${coin}` };
  }
  if (!oppositeActive) return { allowOpen: true };

  const currentTf = parseResolutionToMs(oppositeActive?.signal?.resolution) || 0;
  if (incomingTf > 0 && currentTf > 0 && incomingTf < currentTf) {
    return { allowOpen: false, reason: `opposite lower TF ignored (${signal.resolution} < ${oppositeActive.signal?.resolution || '?'})` };
  }

  if (incomingTf > 0 && currentTf > 0 && incomingTf === currentTf) {
    const t = state.conflictTracker[coin] || { side: null, tf: incomingTf, count: 0 };
    if (t.side === side && t.tf === incomingTf) t.count += 1;
    else Object.assign(t, { side, tf: incomingTf, count: 1 });
    state.conflictTracker[coin] = t;
    saveState(state);
    if (t.count < 2) return { allowOpen: false, reason: `same TF opposite needs confirmation 2/2 (now ${t.count}/2)` };
  }

  const flipCooldownMs = Number(config.runtime?.flipCooldownMs || 600000);
  const lastFlipAt = Number(state.lastFlipAtByCoin[coin] || 0);
  if (now - lastFlipAt < flipCooldownMs) {
    return { allowOpen: false, reason: `flip cooldown active (${Math.ceil((flipCooldownMs-(now-lastFlipAt))/1000)}s left)` };
  }

  // Initiate close/cancel on opposite active; open will wait until cleared.
  try {
    if (oppositeActive.status === 'pending_fill' && oppositeActive.entryOid) {
      await safeCancelEntryOrder(oppositeActive);
      oppositeActive.status = 'canceled_timeout';
      oppositeActive.canceledAt = now;
      oppositeActive.cancelReason = 'opposite signal conflict policy';
      saveState(state);
      state.lastFlipAtByCoin[coin] = now;
      saveState(state);
      return { allowOpen: true, reason: 'opposite pending canceled' };
    }

    const ch = await sdk.info.perpetuals.getClearinghouseState(walletAddress);
    const live = extractOpenPositions(ch).find((p) => p.coin === coin && p.side === oppositeActive.side);
    if (live) {
      await closePct(live, 100, { forceIoc: true });
      oppositeActive.status = 'closing';
      oppositeActive.closeAttemptAt = now;
      oppositeActive.closeReason = 'opposite signal conflict policy';
      state.lastFlipAtByCoin[coin] = now;
      saveState(state);
      return { allowOpen: false, reason: 'opposite live close initiated; wait fill' };
    }
  } catch (e) {
    return { allowOpen: false, reason: `conflict close/cancel failed: ${e.message}` };
  }

  return { allowOpen: false, reason: 'opposite active exists; waiting reconcile' };
}

async function getMid(coin) {
  const mids = await sdk.info.getAllMids();
  const v = Number(mids[coin]);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid mid for ${coin}`);
  return v;
}

function roundTo(value, decimals) {
  const f = Math.pow(10, decimals);
  return Math.floor(Number(value) * f) / f;
}

function ceilTo(value, decimals) {
  const f = Math.pow(10, decimals);
  return Math.ceil(Number(value) * f) / f;
}

function getUniverseItem(meta, coin) {
  return (meta.universe || []).find(x => `${x.name}-PERP` === coin || x.name === coin);
}

async function getSzDecimals(coin) {
  const meta = await loadMeta();
  const u = getUniverseItem(meta, coin);
  return Number.isInteger(u?.szDecimals) ? u.szDecimals : 4;
}

async function getEffectiveLeverage(coin) {
  const meta = await loadMeta();
  const u = getUniverseItem(meta, coin);
  const pairMax = Number(u?.maxLeverage || 1);
  const asked = Number(config.risk?.maxLeverage || 10);
  const eff = Math.max(1, Math.min(asked, pairMax));
  return { eff, pairMax, asked };
}

async function guardedSizeFromUsd(coin, usd, mid) {
  const szDecimals = await getSzDecimals(coin);
  const raw = Number(usd) / Number(mid);
  const size = roundTo(raw, szDecimals);
  const minSize = Math.pow(10, -szDecimals);
  if (size < minSize) throw new Error(`Size too small for ${coin}: ${size} < ${minSize}`);
  return size.toFixed(szDecimals);
}

function makerPrice(mid, side, bps = 5) {
  const m = Number(mid);
  const off = (Number(bps) / 10000) * m;
  return side === 'long' ? (m - off) : (m + off);
}

function trimNumStr(s) {
  return String(s).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

async function formatHlPrice(coin, price) {
  const meta = await loadMeta();
  const u = getUniverseItem(meta, coin);
  const szDecimals = Number.isInteger(u?.szDecimals) ? u.szDecimals : 4;
  const maxDecimals = Math.max(0, 6 - szDecimals);

  // Hyperliquid-style: ~5 significant figures then decimal clamp
  let p = Number(price);
  if (!Number.isFinite(p) || p <= 0) throw new Error(`Invalid price ${price} for ${coin}`);
  p = Number(p.toPrecision(5));
  const fixed = p.toFixed(maxDecimals);
  return trimNumStr(fixed);
}

function parseOrderError(res) {
  const statuses = res?.response?.data?.statuses;
  if (!Array.isArray(statuses)) return null;
  const errs = statuses.map((s) => s?.error).filter(Boolean);
  return errs.length ? errs.join(' | ') : null;
}

function extractOidFromOrderResponse(res) {
  const statuses = res?.response?.data?.statuses;
  if (!Array.isArray(statuses)) return null;
  for (const s of statuses) {
    if (s?.resting?.oid !== undefined) return s.resting.oid;
    if (s?.filled?.oid !== undefined) return s.filled.oid;
  }
  return null;
}

async function placeMakerOrder({ coin, side, sz, reduceOnly, tifOverride, aggressive }) {
  const mid = await getMid(coin);
  const rawPx = aggressive
    ? (side === 'long' ? mid * 1.01 : mid * 0.99)
    : makerPrice(mid, side, config.execution?.makerOffsetBps ?? 5);
  const px = await formatHlPrice(coin, rawPx);
  const szDecimals = await getSzDecimals(coin);

  let finalSz = Number(sz);
  if (!reduceOnly) {
    const minUsd = Number(config.risk?.minOrderUsd ?? 10);
    const buffer = Number(config.risk?.minOrderUsdBuffer ?? 0.25);
    const minTarget = minUsd + buffer;
    const currentNotional = finalSz * Number(px);
    if (currentNotional < minTarget) {
      finalSz = ceilTo(minTarget / Number(px), szDecimals);
    }
  }

  const isBuy = side === 'long';
  const order = {
    coin,
    is_buy: isBuy,
    sz: finalSz.toFixed(szDecimals),
    limit_px: px,
    order_type: { limit: { tif: tifOverride || config.execution?.tif || 'Alo' } },
    reduce_only: !!reduceOnly,
  };
  if (config.dryRun) return { dryRun: true, order };
  const res = await sdk.exchange.placeOrder(order);
  const err = parseOrderError(res);
  if (err) throw new Error(err);
  return res;
}

async function placeEntryOrder({ coin, side, sz }) {
  const mode = getEntryExecutionMode();
  if (mode === 'market') {
    // Taker-style IOC with aggressive price for immediate execution intent.
    const res = await placeMakerOrder({ coin, side, sz, reduceOnly: false, tifOverride: 'Ioc', aggressive: true });
    return { ...res, _entryMode: 'market' };
  }
  if (mode === 'maker_fast') {
    // Post-only near-market attempt for faster maker fills.
    const res = await placeMakerOrder({ coin, side, sz, reduceOnly: false, aggressive: true });
    return { ...res, _entryMode: 'maker_fast' };
  }
  const res = await placeMakerOrder({ coin, side, sz, reduceOnly: false });
  return { ...res, _entryMode: 'maker' };
}

async function placeExchangeStopFromRoe(positionState, livePos, targetRoePct) {
  const lev = Math.max(1, Number(positionState?.leverage?.applied || config.risk?.maxLeverage || 1));
  const currentRoe = effectivePnlPct(livePos);
  const deltaRoe = Number(currentRoe) - Number(targetRoePct);

  // Exchange-only mode: if threshold already crossed, do not perform local close here.
  if (!Number.isFinite(deltaRoe) || deltaRoe <= 0) {
    return { skipped: true, reason: 'sl_threshold_already_crossed_before_set' };
  }

  const mid = await getMid(livePos.coin);
  const moveFrac = Math.max(0, deltaRoe / 100 / lev);
  const rawTrigger = livePos.side === 'long'
    ? mid * (1 - moveFrac)
    : mid * (1 + moveFrac);

  const triggerPx = await formatHlPrice(livePos.coin, rawTrigger);
  const szDecimals = await getSzDecimals(livePos.coin);
  const isBuy = livePos.side !== 'long'; // close short => buy
  const order = {
    coin: livePos.coin,
    is_buy: isBuy,
    sz: Number(livePos.absSzi || 0).toFixed(szDecimals),
    limit_px: triggerPx,
    order_type: { trigger: { isMarket: true, triggerPx: triggerPx, tpsl: 'sl' } },
    reduce_only: true,
  };

  if (config.dryRun) return { dryRun: true, order };

  const res = await sdk.exchange.placeOrder(order);
  const err = parseOrderError(res);
  if (err) throw new Error(err);

  const oid = extractOidFromOrderResponse(res);
  return { kind: 'sl', ...res, triggerPx: Number(triggerPx), oid: oid || null };
}

async function placeExchangeTpFromRoe(positionState, livePos, targetRoePct, pct) {
  const lev = Math.max(1, Number(positionState?.leverage?.applied || config.risk?.maxLeverage || 1));
  const currentRoe = effectivePnlPct(livePos);
  const deltaRoe = Number(targetRoePct) - Number(currentRoe);

  // Exchange-only mode: if threshold already crossed, do not perform local close here.
  if (!Number.isFinite(deltaRoe) || deltaRoe <= 0) {
    return { skipped: true, reason: 'tp_threshold_already_crossed_before_set' };
  }

  const mid = await getMid(livePos.coin);
  const moveFrac = Math.max(0, deltaRoe / 100 / lev);
  const rawTrigger = livePos.side === 'long'
    ? mid * (1 + moveFrac)
    : mid * (1 - moveFrac);

  const triggerPx = await formatHlPrice(livePos.coin, rawTrigger);
  const szDecimals = await getSzDecimals(livePos.coin);
  const reqPct = Math.max(0, Math.min(100, Number(pct)));
  let closeSz = (Number(livePos.absSzi || 0) * reqPct) / 100;
  closeSz = Math.min(Number(livePos.absSzi || 0), roundTo(closeSz, szDecimals));
  if (!(closeSz > 0)) return { skipped: true, reason: 'size too small' };

  const isBuy = livePos.side !== 'long'; // close short => buy
  const order = {
    coin: livePos.coin,
    is_buy: isBuy,
    sz: Number(closeSz).toFixed(szDecimals),
    limit_px: triggerPx,
    order_type: { trigger: { isMarket: true, triggerPx: triggerPx, tpsl: 'tp' } },
    reduce_only: true,
  };

  if (config.dryRun) return { dryRun: true, order };

  const res = await sdk.exchange.placeOrder(order);
  const err = parseOrderError(res);
  if (err) throw new Error(err);

  const oid = extractOidFromOrderResponse(res);
  return { kind: 'tp', ...res, triggerPx: Number(triggerPx), oid: oid || null, pct: reqPct };
}

function extractOpenPositions(chState) {
  const out = [];
  const aps = chState?.assetPositions || [];
  for (const x of aps) {
    const p = x.position || x;
    const szi = Number(p.szi || 0);
    if (!Number.isFinite(szi) || szi === 0) continue;
    const side = szi > 0 ? 'long' : 'short';
    const coin = String(p.coin || '').toUpperCase().endsWith('-PERP')
      ? String(p.coin || '').toUpperCase()
      : `${String(p.coin || '').toUpperCase()}-PERP`;

    let pnlPct = NaN;
    if (p.returnOnEquity !== undefined) {
      const roe = Number(p.returnOnEquity);
      if (Number.isFinite(roe)) pnlPct = roe * 100;
    }
    if (!Number.isFinite(pnlPct)) {
      const upnl = Number(p.unrealizedPnl || 0);
      const margin = Number(p.marginUsed || 0);
      if (margin > 0) pnlPct = (upnl / margin) * 100;
    }
    if (!Number.isFinite(pnlPct)) pnlPct = 0;

    const notional = Math.abs(Number(p.positionValue || 0));
    out.push({ coin, side, szi, absSzi: Math.abs(szi), pnlPct, notional });
  }
  return out;
}

function coinMatches(liveCoin, targetCoin) {
  const a = String(liveCoin || '').toUpperCase();
  const b = String(targetCoin || '').toUpperCase();
  return a === b || `${a}-PERP` === b || a === b.replace(/-PERP$/,'');
}

async function hasAnyLivePositionOnCoin(coin) {
  const ch = await sdk.info.perpetuals.getClearinghouseState(walletAddress);
  const dust = Number(config.risk?.dustNotionalUsd ?? 2);
  return extractOpenPositions(ch).some(p => coinMatches(p.coin, coin) && Number(p.notional || 0) >= dust);
}

async function computeUsdAllocation() {
  const pct = Number(config.risk?.allocationPctOfAvailable ?? 10);
  const ch = await sdk.info.perpetuals.getClearinghouseState(walletAddress);

  const candidates = [
    Number(ch?.withdrawable),
    Number(ch?.availableBalance),
    Number(ch?.crossMarginSummary?.accountValue),
    Number(ch?.marginSummary?.accountValue),
  ].filter((x) => Number.isFinite(x) && x > 0);

  const available = candidates.length > 0 ? candidates[0] : NaN;
  if (!Number.isFinite(available)) return Number(config.risk?.defaultAmountUsd || 25);

  const usd = (available * pct) / 100;
  const minOrderUsd = Number(config.risk?.minOrderUsd ?? 10);
  return Math.max(minOrderUsd, Number(usd.toFixed(2)));
}

async function openPositionFromSignal(signal) {
  const coin = normalizeCoin(signal.coinPair);
  if (!coin) return;
  await loadMeta();
  if (!tradablePerpSet || !tradablePerpSet.has(coin)) {
    const m = `UNSUPPORTED asset ${coin} from signal ${signal.coinPair || '?'} ${signal.signalType || '?'}`;
    log(m);
    await notify('signal_filtered', m);
    return;
  }
  const side = signalToSide(signal);
  if (!side) throw new Error(`Unsupported signalType: ${signal?.signalType || 'unknown'}`);

  const trend = evaluateTrendAlignment(signal, side);
  if (!trend.allow) {
    const m = `IGNORE trend_mismatch ${coin} side=${side} tf=${signal?.resolution || '?'} reason=${trend.reason}`;
    log(m);
    await forceNotify('trend_mismatch', m);
    return;
  }

  const k = stateKey(coin, side);

  const state = loadState();
  const opposite = stateKey(coin, side === 'long' ? 'short' : 'long');

  const conflict = await applyConflictPolicy(signal, coin, side, state);
  if (!conflict.allowOpen) {
    log(`IGNORE conflict policy: ${coin} ${conflict.reason}`);
    await notify('open_error', `IGNORE conflict policy ${coin}: ${conflict.reason}`);
    return;
  }

  if (config.risk?.onePositionPerCoinGlobal) {
    const liveBlocked = await hasAnyLivePositionOnCoin(coin);
    if (liveBlocked) {
      log(`IGNORE live coin already open: ${coin}`);
      await notify('open_error', `IGNORE live coin already open ${coin}`);
      return;
    }

    const staleMs = Number(config.runtime?.stalePendingMs || 180000);
    const now = Date.now();
    for (const lk of [k, opposite]) {
      const p = state.positions[lk];
      if (!p) continue;
      if (!['open', 'pending_fill', 'closing'].includes(p.status)) continue;
      const age = now - Number(p.openedAt || now);
      if (age >= staleMs) {
        p.status = 'stale_no_live';
        p.staleAt = now;
        p.staleReason = 'no live position found for blocker key';
        await notify('open_error', `Reconcile stale blocker ${lk} (age ${Math.round(age/1000)}s)`);
      }
    }
    saveState(state);

    const localBlocked = [k, opposite].some((lk) => {
      const p = state.positions[lk];
      return p && ['open', 'pending_fill', 'closing'].includes(p.status);
    });
    if (localBlocked) {
      log(`IGNORE one-position-per-coin: ${coin}`);
      await notify('open_error', `IGNORE one-position-per-coin ${coin}`);
      return;
    }
  } else if (state.positions[k]?.status === 'open') {
    log(`IGNORE duplicate open ${k}`);
    await notify('open_error', `IGNORE duplicate open ${k}`);
    return;
  }

  await notify('open_attempt', `OPEN attempt ${k} signal=${signal.signalType || '?'} tf=${signal.resolution || '?'}`);
  const { eff, pairMax, asked } = await getEffectiveLeverage(coin);
  const levMode = config.risk?.leverageMode || 'isolated';
  if (!config.dryRun) {
    await sdk.exchange.updateLeverage(coin, levMode, eff);
  }

  const usdAmount = await computeUsdAllocation();
  const mid = await getMid(coin);
  const sz = await guardedSizeFromUsd(coin, usdAmount, mid);

  const maxAttempts = Math.max(1, Number(config.runtime?.openRetryMaxAttempts || 20));
  const retryDelayMs = Math.max(100, Number(config.runtime?.openRetryDelayMs || 400));
  let res = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await placeEntryOrder({ coin, side, sz });
      if (attempt > 1) {
        const ok = `OPEN retry success ${coin}:${side} after ${attempt} attempts`;
        log(ok);
        await notify('open_success', ok);
      }
      break;
    } catch (e) {
      lastErr = e;
      const em = enrichErrorWithCoin(e?.message, coin);
      log(`open retry ${attempt}/${maxAttempts} failed: ${em}`);
      if (attempt < maxAttempts) await sleep(retryDelayMs);
    }
  }
  if (!res) {
    const em = enrichErrorWithCoin(lastErr?.message, coin);
    throw new Error(`open failed after ${maxAttempts} attempts: ${em}`);
  }

  const oid = extractOidFromOrderResult(res);
  const ttlMs = pendingTtlMsForResolution(signal?.resolution);

  state.positions[k] = {
    positionKey: k,
    coin,
    side,
    openedAt: Date.now(),
    signal,
    status: 'pending_fill',
    leverage: { requested: asked, pairMax, applied: eff, mode: levMode },
    entryOid: oid,
    pendingTtlMs: ttlMs,
    pendingUntilAt: Date.now() + ttlMs,
    lastAction: res,
  };
  saveState(state);

  const entryMode = res?._entryMode || getEntryExecutionMode();
  const msg = `[${config.dryRun ? 'DRY_RUN' : 'LIVE'}] OPEN ORDER PLACED (${entryMode}) ${k} usd=${usdAmount} lev=${eff}x (req=${asked} max=${pairMax}) ttl=${Math.round(ttlMs/60000)}m`;
  log(msg);
  await notify('open_success', msg);
}

async function closePct(livePos, pct, opts = {}) {
  const szDecimals = await getSzDecimals(livePos.coin);
  const mid = await getMid(livePos.coin);
  const minUsd = Number(config.risk?.minOrderUsd ?? 10);
  const buffer = Number(config.risk?.minOrderUsdBuffer ?? 0.25);
  const minTarget = minUsd + buffer;

  let closeSz = (Number(livePos.absSzi) * Number(pct)) / 100;
  const desiredNotional = closeSz * mid;

  if (desiredNotional < minTarget) {
    const minSz = ceilTo(minTarget / mid, szDecimals);
    closeSz = Math.max(closeSz, minSz);
  }

  const requestedFull = Number(pct) >= 100;
  closeSz = Math.min(closeSz, Number(livePos.absSzi));

  // Critical: for full-close do not round down (can fall under min notional on BTC-like small sizes)
  const rounded = requestedFull ? ceilTo(closeSz, szDecimals) : roundTo(closeSz, szDecimals);
  if (rounded <= 0) return { skipped: true, reason: 'size too small' };

  const finalNotional = rounded * mid;
  const isFullClose = requestedFull || rounded >= Number(livePos.absSzi);
  let tifOverride = null;
  let aggressive = Boolean(opts.forceAggressiveMaker);

  if (opts.forceIoc) {
    tifOverride = 'Ioc';
    aggressive = true;
  }

  if (finalNotional < minTarget && isFullClose) {
    log(`${livePos.coin}:${livePos.side} full close below min notional (${finalNotional.toFixed(2)} < ${minTarget}), fallback IOC reduce-only`);
    tifOverride = 'Ioc';
    aggressive = true;
  }

  const closeSide = livePos.side === 'long' ? 'short' : 'long';
  return placeMakerOrder({
    coin: livePos.coin,
    side: closeSide,
    sz: rounded.toFixed(szDecimals),
    reduceOnly: true,
    tifOverride,
    aggressive,
  });
}

async function executeRule(positionState, livePos, rule, state) {
  const pKey = positionState.positionKey;
  const bucket = ruleBucketKey(positionState);
  state.triggeredRules = state.triggeredRules || {};
  if (!state.triggeredRules[bucket]) state.triggeredRules[bucket] = [];
  if (state.triggeredRules[bucket].includes(rule.id)) return;

  const action = rule.action?.type;
  const value = Number(rule.action?.value);
  const netPnl = effectivePnlPct(livePos);
  const grossPnl = Number(livePos?.pnlPct || 0);
  const audit = `coin=${livePos.coin} side=${livePos.side} netROE=${netPnl.toFixed(2)}% grossROE=${grossPnl.toFixed(2)}%`;
  let txt = '';

  if (action === 'SET_SL') {
    const slRes = await placeExchangeStopFromRoe(positionState, livePos, value);
    if (slRes?.triggerPx) {
      positionState.exchangeSlOrder = {
        oid: slRes?.oid || null,
        triggerPx: Number(slRes.triggerPx),
        targetRoePct: Number(value),
        setAt: Date.now(),
      };
      txt = `${pKey} RULE ${rule.id} SET_SL=${value}% EXCHANGE_SL set triggerPx=${Number(slRes.triggerPx).toFixed(6)} oid=${slRes?.oid || 'n/a'} ${audit}`;
    } else {
      txt = `${pKey} RULE ${rule.id} SET_SL=${value}% EXCHANGE_SL set=failed ${audit}`;
    }
  } else if (action === 'CLOSE') {
    positionState.placedTpRuleIds = Array.isArray(positionState.placedTpRuleIds) ? positionState.placedTpRuleIds : [];

    await notify('close_attempt', `${pKey} RULE ${rule.id} CLOSE attempt ${value}% ${audit}`);
    const tpTarget = Number(rule?.doWhen?.pnl);
    const res = await placeExchangeTpFromRoe(positionState, livePos, Number.isFinite(tpTarget) ? tpTarget : netPnl, value);

    if (res?.skipped && res?.reason === 'reduce_only_would_increase_position') {
      txt = `${pKey} RULE ${rule.id} SKIPPED_REDUCE_ONLY CLOSE=${value}% reason=${res?.message || res?.reason} ${audit}`;
    } else if (res?.triggerPx) {
      positionState.exchangeTpOrders = Array.isArray(positionState.exchangeTpOrders) ? positionState.exchangeTpOrders : [];
      positionState.exchangeTpOrders.push({ oid: res?.oid || null, triggerPx: Number(res.triggerPx), pct: Number(value), setAt: Date.now() });
      txt = `${pKey} RULE ${rule.id} CLOSE=${value}% EXCHANGE_TP set triggerPx=${Number(res.triggerPx).toFixed(6)} oid=${res?.oid || 'n/a'} ${audit}`;
    } else if (res?.escalatedFromPct) {
      txt = `${pKey} RULE ${rule.id} CLOSE=${value}% escalated_to=${Number(res?.escalatedToPct).toFixed(2)}% due=min_notional ${audit}`;
    } else {
      txt = `${pKey} RULE ${rule.id} CLOSE=${value}% EXCHANGE order placed ${audit}`;
    }
    positionState.lastAction = res;
    positionState.closeAttemptAt = Date.now();
    if (!positionState.placedTpRuleIds.includes(rule.id)) positionState.placedTpRuleIds.push(rule.id);
  } else {
    return;
  }

  state.triggeredRules[bucket].push(rule.id);
  saveState(state);
  log(txt);
  await notify('rule_trigger', txt);
}

function scheduleSignalWsRestart(reason) {
  const now = Date.now();
  const cooldownMs = Number(config.runtime?.wsRestartCooldownMs || 30000);
  if (now - lastWsRestartAt < cooldownMs) return;
  lastWsRestartAt = now;

  const msg = `Signal WS restart scheduled: ${reason}`;
  log(msg);
  notify('service_start', msg).catch(() => {});

  try {
    if (signalWs && (signalWs.readyState === WebSocket.OPEN || signalWs.readyState === WebSocket.CONNECTING)) {
      signalWs.terminate();
      return; // close handler will reconnect
    }
  } catch {}

  setTimeout(startSignalWs, 1000);
}

async function monitorPositionsLoop() {
  const state = loadState();
  const ch = await sdk.info.perpetuals.getClearinghouseState(walletAddress);
  const livePositions = extractOpenPositions(ch);
  const liveKeys = new Set(livePositions.map((p) => stateKey(p.coin, p.side)));
  const liveCoinBases = new Set(livePositions.map((p) => String(p.coin || '').toUpperCase().replace(/-PERP$/, '')));

  // Reconcile local active states against both live positions and open orders
  const userOpenOrders = await sdk.info.getUserOpenOrders(walletAddress, true).catch(() => []);
  const openOrders = Array.isArray(userOpenOrders) ? userOpenOrders : [];
  const liveSlMapFromPositions = buildLiveExchangeSlMapFromPositions(ch);
  const liveSlMapFromOrders = buildLiveExchangeSlMap(openOrders);
  // Preferred source: position-native SL when present; fallback: openOrders mapping.
  const liveSlMap = new Map([...liveSlMapFromOrders, ...liveSlMapFromPositions]);
  const orderKeys = new Set(openOrders.map((o) => {
    const coin = String(o.coin || '').toUpperCase().endsWith('-PERP')
      ? String(o.coin || '').toUpperCase()
      : `${String(o.coin || '').toUpperCase()}-PERP`;
    const sideCode = String(o.side || '').toUpperCase();
    const side = (sideCode === 'B') ? 'long' : 'short';
    return stateKey(coin, side);
  }));

  // Global orphan open-order cleaner (for orders no longer tracked as pending by local state)
  const orphanCleanerEnabled = config.runtime?.orphanOrderCleanerEnabled !== false;
  const orphanMinAgeMs = Number(config.runtime?.orphanOrderMinAgeMs || config.runtime?.pendingMinTtlMs || 90000);
  const trackedProtectiveOids = new Set();
  for (const p of Object.values(state.positions || {})) {
    const slOid = normalizeOid(p?.exchangeSlOrder?.oid);
    if (slOid) trackedProtectiveOids.add(slOid);
    for (const t of (p?.exchangeTpOrders || [])) {
      const toid = normalizeOid(t?.oid);
      if (toid) trackedProtectiveOids.add(toid);
    }
  }
  if (orphanCleanerEnabled && openOrders.length > 0) {
    for (const o of openOrders) {
      const coinPerp = String(o.coin || '').toUpperCase().endsWith('-PERP')
        ? String(o.coin || '').toUpperCase()
        : `${String(o.coin || '').toUpperCase()}-PERP`;
      const sideCode = String(o.side || '').toUpperCase();
      const side = (sideCode === 'B') ? 'long' : 'short';
      const k = stateKey(coinPerp, side);
      const oid = normalizeOid(o.oid);
      if (!oid) continue;

      // Reduce-only TP/SL orders:
      // - keep while a live position exists on the same coin
      // - clean if no live position exists (true orphan protective order)
      const ro = o?.reduceOnly ?? o?.reduce_only;
      const isReduceOnly = ro === true || String(ro).toLowerCase() === 'true';
      if (isReduceOnly) {
        const coinBase = String(coinPerp || '').toUpperCase().replace(/-PERP$/, '');
        if (liveCoinBases.has(coinBase)) continue;
      }

      const local = state.positions?.[k];
      const localTrackedPendingOid = normalizeOid(local?.entryOid);
      const isTrackedPending = local?.status === 'pending_fill' && localTrackedPendingOid === oid;
      if (isTrackedPending) continue;

      // Also protect explicitly tracked exchange TP/SL order ids while coin position is still live.
      if (trackedProtectiveOids.has(oid)) {
        const coinBase = String(coinPerp || '').toUpperCase().replace(/-PERP$/, '');
        if (liveCoinBases.has(coinBase)) continue;
      }

      const ts = Number(o.timestamp || 0);
      const ageMs = ts > 0 ? Date.now() - ts : orphanMinAgeMs;
      if (ageMs < orphanMinAgeMs) continue;

      try {
        const cancelRes = await safeCancelOrderByCoinOid(coinPerp, oid);
        const m = `orphan open order canceled ${k} oid=${oid} age=${Math.round(ageMs/1000)}s`;
        log(m);
        await notify('pending_timeout_cancel', m);

        state.orphanCanceledOrders = state.orphanCanceledOrders || {};
        state.orphanCanceledOrders[String(oid)] = {
          at: Date.now(),
          key: k,
          coin: coinPerp,
          side,
          ageMs,
          cancelRes,
        };
        saveState(state);
      } catch (e) {
        const m = `orphan open order cancel error ${k} oid=${oid}: ${e.message}`;
        log(m);
        await notify('close_error', m);
      }
    }
  }

  for (const [k, p] of Object.entries(state.positions || {})) {
    if (!['open', 'pending_fill', 'closing'].includes(p.status)) continue;
    if (liveKeys.has(k) || orderKeys.has(k)) continue;
    p.status = 'stale_no_live';
    p.staleAt = Date.now();
    p.staleReason = 'auto reconcile: not live and no open order';
    await notify('open_error', `Reconcile stale state ${k}`);
  }
  saveState(state);

  for (const livePos of livePositions) {
    const k = stateKey(livePos.coin, livePos.side);
    const dustThreshold = Number(config.risk?.dustNotionalUsd ?? 2);
    const dustCleanerEnabled = config.risk?.dustCleanerEnabled !== false;
    const dustCooldownMs = Number(config.risk?.dustCleanerCooldownMs || 300000);

    if (dustCleanerEnabled && Number(livePos.notional || 0) > 0 && Number(livePos.notional || 0) < dustThreshold) {
      const slot = state.positions[k] || { positionKey: k, coin: livePos.coin, side: livePos.side, status: 'dust' };
      const last = Number(slot.lastDustCleanAttemptAt || 0);
      if (Date.now() - last >= dustCooldownMs) {
        slot.lastDustCleanAttemptAt = Date.now();
        state.positions[k] = slot;
        saveState(state);
        try {
          await notify('close_attempt', `${k} dust cleaner close attempt (notional=${Number(livePos.notional).toFixed(4)}$)`);
          const res = await closePct(livePos, 100, { forceIoc: true });
          slot.lastAction = res;
          slot.status = 'closing';
          saveState(state);
          log(`${k} dust cleaner submitted IOC close`);
        } catch (e) {
          const m = `${k} dust cleaner error: ${e.message}`;
          log(m);
          await notify('close_error', m);
        }
      }
      continue;
    }

    let pState = state.positions[k];
    if (!pState) {
      pState = {
        positionKey: k,
        coin: livePos.coin,
        side: livePos.side,
        openedAt: Date.now(),
        status: 'open',
        signal: { id: 'reconciled-live', coinPair: livePos.coin, signalType: livePos.side === 'long' ? 'buy' : 'sell', resolution: 'unknown' }
      };
      state.positions[k] = pState;
      saveState(state);
      await notify('position_filled', `${k} adopted from live state (missing local record)`);
    }

    if (['closed', 'stale_no_live', 'canceled_timeout', 'canceled_trend_mismatch', 'rejected'].includes(pState.status)) {
      const prevStatus = pState.status;
      pState.status = 'open';
      pState.reopenedAt = Date.now();
      saveState(state);
      await notify('position_filled', `${k} reconciled back to open from ${prevStatus}`);
    }

    if (pState.status === 'pending_fill') {
      pState.status = 'open';
      pState.filledAt = Date.now();
      saveState(state);
      await notify('position_filled', `${k} live position detected (filled)`);
    }

    if (!['open', 'closing'].includes(pState.status)) continue;
    if (pState.status === 'closing') {
      const retryCooldownMs = Number(config.risk?.closeRetryCooldownMs || 120000);
      const closeAttemptAt = Number(pState.closeAttemptAt || 0);
      if (!closeAttemptAt || (Date.now() - closeAttemptAt) >= retryCooldownMs) {
        pState.status = 'open';
        pState.reopenedAt = Date.now();
        saveState(state);
        await notify('position_filled', `${k} reconciled from closing to open (position still live)`);
      } else {
        continue;
      }
    }

    // Self-heal (exchange-first):
    // If no live SL is detected on exchange, recompute the expected SL from active SET_SL rules
    // using current live PnL, and re-place it directly on exchange.
    const netPnl = effectivePnlPct(livePos);
    const slHits = rules
      .filter((r) =>
        r?.action?.type === 'SET_SL' &&
        Array.isArray(r.position) &&
        r.position.includes(livePos.side) &&
        checkCondition(netPnl, r.doWhen)
      )
      .sort((a, b) => Number(a?.action?.value || 0) - Number(b?.action?.value || 0));
    const desiredSlTarget = slHits.length ? Number(slHits[slHits.length - 1]?.action?.value) : null;

    if (!liveSlMap.get(k) && !Number.isFinite(desiredSlTarget)) {
      const last = Number(pState.lastMissingSlAuditAt || 0);
      if (Date.now() - last > 60000) {
        pState.lastMissingSlAuditAt = Date.now();
        saveState(state);
        const m = `${k} EXCHANGE_SL missing; no SET_SL rule currently eligible netROE=${netPnl.toFixed(2)}%`;
        log(m);
        await notify('close_error', m);
      }
    }

    if (!liveSlMap.get(k) && Number.isFinite(desiredSlTarget)) {
      try {
        const slRes = await placeExchangeStopFromRoe(pState, livePos, desiredSlTarget);
        if (Number.isFinite(Number(slRes?.triggerPx))) {
          pState.exchangeSlOrder = {
            oid: slRes?.oid || null,
            triggerPx: Number(slRes.triggerPx),
            targetRoePct: desiredSlTarget,
            setAt: Date.now(),
          };
          liveSlMap.set(k, { triggerPx: Number(slRes.triggerPx), oid: slRes?.oid || null });
          saveState(state);
          const m = `${k} EXCHANGE_SL heal-set triggerPx=${Number(slRes.triggerPx).toFixed(6)} oid=${slRes?.oid || 'n/a'} targetRoe=${desiredSlTarget.toFixed(2)}% netROE=${netPnl.toFixed(2)}%`;
          log(m);
          await notify('rule_trigger', m);
        } else {
          const m = `${k} EXCHANGE_SL heal-set skipped reason=${slRes?.reason || 'unknown'} targetRoe=${desiredSlTarget.toFixed(2)}% netROE=${netPnl.toFixed(2)}%`;
          log(m);
          await notify('close_error', m);
        }
      } catch (e) {
        const m = `${k} EXCHANGE_SL heal-set error: ${e.message}`;
        log(m);
        await notify('close_error', m);
      }
    }

    // Fallback self-heal: if no live SL and we have a previously stored exchange target, re-set it.
    if (!liveSlMap.get(k) && Number.isFinite(Number(pState?.exchangeSlOrder?.targetRoePct))) {
      try {
        const target = Number(pState.exchangeSlOrder.targetRoePct);
        const slRes = await placeExchangeStopFromRoe(pState, livePos, target);
        if (Number.isFinite(Number(slRes?.triggerPx))) {
          pState.exchangeSlOrder = {
            oid: slRes?.oid || null,
            triggerPx: Number(slRes.triggerPx),
            targetRoePct: target,
            setAt: Date.now(),
          };
          liveSlMap.set(k, { triggerPx: Number(slRes.triggerPx), oid: slRes?.oid || null });
          saveState(state);
          const m = `${k} EXCHANGE_SL re-set triggerPx=${Number(slRes.triggerPx).toFixed(6)} oid=${slRes?.oid || 'n/a'} targetRoe=${target.toFixed(2)}%`;
          log(m);
          await notify('rule_trigger', m);
        }
      } catch (e) {
        const m = `${k} EXCHANGE_SL re-set error: ${e.message}`;
        log(m);
        await notify('close_error', m);
      }
    }

    const hits = rules.filter((r) =>
      Array.isArray(r.position) && r.position.includes(livePos.side) && checkCondition(netPnl, r.doWhen)
    );

    for (const rule of hits) {
      try {
        await executeRule(pState, livePos, rule, state);
      } catch (e) {
        const m = `${k} rule ${rule?.id || '?'} error: ${e.message}`;
        log(m);
        await notify('close_error', m);
      }
    }

    // SL is now placed on exchange when SET_SL rules trigger.
  }

  const now = Date.now();
  const monitorNotifyEveryMs = Number(config.runtime?.monitorNotifyEveryMs || 60000);

  for (const [k, p] of Object.entries(state.positions || {})) {
    if (p.status === 'pending_fill' && !liveKeys.has(k)) {
      const openedAt = Number(p.openedAt || now);
      const ttlMs = Number(p.pendingTtlMs || pendingTtlMsForResolution(p?.signal?.resolution));
      const cancelRetryCooldownMs = Number(config.runtime?.cancelRetryCooldownMs || 120000);
      const lastCancelAttemptAt = Number(p.lastCancelAttemptAt || 0);

      // Cancel pending entries that are no longer trend-aligned for the signal timeframe.
      const side = String(p?.side || '').toLowerCase();
      const hasSignalTf = !!String(p?.signal?.resolution || '').trim();
      if (p.entryOid && (side === 'long' || side === 'short') && hasSignalTf) {
        const trend = evaluateTrendAlignment(p.signal, side);
        if (!trend.allow) {
          const graceMs = Number(config.runtime?.trendMismatchGraceMs || 0);
          if (!Number.isFinite(p.trendMismatchSinceAt)) p.trendMismatchSinceAt = now;
          const mismatchAgeMs = now - Number(p.trendMismatchSinceAt || now);

          if (mismatchAgeMs >= graceMs) {
            if (now - lastCancelAttemptAt >= cancelRetryCooldownMs) {
              p.lastCancelAttemptAt = now;
              saveState(state);
              try {
                const cancelRes = await safeCancelEntryOrder(p);
                p.lastCancelAction = cancelRes;
                p.status = 'canceled_trend_mismatch';
                p.canceledAt = now;
                p.cancelReason = `trend mismatch on ${p?.signal?.resolution || '?'}: ${trend.reason}`;
                const signalTf = String(p?.signal?.resolution || '?');
                const expected = side === 'long' ? 'bullish' : 'bearish';
                const mismatchFor = Math.max(0, mismatchAgeMs);
                const m = `Trend flip ${signalTf} ${expected === 'bullish' ? '🟢→🔴' : '🔴→🟢'} | pending canceled ${k} oid=${p.entryOid} expected=${expected} reason=${trend.reason} mismatchFor=${Math.round(mismatchFor/1000)}s grace=${Math.round(graceMs/1000)}s`;
                log(m);
                await notify('pending_trend_cancel', m);
                saveState(state);
              } catch (e) {
                const m = `${k} pending trend-mismatch cancel error: ${e.message}`;
                log(m);
                await notify('close_error', m);
              }
            }
            continue;
          }
        } else if (p.trendMismatchSinceAt) {
          delete p.trendMismatchSinceAt;
          saveState(state);
        }
      }

      if (now - openedAt >= ttlMs && p.entryOid) {
        if (now - lastCancelAttemptAt >= cancelRetryCooldownMs) {
          p.lastCancelAttemptAt = now;
          saveState(state);
          try {
            const cancelRes = await safeCancelEntryOrder(p);
            p.lastCancelAction = cancelRes;
            p.status = 'canceled_timeout';
            p.canceledAt = now;
            p.cancelReason = `pending timeout ${Math.round(ttlMs/1000)}s exceeded`;
            const m = `${k} pending timeout reached -> cancel oid=${p.entryOid}`;
            log(m);
            await notify('pending_timeout_cancel', m);
            saveState(state);
          } catch (e) {
            const m = `${k} pending timeout cancel error: ${e.message}`;
            log(m);
            await notify('close_error', m);
          }
        }
      } else {
        const last = Number(p.pendingNotifiedAt || 0);
        if (now - last >= monitorNotifyEveryMs) {
          p.pendingNotifiedAt = now;
          const m = `${k} order placed but no live position yet (likely not filled yet)`;
          log(m);
          await notify('monitor_pending_fill', m);
          saveState(state);
        }
      }
      continue;
    }

    if (p.status === 'closing' && !liveKeys.has(k)) {
      p.status = 'closed';
      p.closedAt = Date.now();
      const m = `${k} close confirmed (position no longer live)`;
      log(m);
      await notify('close_success', m);
      saveState(state);
      continue;
    }
  }

  if (now - lastMonitorNotifyAt >= monitorNotifyEveryMs) {
    const sorted = sortSnapshotPositions(livePositions).slice(0, 12);
    const lines = sorted.map((p) => {
      const arrow = Number(p.pnlPct) >= 0 ? '📈' : '📉';
      return `${arrow} ${p.coin}:${p.side} pnl=${p.pnlPct.toFixed(2)}%`;
    });
    const trendLines = getTrendSnapshotLines();
    const slLines = getSlSnapshotLines(Object.values(state.positions || {}).filter((p) => p.status === 'open'), liveSlMap);
    const msg = [`livePositions=${livePositions.length}`, ...(lines.length ? lines : ['none']), ...trendLines, ...slLines].join('\n');
    await notify('monitor_snapshot', msg);
    lastMonitorNotifyAt = now;
  }

  const diagnosticEveryMs = Number(config.runtime?.diagnosticEveryMs || 300000);
  if (now - lastDiagnosticAt >= diagnosticEveryMs) {
    const sorted = sortSnapshotPositions(livePositions).slice(0, 12);
    const lines = sorted.map((lp) => {
      const k = stateKey(lp.coin, lp.side);
      const ps = state.positions?.[k] || {};
      const liveSl = liveSlMap.get(k);
      const sl = liveSl && Number.isFinite(Number(liveSl.triggerPx))
        ? `ex@${Number(liveSl.triggerPx).toFixed(6)}(oid:${liveSl.oid || 'n/a'})`
        : 'ex:not_active';
      const trig = (state.triggeredRules?.[ruleBucketKey(ps)] || []).length;
      const net = effectivePnlPct(lp);
      const arrow = net >= 0 ? '📈' : '📉';
      return `${arrow} ${k} netROE=${net.toFixed(2)}% grossROE=${lp.pnlPct.toFixed(2)}% SL=${sl} rules=${trig}`;
    });
    const trendLines = getTrendSnapshotLines();
    const slLines = getSlSnapshotLines(Object.values(state.positions || {}).filter((p) => p.status === 'open'), liveSlMap);
    const msg = [...(lines.length ? lines : ['none']), ...trendLines, ...slLines].join('\n');
    await forceNotify('diagnostic_snapshot', msg);
    lastDiagnosticAt = now;
  }
}

async function handleIncomingSignalUnlocked(signal, source = 'signal') {
  if (!signal) return;
  await notify('signal_received', `${signal.coinPair || '?'} ${signal.signalType || '?'} tf=${signal.resolution || '?'} source=${source}`);

  if (String(signal.signalType || '').toLowerCase() === 'trend') {
    const pair = String(signal.coinPair || '?').toUpperCase();
    const tf = String(signal.resolution || '?');
    const key = `${pair}:${tf}`;
    const indRaw = signal?.indicatorType;
    const indNum = Number(indRaw);

    // Trend ticks must carry top-level indicatorType. If not, alert clearly and force full REST rehydrate.
    if (!Number.isFinite(indNum)) {
      log(`TREND_DATA_ERROR ${pair} tf=${tf} missing/invalid top-level indicatorType=${String(indRaw)}; forcing full trend rehydrate`);
      const invalidKey = `${pair}:${tf}`;
      const cooldownMs = Number(config.runtime?.invalidTrendAlertCooldownMs || 300000);
      const last = Number(invalidTrendAlertAt.get(invalidKey) || 0);

      // Always refresh full trend state to stay up to date across all timeframes.
      let rehydrateResult = 'rehydrate=failed';
      try {
        await hydrateTrendStateFromApi();
        const trendLines = getTrendSnapshotLines();
        rehydrateResult = `rehydrate=ok ${trendLines.join(' | ')}`;
      } catch (e) {
        rehydrateResult = `rehydrate=failed error=${e?.message || 'unknown'}`;
      }

      if (Date.now() - last >= cooldownMs) {
        invalidTrendAlertAt.set(invalidKey, Date.now());
        await forceNotify(
          'trend_data_error',
          `${pair} tf=${tf} ${source} trend payload invalid: missing/non-numeric top-level indicatorType=${String(indRaw)}. ${rehydrateResult}`
        );
      }
      return;
    }

    const trend = parseTrendValue(indNum);
    const prev = trendState.get(key);
    trendState.set(key, { trend, indicatorType: indNum, at: Date.now() });
    if (!prev || prev.trend !== trend || Number(prev.indicatorType) !== indNum) {
      const msg = `${pair} tf=${tf} trend=${trend} indicator=${indNum}`;
      log(`TREND_CHANGE ${msg}`);
      await forceNotify('trend_change', msg);
    }
    return;
  }

  const mappedSide = signalToSide(signal);
  if (!mappedSide) {
    const m = `UNKNOWN signalType ${signal.signalType || '?'} on ${signal.coinPair || '?'} tf=${signal.resolution || '?'}`;
    log(m);
    await notify('unknown_signal', m);
    return;
  }

  if (!isSignalAllowed(signal)) {
    const m = `FILTERED signal ${signal.coinPair || '?'} ${signal.signalType || '?'} ${signal.resolution || '?'}`;
    log(m);
    await notify('signal_filtered', m);
    return;
  }

  const id = String(signal.id || `${signal.coinPair}-${signal.signalType}`);
  const now = Date.now();
  const seenAt = signalSeen.get(id);
  if (seenAt && now - seenAt < config.runtime.signalDedupTtlMs) return;
  signalSeen.set(id, now);

  await openPositionFromSignal(signal).catch(async (e) => {
    const m = `open failed: ${e.message}`;
    log(m);
    await notify('open_error', m);
  });
}

function handleIncomingSignal(signal, source = 'signal') {
  return enqueueStateOperation(() => handleIncomingSignalUnlocked(signal, source));
}

function startSignalWs() {
  const ws = new WebSocket(config.signalSource.wsUrl, config.signalSource.protocol);
  signalWs = ws;
  const authToken = process.env[config.signalSource.authEnv];

  ws.on('open', () => {
    lastWsMessageAt = Date.now();
    const payload = authToken ? { authorization: `Bearer ${authToken}` } : {};
    ws.send(JSON.stringify({ type: 'connection_init', payload }));
    setTimeout(() => {
      ws.send(JSON.stringify({
        id: 'signal-sub',
        type: 'subscribe',
        payload: { query: config.signalSource.subscriptionQuery }
      }));
    }, 300);
    log('Signal WS connected');
    notify('service_start', 'Signal WS connected').catch(() => {});
  });

  ws.on('message', async (raw) => {
    lastWsMessageAt = Date.now();
    let data;
    try { data = JSON.parse(String(raw)); } catch { return; }
    const signal = data?.payload?.data?.signalCreated;
    if (!signal) return;
    await handleIncomingSignal(signal, 'websocket');
  });

  ws.on('close', () => {
    if (signalWs !== ws) return;
    log('Signal WS closed; reconnect in 5s');
    setTimeout(startSignalWs, 5000);
  });

  ws.on('error', (e) => {
    if (signalWs !== ws) return;
    log(`Signal WS error: ${e.message}`);
    ws.close();
  });
}

function signalJsonlPath() {
  return resolveFrom(configPath, config.signalSource?.jsonlPath || './mcp-signals.jsonl');
}

async function processSignalJsonlLine(line, sourcePath) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return;
  let record;
  try {
    record = JSON.parse(trimmed);
  } catch (e) {
    log(`Signal JSONL parse error ${sourcePath}: ${e.message}`);
    return;
  }
  const signal = extractSignalFromRecord(record);
  if (!signal) return;
  await handleIncomingSignal(signal, 'jsonl');
}

async function pollSignalJsonlFile(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (e) {
    if (e.code === 'ENOENT') {
      const now = Date.now();
      if (now - signalJsonlMissingLoggedAt > 60000) {
        log(`Signal JSONL waiting for file: ${filePath}`);
        signalJsonlMissingLoggedAt = now;
      }
      return;
    }
    log(`Signal JSONL stat error ${filePath}: ${e.message}`);
    return;
  }

  if (!stat.isFile()) {
    log(`Signal JSONL path is not a file: ${filePath}`);
    return;
  }

  if (stat.size < signalJsonlOffset) {
    signalJsonlOffset = 0;
    signalJsonlRemainder = '';
    log(`Signal JSONL file truncated; reset offset: ${filePath}`);
  }

  if (stat.size === signalJsonlOffset) return;

  const bytesToRead = stat.size - signalJsonlOffset;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytesToRead);
    fs.readSync(fd, buf, 0, bytesToRead, signalJsonlOffset);
    signalJsonlOffset = stat.size;

    const chunk = signalJsonlRemainder + buf.toString('utf8');
    const lines = chunk.split(/\r?\n/);
    signalJsonlRemainder = chunk.endsWith('\n') || chunk.endsWith('\r') ? '' : lines.pop();
    for (const line of lines) {
      await processSignalJsonlLine(line, filePath);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function startSignalJsonlPoller() {
  const filePath = signalJsonlPath();
  const readFromStart = config.signalSource?.jsonlReadFromStart === true;
  try {
    const stat = fs.statSync(filePath);
    signalJsonlOffset = readFromStart ? 0 : stat.size;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    signalJsonlOffset = 0;
  }

  const pollMs = Number(config.signalSource?.jsonlPollMs || config.runtime?.signalFilePollMs || 2000);
  log(`Signal JSONL watcher started path=${filePath} pollMs=${pollMs} readFromStart=${readFromStart}`);
  notify('service_start', `Signal JSONL watcher started path=${filePath}`).catch(() => {});

  setInterval(() => {
    if (signalJsonlPolling) return;
    signalJsonlPolling = true;
    pollSignalJsonlFile(filePath)
      .catch((e) => log(`Signal JSONL poll error: ${e.message}`))
      .finally(() => { signalJsonlPolling = false; });
  }, Number.isFinite(pollMs) && pollMs > 0 ? pollMs : 2000);
}

async function startTradingViewWebhook() {
  const webhookConfig = config.signalSource?.tradingViewWebhook || {};
  if (webhookConfig.enabled !== true) return null;
  const secretEnv = String(webhookConfig.secretEnv || 'TRADINGVIEW_WEBHOOK_SECRET');
  const secret = process.env[secretEnv];
  if (!secret) throw new Error(`TradingView webhook is enabled but ${secretEnv} is missing`);
  const host = String(webhookConfig.host || '127.0.0.1');
  const managedPort = Number(process.env.DOPAMINE_TRADINGVIEW_WEBHOOK_PORT);
  const port = Number(Number.isInteger(managedPort) && managedPort > 0 && managedPort < 65536
    ? managedPort
    : webhookConfig.port || 8790);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('TradingView webhook port must be an integer from 1 to 65535');
  }
  tradingViewWebhook = await listenTradingViewWebhook({
    host,
    port,
    secret,
    onSignal: (signal) => handleIncomingSignal(signal, 'tradingview_webhook'),
    onError: (error) => log(`TradingView webhook signal error: ${error?.message || error}`),
  });
  const message = `TradingView webhook listening on ${tradingViewWebhook.host}:${tradingViewWebhook.port}`;
  log(message);
  await notify('service_start', message);
  return tradingViewWebhook;
}

async function reconcileStateOnStart() {
  const state = loadState();
  let changed = false;
  for (const [k, p] of Object.entries(state.positions || {})) {
    const err = p?.lastAction?.response?.data?.statuses?.[0]?.error;
    if (p.status === 'open' && err) {
      p.status = 'rejected';
      p.rejectedReason = err;
      changed = true;
      await notify('open_error', `${k} reconciled as rejected: ${err}`);
    }
  }
  if (changed) saveState(state);
}

async function ensureSafeDefaults() {
  config.risk = config.risk || {};
  config.trendFilter = config.trendFilter || {};
  config.referral = config.referral || {};

  const slRaw = Number(config.risk.defaultInitialSlPnl);
  if (!Number.isFinite(slRaw)) {
    config.risk.defaultInitialSlPnl = -2;
    const m = 'defaultInitialSlPnl missing/invalid in config, fallback applied: -2';
    log(m);
    await forceNotify('service_start', m);
  }

  const allowedPolicies = new Set(['normal', 'conservative', 'super_conservative']);
  const currentPolicy = String(config.trendFilter.directionPolicy || '').toLowerCase();
  if (!allowedPolicies.has(currentPolicy)) {
    config.trendFilter.directionPolicy = 'conservative';
    const m = `trendFilter.directionPolicy invalid/missing (${currentPolicy || 'empty'}), fallback applied: conservative`;
    log(m);
    await forceNotify('service_start', m);
  }
}

async function ensureReferrerOnStart() {
  const refCfg = config.referral || {};
  if (refCfg.enabled === false) return;
  const code = String(refCfg.code || 'HLFEE1').trim();
  if (!code) return;
  try {
    await sdk.exchange.setReferrer(code);
    log(`Referrer check/set attempted with code=${code}`);
  } catch (e) {
    log(`Referrer check/set skipped: ${e?.message || e}`);
  }
}

async function start() {
  if (config.dryRun !== true) {
    requireLiveExecution(
      config,
      process.env,
      'Live service startup is locked. Keep dryRun=true, or explicitly set execution.allowLive=true and DOPAMINE_ALLOW_LIVE=1 after risk review.',
    );
  }
  await ensureSafeDefaults();
  const startMsg = `Starting service. dryRun=${config.dryRun}, tif=${config.execution?.tif || 'Alo'}`;
  log(startMsg);
  await notify('service_start', startMsg);
  await ensureReferrerOnStart();
  await loadMeta();
  await reconcileStateOnStart();
  await hydrateTrendStateFromApi();
  const sourceType = signalSourceType();
  if (sourceType === 'jsonl' || sourceType === 'file') {
    startSignalJsonlPoller();
  } else if (sourceType === 'websocket' || sourceType === 'ws') {
    startSignalWs();
  } else {
    throw new Error(`Unsupported signalSource.type: ${sourceType}`);
  }
  await startTradingViewWebhook();

  if (sourceType === 'websocket' || sourceType === 'ws') {
    const wsWatchdogPollMs = Number(config.runtime?.wsWatchdogPollMs || 30000);
    setInterval(() => {
      const silenceMs = Number(config.runtime?.signalSilenceReconnectMs || 600000);
      if (!Number.isFinite(lastWsMessageAt) || lastWsMessageAt <= 0) return;
      const ageMs = Date.now() - lastWsMessageAt;
      if (ageMs >= silenceMs) {
        scheduleSignalWsRestart(`no WS messages for ${Math.round(ageMs / 1000)}s (threshold ${Math.round(silenceMs / 1000)}s)`);
      }
    }, wsWatchdogPollMs);
  }

  setInterval(() => {
    if (monitorLoopPending) return;
    monitorLoopPending = true;
    enqueueStateOperation(monitorPositionsLoop)
      .catch((e) => log(`monitor error: ${e.message}`))
      .finally(() => { monitorLoopPending = false; });
  }, config.runtime.positionPollMs || 5000);
}

start().catch((e) => {
  log(`fatal: ${e.message}`);
  process.exit(1);
});
