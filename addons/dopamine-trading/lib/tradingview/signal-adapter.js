'use strict';

const crypto = require('node:crypto');

const LONG_TYPES = new Set(['greendot', 'greendot2', 'bigbuy', 'buy', 'green', 'long']);
const SHORT_TYPES = new Set(['reddot', 'reddot2', 'bigsell', 'sell', 'red', 'short']);
const SAFE_EXTRA_KEYS = new Set([
  'price', 'trigger', 'pearson', 'vwap', 'sl', 'tp', 'tp1', 'tp2',
  'adx', 'ema50', 'ema200', 'mid', 'fib382', 'fib618', 'slPct',
  'atrSL', 'atr', 'bbLower', 'bbUpper', 'bbMid', 'rsi', 'regime',
  'tier', 'reason', 'signalName',
]);
const SECRET_KEY_RE = /(secret|token|password|private.?key|api.?key|webhook)/i;

class SignalValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SignalValidationError';
    this.code = code;
    this.statusCode = 400;
  }
}

function fail(code, message) {
  throw new SignalValidationError(code, message);
}

function normalizeResolution(value) {
  const raw = String(value ?? '').trim();
  if (!raw) fail('missing_resolution', 'resolution or tf is required');
  if (/^d$/i.test(raw)) return '1d';
  if (/^\d+$/.test(raw)) {
    const minutes = Number(raw);
    if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 43200) {
      fail('invalid_resolution', 'numeric TradingView resolution is out of range');
    }
    if (minutes % 1440 === 0) return `${minutes / 1440}d`;
    if (minutes % 60 === 0) return `${minutes / 60}h`;
    return `${minutes}m`;
  }
  const match = raw.toLowerCase().match(/^([1-9]\d*)([mhd])$/);
  if (!match) fail('invalid_resolution', 'resolution must be TradingView minutes or an m/h/d timeframe');
  return `${Number(match[1])}${match[2]}`;
}

function normalizeCoinPair(value) {
  let raw = String(value ?? '').trim().toUpperCase();
  if (!raw) fail('missing_symbol', 'coinPair or symbol is required');
  if (raw.includes(':')) raw = raw.slice(raw.lastIndexOf(':') + 1);
  raw = raw.replace(/\.P$/i, '').replace(/[-_]?PERP$/i, '').replace(/[\s/_-]/g, '');
  if (!/^[A-Z0-9]{1,24}(?:USDT|USD)$/.test(raw)) {
    fail('invalid_symbol', 'symbol must end in USD or USDT and contain only letters and digits');
  }
  return raw;
}

function finiteNumber(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) fail('invalid_number', `${field} must be a finite number`);
  return number;
}

function normalizeCreatedAt(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && String(value).trim() !== ''
    ? new Date(numeric > 1e12 ? numeric : numeric * 1000)
    : new Date(String(value));
  if (!Number.isFinite(date.getTime())) fail('invalid_time', 'createdAt/time is not a valid timestamp');
  return date.toISOString();
}

function normalizeId(value) {
  if (value === undefined || value === null || value === '') return '';
  const id = String(value).trim();
  if (!/^[A-Za-z0-9_.:@/-]{1,180}$/.test(id)) {
    fail('invalid_id', 'id must be 1-180 URL-safe characters');
  }
  return id;
}

function copySafeExtra(extra) {
  if (extra === undefined || extra === null) return {};
  if (typeof extra !== 'object' || Array.isArray(extra)) fail('invalid_extra', 'extra must be an object');
  const clean = {};
  for (const [key, value] of Object.entries(extra)) {
    if (!SAFE_EXTRA_KEYS.has(key) || SECRET_KEY_RE.test(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      const text = typeof value === 'string' ? value.slice(0, 240) : value;
      clean[key] = text;
    }
  }
  return clean;
}

function actionDirection(action) {
  const match = String(action || '').trim().toUpperCase().match(/^FIB_(61_8|78_6|88_2|94_1)_(LONG|SHORT)$/);
  if (!match) return null;
  return { level: match[1].replace('_', '.'), side: match[2].toLowerCase() };
}

function directDirection(signalType) {
  const type = String(signalType || '').trim().toLowerCase();
  if (LONG_TYPES.has(type)) return 'long';
  if (SHORT_TYPES.has(type)) return 'short';
  return null;
}

function generatedId(parts) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 20);
  return `tv-${parts.coinPair}-${parts.resolution}-${digest}`;
}

function normalizeIndicator(value, fallback) {
  const indicator = String(value || fallback).trim();
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(indicator)) {
    fail('invalid_indicator', 'indicatorType contains unsupported characters');
  }
  return indicator;
}

function normalizeSignalPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('invalid_payload', 'webhook body must be a JSON object');
  }

  const coinPair = normalizeCoinPair(payload.coinPair ?? payload.symbol);
  const resolution = normalizeResolution(payload.resolution ?? payload.tf);
  const fib = actionDirection(payload.action);
  const direct = directDirection(payload.signalType);
  const side = fib?.side || direct;
  if (!side) {
    fail('unsupported_signal', 'signalType or Fibonacci action is not supported');
  }

  const extra = copySafeExtra(payload.extra);
  if (payload.signalType) extra.originalSignalType = String(payload.signalType).trim().toLowerCase().slice(0, 64);
  if (fib) {
    extra.trigger = `fib_${fib.level.replace('.', '_')}_${fib.side}`;
    extra.fibLevel = fib.level;
  }

  const price = finiteNumber(payload.close ?? payload.price, 'close/price');
  const suggestedSl = finiteNumber(payload.sl, 'sl');
  const suggestedTp = finiteNumber(payload.tp, 'tp');
  if (price !== undefined) extra.price = price;
  if (suggestedSl !== undefined) extra.suggestedSl = suggestedSl;
  if (suggestedTp !== undefined) extra.suggestedTp = suggestedTp;

  const createdAt = normalizeCreatedAt(payload.createdAt ?? payload.time);
  const indicatorType = normalizeIndicator(payload.indicatorType, fib ? 'fib_sniper' : 'tradingview_alert');
  const signalType = side === 'long' ? 'greendot' : 'reddot';
  const providedId = normalizeId(payload.id);
  const id = providedId || generatedId({
    coinPair, resolution, signalType, indicatorType,
    action: payload.action || '', createdAt: createdAt || '', price: price ?? '',
  });

  const result = {
    id,
    coinPair,
    signalType,
    resolution,
    indicatorType,
    source: 'tradingview_webhook',
    extra: { ...extra, source: 'tradingview_webhook' },
  };
  if (createdAt) result.createdAt = createdAt;
  const emaAtEntry = finiteNumber(payload.emaAtEntry, 'emaAtEntry');
  if (emaAtEntry !== undefined) result.emaAtEntry = emaAtEntry;
  return result;
}

module.exports = {
  SignalValidationError,
  normalizeCoinPair,
  normalizeResolution,
  normalizeSignalPayload,
};
