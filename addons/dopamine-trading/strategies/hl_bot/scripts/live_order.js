#!/usr/bin/env node
/* Live Hyperliquid bridge for hl_bot. Never prints secrets. */
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const skill = process.env.DOPAMINE_TRADING_SKILL_ROOT || path.resolve(root, '..', '..');
const { loadSkillEnv, loadServiceConfig, readCredentials, assertCredentials, createHyperliquidSdk, closeHyperliquidSdk, parseOrderError, extractOidFromOrderResponse } = require(path.join(skill, 'lib/hl-core/client'));
const { resolveAsset } = require(path.join(skill, 'lib/hl-core/asset-resolver'));
const { getMid } = require(path.join(skill, 'lib/hl-core/market-data'));
const { aggressiveLimit, formatPrice, formatSize, sizeFromUsd } = require(path.join(skill, 'lib/hl-core/math'));

function arg(name, fallback=null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i+1] : fallback;
}
function has(name) { return process.argv.includes(`--${name}`); }
function out(x) { console.log(JSON.stringify(x, null, 2)); }
function die(msg, extra={}) { console.error(JSON.stringify({ ok:false, error: msg, ...extra }, null, 2)); process.exit(1); }

async function sdkCtx() {
  loadSkillEnv(skill);
  const cfg = loadServiceConfig(skill);
  const creds = readCredentials(cfg);
  assertCredentials(creds);
  const sdk = createHyperliquidSdk({ privateKey: creds.privateKey, walletAddress: creds.walletAddress, testnet: process.env.HL_TESTNET === '1', enableWs: false });
  return { sdk, walletAddress: creds.walletAddress };
}
async function place(sdk, order) {
  const res = await sdk.exchange.placeOrder(order);
  const err = parseOrderError(res);
  if (err) throw new Error(err);
  return { raw: res, oid: extractOidFromOrderResponse(res) };
}
async function assetFor(sym, sdk) {
  const r = await resolveAsset(sym, { type: 'perp' });
  if (!r.ok) throw new Error(r.reason || `cannot resolve ${sym}`);
  return r.asset;
}
async function main() {
  const action = arg('action');
  const { sdk, walletAddress } = await sdkCtx();
  try {
    if (action === 'account') {
      out({ ok:true, wallet: `${walletAddress.slice(0,6)}...${walletAddress.slice(-4)}` });
      return;
    }
    const sym = String(arg('symbol') || '').toUpperCase().replace(/USDT|USD/g, '');
    if (!sym) die('--symbol required');
    const asset = await assetFor(sym, sdk);
    const actionIsOpen = action === 'open';
    const entryFallback = Number(arg('entry'));
    let mid = null;
    try {
      mid = await getMid(sdk, asset, { timeoutMs: Number(process.env.HL_WS_TIMEOUT_MS || 15000) });
    } catch (e) {
      if (actionIsOpen && Number.isFinite(entryFallback) && entryFallback > 0) {
        mid = entryFallback;
      } else {
        throw e;
      }
    }
    const szDecimals = Number(asset.szDecimals ?? 4);
    const side = String(arg('side') || '').toLowerCase();
    const isLong = side === 'long';
    const isShort = side === 'short';
    if (!isLong && !isShort) die('--side long|short required');
    const closeSideIsBuy = isShort;

    if (action === 'open') {
      const usd = Number(arg('usd') || arg('size-usdc') || 0);
      const sz = formatSize(arg('sz') || sizeFromUsd(usd, mid, szDecimals), szDecimals);
      const lev = Number(arg('leverage') || process.env.HL_BOT_LEVERAGE || 3);
      if (lev > 0) await sdk.exchange.updateLeverage(asset.internalName, 'isolated', lev);
      const limitPx = formatPrice(aggressiveLimit(mid, isLong, Number(arg('slippage-bps') || 100)), szDecimals);
      const entryOrder = { coin: asset.internalName, is_buy: isLong, sz, limit_px: limitPx, order_type: { limit: { tif: 'Ioc' } }, reduce_only: false };
      const entry = await place(sdk, entryOrder);
      const protective = [];
      const sl = Number(arg('sl'));
      const tp = Number(arg('tp'));
      const tp3 = Number(arg('tp3'));
      const entryRef = Number(arg('entry') || mid);
      const tp1Full = has('tp1-full');
      const tp1Pct = tp1Full ? 100 : Math.max(0, Math.min(100, Number(arg('tp1-pct') || 25)));
      if (Number.isFinite(sl) && sl > 0) {
        const slPx = formatPrice(sl, szDecimals);
        const slOrder = { coin: asset.internalName, is_buy: closeSideIsBuy, sz, limit_px: slPx, order_type: { trigger: { isMarket: true, triggerPx: slPx, tpsl: 'sl' } }, reduce_only: true };
        protective.push({ kind:'sl', ...(await place(sdk, slOrder)), triggerPx: Number(slPx) });
      }
      if (Number.isFinite(tp) && tp > 0) {
        const tp1 = entryRef + (tp - entryRef) / 2;
        const minSz = Math.pow(10, -szDecimals);
        const tp1Size = formatSize(Math.max(Number(sz) * tp1Pct / 100, minSz), szDecimals);
        const tp1Px = formatPrice(tp1, szDecimals);
        const tp1Order = { coin: asset.internalName, is_buy: closeSideIsBuy, sz: tp1Size, limit_px: tp1Px, order_type: { trigger: { isMarket: true, triggerPx: tp1Px, tpsl: 'tp' } }, reduce_only: true };
        protective.push({ kind:'tp1', ...(await place(sdk, tp1Order)), triggerPx: Number(tp1Px), sz: tp1Size, closePct: tp1Pct, fullClose: tp1Full });
        if (!tp1Full) {
          const remainingPct = Math.max(0, 100 - tp1Pct);
          const tp2Pct = Number.isFinite(tp3) && tp3 > 0 ? Math.min(50, remainingPct) : remainingPct;
          const tp3Pct = Math.max(0, remainingPct - tp2Pct);
          const tp2Sz = formatSize(Math.max(Number(sz) * tp2Pct / 100, minSz), szDecimals);
          const tpPx = formatPrice(tp, szDecimals);
          const tpOrder = { coin: asset.internalName, is_buy: closeSideIsBuy, sz: tp2Sz, limit_px: tpPx, order_type: { trigger: { isMarket: true, triggerPx: tpPx, tpsl: 'tp' } }, reduce_only: true };
          protective.push({ kind:'tp2', ...(await place(sdk, tpOrder)), triggerPx: Number(tpPx), sz: tp2Sz, closePct: tp2Pct });
          if (Number.isFinite(tp3) && tp3 > 0 && tp3Pct > 0) {
            const tp3Sz = formatSize(Math.max(Number(sz) * tp3Pct / 100, minSz), szDecimals);
            const tp3Px = formatPrice(tp3, szDecimals);
            const tp3Order = { coin: asset.internalName, is_buy: closeSideIsBuy, sz: tp3Sz, limit_px: tp3Px, order_type: { trigger: { isMarket: true, triggerPx: tp3Px, tpsl: 'tp' } }, reduce_only: true };
            protective.push({ kind:'tp3', ...(await place(sdk, tp3Order)), triggerPx: Number(tp3Px), sz: tp3Sz, closePct: tp3Pct });
          }
        }
      }
      out({ ok:true, action:'open', symbol:sym, coin:asset.internalName, side, mid, sz, leverage:lev, entryOid:entry.oid, protective });
      return;
    }

    if (action === 'close') {
      const szArg = arg('sz');
      if (!szArg) die('--sz required for live close');
      const sz = formatSize(szArg, szDecimals);
      const limitPx = formatPrice(aggressiveLimit(mid, closeSideIsBuy, Number(arg('slippage-bps') || 100)), szDecimals);
      const order = { coin: asset.internalName, is_buy: closeSideIsBuy, sz, limit_px: limitPx, order_type: { limit: { tif: 'Ioc' } }, reduce_only: true };
      const res = await place(sdk, order);
      out({ ok:true, action:'close', symbol:sym, coin:asset.internalName, side, mid, sz, oid:res.oid });
      return;
    }
    if (action === 'replace-sl') {
      const szArg = arg('sz');
      const sl = Number(arg('sl'));
      const oldOid = arg('old-oid');
      if (!szArg) die('--sz required for replace-sl');
      if (!Number.isFinite(sl) || sl <= 0) die('--sl required for replace-sl');
      if (oldOid) {
        try { await sdk.exchange.cancelOrder({ coin: asset.internalName, o: Number(oldOid) }); }
        catch (e) { /* stale/missing old SL is non-fatal */ }
      }
      const sz = formatSize(szArg, szDecimals);
      const slPx = formatPrice(sl, szDecimals);
      const slOrder = { coin: asset.internalName, is_buy: closeSideIsBuy, sz, limit_px: slPx, order_type: { trigger: { isMarket: true, triggerPx: slPx, tpsl: 'sl' } }, reduce_only: true };
      const res = await place(sdk, slOrder);
      out({ ok:true, action:'replace-sl', symbol:sym, coin:asset.internalName, side, sz, triggerPx:Number(slPx), oid:res.oid });
      return;
    }
    die(`unsupported action ${action}`);
  } finally {
    closeHyperliquidSdk(sdk);
  }
}
main().catch(e => die(e.message || String(e)));
