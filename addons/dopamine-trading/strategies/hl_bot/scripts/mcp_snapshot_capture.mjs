#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync, closeSync, unlinkSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
if (existsSync(`${root}/STOP`)) {
  console.log('STOP_FILE_PRESENT mcp_snapshot_capture skipped');
  process.exit(0);
}
const out = `${root}/mcp_snapshot.json`;
const mcpHealthFile = `${root}/state/mcp_health.json`;
const stFlipWakeupFile = `${root}/state/st_flip_wakeup.json`;
const symFile = `${root}/config/symbol_list.json`;
const lockFile = `${root}/run/mcp_snapshot_capture.lock`;
const cfgFile = `${root}/config/default_config.json`;
const correlationCacheFile = `${root}/state/correlation_cache.json`;
mkdirSync(`${root}/run`, { recursive: true });
mkdirSync(`${root}/state`, { recursive: true });

function loadConfig() {
  try { return JSON.parse(readFileSync(cfgFile, 'utf8')); } catch { return {}; }
}
const cfg = loadConfig();
const tvRoot = process.env.TRADINGVIEW_MCP_ROOT || cfg?.tradingviewMcpRoot || cfg?.tradingview_mcp?.root || '/data/.openclaw/workspace/tradingview-mcp-jackson';
const tv = resolve(tvRoot, process.env.TRADINGVIEW_MCP_CLI || cfg?.tradingviewMcpCli || cfg?.tradingview_mcp?.cli || 'src/cli/index.js');
function normalizeTfLabel(tf, fallback = '15m') {
  const v = String(tf || fallback).trim().toLowerCase();
  if (/^\d+$/.test(v)) return `${v}m`;
  if (v === '60' || v === '1h') return '1h';
  if (v.endsWith('min')) return `${parseInt(v, 10)}m`;
  return v;
}
function tvTf(tf) {
  const v = normalizeTfLabel(tf);
  if (v.endsWith('m')) return String(parseInt(v, 10));
  if (v.endsWith('h')) return String(parseInt(v, 10) * 60);
  return String(tf || '15');
}
const entryTfLabel = normalizeTfLabel(cfg?.scanner?.timeframe, '15m');
const htfTfLabel = normalizeTfLabel(cfg?.scanner?.htf_timeframe || cfg?.filters?.htf_supertrend_timeframe, '1h');
const entryTfTv = tvTf(entryTfLabel);
const htfTfTv = tvTf(htfTfLabel);
const htfKey = htfTfLabel.replace(/[^0-9a-z]/gi, '').toLowerCase();

let lockFd = null;
try {
  lockFd = openSync(lockFile, 'wx');
  writeFileSync(lockFd, `${process.pid} ${new Date().toISOString()}\n`);
} catch {
  console.error(`snapshot capture already running: ${lockFile}`);
  process.exit(75);
}
process.on('exit', () => {
  if (lockFd !== null) { try { closeSync(lockFd); } catch {} }
  try { unlinkSync(lockFile); } catch {}
});

function sh(args, timeout = 30000) {
  const effectiveTimeout = Math.min(Number(timeout || 30000), Number(cfg?.scanner?.mcp_cli_timeout_ms || 20000));
  const s = execFileSync('node', [tv, ...args], { cwd: tvRoot, encoding: 'utf8', timeout: effectiveTimeout, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(s);
}
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function waitState(expectedSymbol = null, expectedTf = null, timeoutMs = 20000) {
  timeoutMs = Math.min(Number(timeoutMs || 20000), Number(cfg?.scanner?.mcp_settle_timeout_ms || 12000));
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    try {
      last = sh(['state'], 15000);
      const symOk = !expectedSymbol || String(last.symbol || '').toUpperCase() === String(expectedSymbol).toUpperCase();
      const tfOk = !expectedTf || String(last.resolution || '') === String(expectedTf);
      if (last.success && symOk && tfOk) return last;
    } catch {}
    sleep(750);
  }
  throw new Error(`chart did not settle to symbol=${expectedSymbol || '*'} tf=${expectedTf || '*'} last=${JSON.stringify(last)}`);
}
function setSymbolSettled(symbol) {
  const r = sh(['symbol', symbol], Number(cfg?.scanner?.mcp_symbol_timeout_ms || 20000));
  if (!r.success) throw new Error(r.error || `symbol ${symbol} failed`);
  sleep(800);
  return waitState(symbol, null, Number(cfg?.scanner?.mcp_settle_timeout_ms || 12000));
}
function setTimeframeSettled(tf) {
  const r = sh(['timeframe', tf], Number(cfg?.scanner?.mcp_timeframe_timeout_ms || 15000));
  if (!r.success) throw new Error(r.error || `timeframe ${tf} failed`);
  sleep(600);
  return waitState(null, tf, Number(cfg?.scanner?.mcp_settle_timeout_ms || 12000));
}
function num(v) {
  if (v === undefined || v === null) return null;
  const n = Number(String(v).replace(/,/g, '').replace(/[^0-9+\-.eE]/g, ''));
  return Number.isFinite(n) ? n : null;
}
function tvSymbol(sym) {
  if (sym === 'FET') return 'BINANCE:FETUSDT.P';
  return `BYBIT:${sym}USDT.P`;
}
function getStudyValues() {
  const r = sh(['values'], Number(cfg?.scanner?.mcp_values_timeout_ms || 20000));
  if (!r.success) throw new Error(r.error || 'values failed');
  const studies = r.studies || [];
  const atf = studies.find(s => /Adaptive Trend Finder/i.test(s.name || '')) || studies[0] || {};
  return atf.values || {};
}
function signalList(values) {
  const keys = [
    'ST Flip BUY','ST Flip SELL','ST+ADX BUY','ST+ADX SELL',
    'EMA200 BUY','EMA200 SELL','Mid BUY','Mid SELL','FIB BUY','FIB SELL',
    'Re-entry BUY','Re-entry SELL','Range BUY','Range SELL','BUY shape','SELL shape'
  ];
  const out = [];
  for (const k of keys) {
    const v = num(values[k]);
    if (v && Math.abs(v) > 0.000001) out.push({ signal: k, value: v, vol_ratio: 1 });
  }
  return out;
}
function readAllSymbols() {
  let syms = ['BTC', 'ETH'];
  let maxSymbols = Number(process.env.HL_BOT_MAX_SYMBOLS || 13);
  maxSymbols = Number(cfg?.scanner?.max_symbols || maxSymbols);
  if (existsSync(symFile)) {
    const d = JSON.parse(readFileSync(symFile, 'utf8'));
    syms = (d.symbols || []).map(x => String(x.symbol || '').toUpperCase()).filter(Boolean);
  }
  for (const s of ['BTC','ETH']) if (!syms.includes(s)) syms.unshift(s);
  return [...new Set(syms)].slice(0, maxSymbols);
}
function loadPrevious() {
  try { return JSON.parse(readFileSync(out, 'utf8')); } catch { return { symbols: {} }; }
}
function loadHealth() {
  try { return JSON.parse(readFileSync(mcpHealthFile, 'utf8')); } catch { return {}; }
}
function saveHealth(patch) {
  const old = loadHealth();
  const next = { ...old, ...patch, updated_at: new Date().toISOString() };
  if (next.status === 'ok') {
    delete next.last_error;
  } else if (next.status === 'partial' && !patch.last_error) {
    next.last_error = `partial scan: ${next.errors || 0} symbol error(s)`;
  }
  writeFileSync(mcpHealthFile, JSON.stringify(next, null, 2) + '\n');
}
function freshCorrelationCache() {
  const ttl = Number(cfg?.scanner?.correlation_cache_ttl_seconds || 1200);
  try {
    const d = JSON.parse(readFileSync(correlationCacheFile, 'utf8'));
    const ts = Date.parse(d.generated_at || d.updated_at || '');
    if (!Number.isFinite(ts)) return false;
    return (Date.now() - ts) <= ttl * 1000;
  } catch { return false; }
}
function staleSnapshotSymbols(all, maxAgeMs = null) {
  if (maxAgeMs === null) {
    const cfgMax = Number(cfg?.scan_health?.max_snapshot_age_seconds || cfg?.scanner?.scan_health?.max_snapshot_age_seconds || 0);
    maxAgeMs = (cfgMax > 0 ? cfgMax : 20 * 60) * 1000;
  }
  const prev = loadPrevious();
  const out = [];
  for (const sym of all) {
    const d = prev.symbols?.[sym];
    const ts = Date.parse(d?.captured_at || d?.updated_at || d?.bar_time || 0);
    if (!d || !Number.isFinite(ts) || Date.now() - ts > maxAgeMs) out.push(sym);
  }
  return out;
}
function signalSymbols(all) {
  const prev = loadPrevious();
  return all.filter(sym => (prev.symbols?.[sym]?.signals || []).length > 0);
}
function stSide(price, st) {
  const p = Number(price), s = Number(st);
  if (!Number.isFinite(p) || !Number.isFinite(s) || p <= 0 || s <= 0) return null;
  return p > s ? 'bull' : p < s ? 'bear' : null;
}
function selectBatch(all) {
  const health = loadHealth();
  const failedRecovery = health.status === 'failed';
  const partialRecovery = health.status && health.status !== 'ok' && health.status !== 'failed';
  const configuredMax = Number(cfg?.scanner?.max_symbols || process.env.HL_BOT_SCAN_MAX_SYMBOLS || 15);
  const recoveryMax = Number(cfg?.scanner?.recovery_max_symbols || 5);
  // Partial scans often mean only one or two symbols failed. Do not shrink the next
  // cycle to 5 symbols, because reconcile then sees the unscanned universe as stale.
  // Only use the small recovery batch after a complete MCP failure.
  const max = failedRecovery ? Math.min(configuredMax, recoveryMax) : configuredMax;
  const stateFile = `${root}/run/snapshot_offset.json`;
  let offset = 0;
  try { offset = Number(JSON.parse(readFileSync(stateFile, 'utf8')).offset || 0); } catch {}
  if (freshCorrelationCache()) {
    const preferred = [...new Set([...signalSymbols(all), ...staleSnapshotSymbols(all), ...all])];
    const batch = preferred.slice(0, Math.min(max, preferred.length));
    writeFileSync(stateFile, JSON.stringify({ offset, mode: failedRecovery ? 'recovery-cache' : partialRecovery ? 'partial-cache-full' : 'signal-only-cache', max, updated_at: new Date().toISOString() }, null, 2) + '\n');
    return batch;
  }
  const batch = [];
  for (let i = 0; i < Math.min(max, all.length); i++) batch.push(all[(offset + i) % all.length]);
  writeFileSync(stateFile, JSON.stringify({ offset: (offset + batch.length) % all.length, mode: failedRecovery ? 'recovery-rotation' : partialRecovery ? 'partial-rotation-full' : 'full-rotation', max, updated_at: new Date().toISOString() }, null, 2) + '\n');
  return batch;
}

const allSymbols = readAllSymbols();
const symbols = selectBatch(allSymbols);
const prev = loadPrevious();
const snap = { generated_at: new Date().toISOString(), timeframe: entryTfLabel, htf_timeframe: htfTfLabel, all_symbols: allSymbols, scanned_symbols: symbols, symbols: { ...(prev.symbols || {}) } };
const errors = [];

for (const sym of symbols) {
  try {
    console.log(`scan ${sym}`);
    const expected = tvSymbol(sym);
    setSymbolSettled(expected);
    setTimeframeSettled(entryTfTv);
    const barsResp = sh(['ohlcv', '-n', '25'], Number(cfg?.scanner?.mcp_ohlcv_timeout_ms || 20000));
    waitState(expected, entryTfTv, Number(cfg?.scanner?.mcp_settle_timeout_ms || 12000));
    const vEntry = getStudyValues();
    setTimeframeSettled(htfTfTv);
    const vHtf = getStudyValues();
    setTimeframeSettled('240');
    const v4h = getStudyValues();
    const bars = barsResp.bars || [];
    const row = {
      tv_symbol: tvSymbol(sym),
      bars,
      bar_time: bars.length ? bars[bars.length - 1].time : null,
      price: bars.length ? num(bars[bars.length - 1].close) : null,
      close: bars.length ? num(bars[bars.length - 1].close) : null,
      captured_at: new Date().toISOString(),
      signals: signalList(vEntry),
      ema20: num(vEntry['EMA20']),
      ema20_entry: num(vEntry['EMA20']),
      ema20_15m: num(vEntry['EMA20']),
      ema50_entry: num(vEntry['EMA50']),
      ema50_15m: num(vEntry['EMA50']),
      ema50: num(vHtf['EMA50']),
      ema50_1h: entryTfLabel === '1h' ? num(vEntry['EMA50']) : num(vHtf['EMA50']),
      ema50_htf: num(vHtf['EMA50']),
      ema200_entry: num(vEntry['EMA200']),
      ema200_15m: num(vEntry['EMA200']),
      ema200_1h: entryTfLabel === '1h' ? num(vEntry['EMA200']) : null,
      st_entry: num(vEntry['Supertrend']),
      st_15m: num(vEntry['Supertrend']),
      supertrend_entry: num(vEntry['Supertrend']),
      supertrend_15m: num(vEntry['Supertrend']),
      st_1h: entryTfLabel === '1h' ? num(vEntry['Supertrend']) : num(vHtf['Supertrend']),
      supertrend_1h: entryTfLabel === '1h' ? num(vEntry['Supertrend']) : num(vHtf['Supertrend']),
      st_4h: num(v4h['Supertrend']),
      supertrend_4h: num(v4h['Supertrend']),
      ema20_1h: entryTfLabel === '1h' ? num(vEntry['EMA20']) : num(vHtf['EMA20']),
      ema20_4h: num(v4h['EMA20']),
      ema20_htf: num(vHtf['EMA20']),
      ema20_4h_bullish: (num(v4h['EMA20']) ?? 0) > 0,
      adx: num(vEntry['ADX Value']),
      adx_entry: num(vEntry['ADX Value']),
      adx_1h: entryTfLabel === '1h' ? num(vEntry['ADX Value']) : num(vHtf['ADX Value']),
      regime: num(vEntry['Regime']),
      regime_entry: num(vEntry['Regime']),
      regime_1h: entryTfLabel === '1h' ? num(vEntry['Regime']) : num(vHtf['Regime']),
      fib_0: num(vEntry['Fib 0%']),
      fib_100: num(vEntry['Fib 100%']),
      pdh: num(vEntry['PDH'] ?? vHtf['PDH'] ?? v4h['PDH']),
      pdl: num(vEntry['PDL'] ?? vHtf['PDL'] ?? v4h['PDL']),
      pwh: num(vEntry['PWH'] ?? vHtf['PWH'] ?? v4h['PWH'] ?? vEntry['• PWH'] ?? vHtf['• PWH'] ?? v4h['• PWH'] ?? vEntry['Previous Week High'] ?? vHtf['Previous Week High'] ?? v4h['Previous Week High']),
      pwl: num(vEntry['PWL'] ?? vHtf['PWL'] ?? v4h['PWL'] ?? vEntry['• PWL'] ?? vHtf['• PWL'] ?? v4h['• PWL'] ?? vEntry['Previous Week Low'] ?? vHtf['Previous Week Low'] ?? v4h['Previous Week Low']),
      pd_bias: num(vEntry['PD Bias'] ?? vHtf['PD Bias'] ?? v4h['PD Bias'] ?? vEntry['PDBias'] ?? vHtf['PDBias'] ?? v4h['PDBias']),
      raw_entry: vEntry,
      raw_15m: vEntry,
      raw_1h: vHtf,
      raw_4h: v4h,
    };
    row[`st_${htfKey}`] = num(vHtf['Supertrend']);
    row[`supertrend_${htfKey}`] = num(vHtf['Supertrend']);
    row[`ema20_${htfKey}`] = num(vHtf['EMA20']);
    row[`ema50_${htfKey}`] = num(vHtf['EMA50']);
    row[`ema200_${htfKey}`] = num(vHtf['EMA200']);
    row[`adx_${htfKey}`] = num(vHtf['ADX Value']);
    row[`regime_${htfKey}`] = num(vHtf['Regime']);
    const oldRow = prev.symbols?.[sym] || {};
    const oldSide = stSide(oldRow.price || oldRow.close || oldRow.last_price, oldRow.st_2h || oldRow.supertrend_2h || oldRow.st_htf || oldRow.supertrend_htf);
    const newSide = stSide(row.price || (bars.length ? bars[bars.length - 1].close : null), row.st_2h || row.supertrend_2h || row.st_htf || row.supertrend_htf);
    if (oldSide && newSide && oldSide !== newSide) {
      row.st_2h_flip = { from: oldSide, to: newSide, detected_at: new Date().toISOString() };
      try {
        writeFileSync(stFlipWakeupFile, JSON.stringify({ symbol: sym, from: oldSide, to: newSide, detected_at: new Date().toISOString(), wakeup_seconds: Number(cfg?.scanner?.st_flip_wakeup_seconds || 300) }, null, 2) + '\n');
      } catch {}
    }
    snap.symbols[sym] = row;
  } catch (e) {
    errors.push({ symbol: sym, error: String(e.message || e) });
  }
}
if (errors.length) snap.errors = errors;
const successCount = symbols.length - errors.length;
if (symbols.length > 0 && successCount === 0) {
  const prevSymbols = Object.keys(prev.symbols || {}).length;
  const oldHealth = loadHealth();
  saveHealth({ status: 'failed', consecutive_failures: Number(oldHealth.consecutive_failures || 0) + 1, last_error: errors[0]?.error || 'all symbols failed', scanned_symbols: symbols });
  console.error(`snapshot failed: all ${symbols.length} symbols failed; keeping previous snapshot with cached_symbols=${prevSymbols}`);
  process.exit(prevSymbols > 0 ? 76 : 2);
}
saveHealth({ status: errors.length ? 'partial' : 'ok', consecutive_failures: 0, last_success_at: new Date().toISOString(), scanned_symbols: symbols, errors: errors.length });
writeFileSync(out, JSON.stringify(snap, null, 2) + '\n');
console.log(`snapshot written: ${out}; scanned=${symbols.join(',')}; cached_symbols=${Object.keys(snap.symbols).length}; errors=${errors.length}`);
if (Object.keys(snap.symbols).length === 0) process.exit(2);
