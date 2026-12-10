function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function roundTo(value, decimals) {
  const f = Math.pow(10, decimals);
  return Math.floor(Number(value) * f) / f;
}

function ceilTo(value, decimals) {
  const f = Math.pow(10, decimals);
  return Math.ceil(Number(value) * f) / f;
}

function trimNumStr(value) {
  return String(value).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

function formatPrice(price, szDecimals = 4, opts = {}) {
  let p = Number(price);
  if (!Number.isFinite(p) || p <= 0) throw new Error(`Invalid price: ${price}`);
  const maxDecimals = Number.isInteger(opts.maxDecimals)
    ? Math.max(0, opts.maxDecimals)
    : Math.max(0, 6 - Number(szDecimals || 0));
  p = Number(p.toPrecision(Number(opts.sigFigs || 5)));
  return trimNumStr(p.toFixed(maxDecimals));
}

function formatSize(size, szDecimals = 4) {
  const decimals = Math.max(0, Number(szDecimals || 0));
  const n = roundTo(Number(size), decimals);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid size: ${size}`);
  return n.toFixed(decimals);
}

function sizeFromUsd(usd, mid, szDecimals = 4) {
  const notional = Number(usd);
  const px = Number(mid);
  if (!Number.isFinite(notional) || notional <= 0) throw new Error(`Invalid USD size: ${usd}`);
  if (!Number.isFinite(px) || px <= 0) throw new Error(`Invalid mid price: ${mid}`);
  const size = roundTo(notional / px, Math.max(0, Number(szDecimals || 0)));
  const minSize = Math.pow(10, -Math.max(0, Number(szDecimals || 0)));
  if (size < minSize) throw new Error(`Size too small: ${size} < ${minSize}`);
  return formatSize(size, szDecimals);
}

function aggressiveLimit(mid, isBuy, slippageBps = 100) {
  const px = Number(mid);
  if (!Number.isFinite(px) || px <= 0) throw new Error(`Invalid mid price: ${mid}`);
  const frac = Number(slippageBps || 0) / 10000;
  return isBuy ? px * (1 + frac) : px * (1 - frac);
}

module.exports = {
  numberOrNull,
  roundTo,
  ceilTo,
  trimNumStr,
  formatPrice,
  formatSize,
  sizeFromUsd,
  aggressiveLimit,
};
