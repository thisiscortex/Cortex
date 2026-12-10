const { resolveAsset, injectOutcomeAssetIntoSdk } = require('./asset-resolver');
const { getMid } = require('./market-data');
const { aggressiveLimit, formatPrice, sizeFromUsd, formatSize } = require('./math');
const { parseOrderError, extractOidFromOrderResponse } = require('./client');

function normalizeOrderSide(value, assetType) {
  const s = String(value || '').trim().toLowerCase();
  if (assetType === 'perp') {
    if (['buy', 'long', 'bid'].includes(s)) return { normalized: 'long', isBuy: true };
    if (['sell', 'short', 'ask'].includes(s)) return { normalized: 'short', isBuy: false };
  }
  if (['buy', 'long', 'yes'].includes(s)) return { normalized: 'buy', isBuy: true };
  if (['sell', 'short', 'no'].includes(s)) return { normalized: 'sell', isBuy: false };
  throw new Error(`Invalid side: ${value}`);
}

async function buildOrderTicket(sdk, params = {}, options = {}) {
  const resolved = await resolveAsset(params.asset || params.query || params.symbol, {
    ...options,
    type: params.type || options.type,
    outcomeSide: params.outcomeSide ?? params.outcome_side ?? options.outcomeSide,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      reason: resolved.reason,
      choices: resolved.choices || [],
    };
  }

  const asset = resolved.asset;
  const side = normalizeOrderSide(params.side, asset.type);
  const mid = await getMid(sdk, asset, options);
  const orderType = String(params.orderType || params.order_type || 'market').toLowerCase();
  const slippageBps = Number(params.slippageBps ?? params.slippage_bps ?? 100);
  const tif = params.tif || (orderType === 'market' ? 'Ioc' : 'Gtc');
  const limitPx = orderType === 'market'
    ? aggressiveLimit(mid, side.isBuy, slippageBps)
    : Number(params.price || params.limitPx || params.limit_px);
  const px = formatPrice(limitPx, asset.szDecimals, asset.type === 'spot' || asset.type === 'outcome' ? { maxDecimals: 8 } : {});
  const sz = params.sz || params.size
    ? formatSize(params.sz || params.size, asset.szDecimals)
    : sizeFromUsd(params.usd || params.notionalUsd || params.notional_usd, mid, asset.szDecimals);

  const reduceOnly = asset.type === 'perp' && !!params.reduceOnly;
  const order = {
    coin: asset.internalName,
    is_buy: side.isBuy,
    sz,
    limit_px: px,
    order_type: { limit: { tif } },
    reduce_only: reduceOnly,
  };

  if (asset.type === 'outcome') order.coin = asset.exchangeCoin;

  return {
    ok: true,
    createdAt: new Date().toISOString(),
    asset,
    side: side.normalized,
    isBuy: side.isBuy,
    orderType,
    mid,
    slippageBps,
    order,
    dryRun: !!params.dryRun,
    leverage: params.leverage ? Number(params.leverage) : null,
  };
}

async function executeTicket(sdk, ticket, options = {}) {
  if (!ticket?.ok) throw new Error(ticket?.reason || 'Invalid ticket');
  const dryRun = options.dryRun || ticket.dryRun;
  if (ticket.asset?.type === 'outcome' && !dryRun) {
    if (!options.enableOutcomeTrading && process.env.HL_ENABLE_OUTCOME_TRADING !== '1') {
      throw new Error('Outcome trading is disabled. Set HL_ENABLE_OUTCOME_TRADING=1 after verifying live HIP-4 execution support.');
    }
    injectOutcomeAssetIntoSdk(sdk, ticket.asset);
  }

  if (ticket.asset?.type === 'perp' && ticket.leverage && !options.dryRun && !ticket.dryRun) {
    const lev = Math.max(1, Number(ticket.leverage));
    await sdk.exchange.updateLeverage(ticket.asset.internalName, 'isolated', lev);
  }

  if (dryRun) {
    return { dryRun: true, order: ticket.order, ticket };
  }

  const res = await sdk.exchange.placeOrder(ticket.order);
  const err = parseOrderError(res);
  if (err) throw new Error(err);
  return {
    ...res,
    oid: extractOidFromOrderResponse(res),
    ticket,
  };
}

function formatTicket(ticket) {
  if (!ticket?.ok) return `Unable to build order: ${ticket?.reason || 'unknown'}`;
  return [
    `${ticket.asset.display}`,
    `type=${ticket.asset.type}`,
    `side=${ticket.side}`,
    `size=${ticket.order.sz}`,
    `limit=${ticket.order.limit_px}`,
    `tif=${ticket.order.order_type.limit.tif}`,
    `mid=${ticket.mid}`,
  ].join(' | ');
}

function formatTicketCard(ticket, options = {}) {
  if (!ticket?.ok) return `Unable to build order: ${ticket?.reason || 'unknown'}`;
  const side = ticket.side || (ticket.isBuy ? 'buy' : 'sell');
  const sideIcon = ticket.isBuy ? '🟢' : '🔴';
  const title = options.title || 'Confirm order';
  const dryRun = ticket.dryRun ? '\n🧪 Dry run' : '';
  return [
    `🧾 ${title}${dryRun}`,
    '',
    `🎯 ${ticket.asset.display}`,
    `📦 Type: ${ticket.asset.type}`,
    `${sideIcon} Side: ${side}`,
    `💵 Size: ${ticket.order.sz}`,
    `🏷️ Limit: ${ticket.order.limit_px}`,
    `⏱️ TIF: ${ticket.order.order_type.limit.tif}`,
    `📊 Mid: ${ticket.mid}`,
  ].join('\n');
}

module.exports = {
  normalizeOrderSide,
  buildOrderTicket,
  executeTicket,
  formatTicket,
  formatTicketCard,
};
