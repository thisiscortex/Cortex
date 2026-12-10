const { maskAddress, postInfo } = require('./client');
const {
  wsClearinghouseState,
  wsAllDexsClearinghouseState,
  wsSpotState,
  wsOpenOrders,
  wsUserFills,
} = require('./ws-info');
const { loadMetadata } = require('./asset-resolver');
const { getOutcomeAssetDisplayName } = require('./outcome-display');

function finiteNumber(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function extractPerpPositions(chState) {
  const out = [];
  for (const x of chState?.assetPositions || []) {
    const p = x.position || x;
    const szi = finiteNumber(p.szi, 0);
    if (!Number.isFinite(szi) || szi === 0) continue;
    out.push({
      coin: String(p.coin || ''),
      side: szi > 0 ? 'long' : 'short',
      size: Math.abs(szi),
      entryPx: finiteNumber(p.entryPx, 0),
      positionValue: finiteNumber(p.positionValue, 0),
      unrealizedPnl: finiteNumber(p.unrealizedPnl, 0),
      returnOnEquityPct: finiteNumber(p.returnOnEquity, 0) * 100,
      liquidationPx: p.liquidationPx || null,
      leverage: p.leverage || null,
    });
  }
  return out;
}

function normalizeSpotState(spotState) {
  return spotState?.spotState || spotState;
}

function normalizeSpotBalances(spotState) {
  return (normalizeSpotState(spotState)?.balances || [])
    .map((b) => {
      const total = finiteNumber(b.total, 0);
      const hold = finiteNumber(b.hold, 0);
      return {
        coin: b.coin,
        total,
        hold,
        available: total - hold,
      };
    })
    .filter((b) => Number.isFinite(b.total) && b.total !== 0);
}

function accountValueFrom(state) {
  return finiteNumber(state?.marginSummary?.accountValue)
    ?? finiteNumber(state?.crossMarginSummary?.accountValue)
    ?? 0;
}

function withdrawableFrom(state) {
  return finiteNumber(state?.withdrawable, 0);
}

function normalizeUserAbstraction(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return value.mode
    || value.userAbstraction
    || value.accountAbstraction
    || value.accountMode
    || value.type
    || null;
}

function isUnifiedLikeMode(mode) {
  const s = String(mode || '').toLowerCase();
  return s.includes('unified') || s.includes('portfolio');
}

function flattenAllDexStates(value) {
  const states = value?.clearinghouseStates || value;
  if (Array.isArray(states)) {
    return states
      .filter((entry) => Array.isArray(entry) && entry[1] && typeof entry[1] === 'object')
      .map(([dex, state]) => ({ dex: String(dex || ''), state }));
  }
  if (!states || typeof states !== 'object') return [];
  return Object.entries(states)
    .filter(([, state]) => state && typeof state === 'object')
    .map(([dex, state]) => ({ dex, state }));
}

function extractAllDexPositions(allDexState) {
  const out = [];
  for (const { dex, state } of flattenAllDexStates(allDexState)) {
    for (const position of extractPerpPositions(state)) {
      out.push({
        ...position,
        dex,
      });
    }
  }
  return out;
}

async function safePostInfo(body, options = {}) {
  try {
    return { data: await postInfo(body, options), error: null };
  } catch (e) {
    return { data: null, error: e.message };
  }
}

function firstUsdcBalance(balances) {
  return balances.find((b) => String(b.coin || '').toUpperCase() === 'USDC') || null;
}

function formatNumber(value, decimals = 8) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'n/a';
  return n.toFixed(decimals).replace(/\.?0+$/, '');
}

function selectPositions({ allDexsWs, perpWs, perpHttp }) {
  const allDexPositions = extractAllDexPositions(allDexsWs);
  if (allDexPositions.length) return { positions: allDexPositions, source: 'ws:allDexsClearinghouseState' };

  const httpPositions = extractPerpPositions(perpHttp);
  if (httpPositions.length) return { positions: httpPositions, source: 'http:clearinghouseState' };

  const wsPositions = extractPerpPositions(perpWs);
  if (wsPositions.length) return { positions: wsPositions, source: 'ws:clearinghouseState' };

  return { positions: [], source: allDexsWs ? 'ws:allDexsClearinghouseState' : (perpHttp ? 'http:clearinghouseState' : 'ws:clearinghouseState') };
}

function selectAllDexPerpState(allDexsWs) {
  const states = flattenAllDexStates(allDexsWs);
  return states.find(({ state }) => extractPerpPositions(state).length > 0)
    || states.find(({ state }) => accountValueFrom(state) > 0 || withdrawableFrom(state) > 0)
    || null;
}

function selectPerpState({ allDexsWs, perpWs, perpHttp, unifiedLike }) {
  const allDex = selectAllDexPerpState(allDexsWs);
  if (allDex) return { state: allDex.state, source: 'ws:allDexsClearinghouseState' };
  if (unifiedLike && perpHttp) return { state: perpHttp, source: 'http:clearinghouseState' };
  if (perpWs && extractPerpPositions(perpWs).length) return { state: perpWs, source: 'ws:clearinghouseState' };
  if (perpHttp) return { state: perpHttp, source: 'http:clearinghouseState' };
  if (perpWs) return { state: perpWs, source: 'ws:clearinghouseState' };
  return { state: null, source: null };
}

async function accountSummary(sdk, walletAddress, options = {}) {
  const dexOptions = options.dex ? { dex: options.dex } : {};
  const [
    perpWs,
    allDexsWs,
    spotWs,
    openOrdersWs,
    fillsWs,
    metadata,
    accountModeHttp,
    perpHttp,
    spotHttp,
  ] = await Promise.all([
    wsClearinghouseState(walletAddress, options).catch((e) => ({ error: e.message })),
    wsAllDexsClearinghouseState(walletAddress, options).catch((e) => ({ error: e.message })),
    wsSpotState(walletAddress, options).catch((e) => ({ error: e.message })),
    wsOpenOrders(walletAddress, options).catch((e) => ({ error: e.message, orders: [] })),
    wsUserFills(walletAddress, options).catch((e) => ({ error: e.message, fills: [] })),
    loadMetadata(options).catch(() => null),
    safePostInfo({ type: 'userAbstraction', user: walletAddress }, options),
    safePostInfo({ type: 'clearinghouseState', user: walletAddress, ...dexOptions }, options),
    safePostInfo({ type: 'spotClearinghouseState', user: walletAddress }, options),
  ]);
  const accountMode = normalizeUserAbstraction(accountModeHttp.data);
  const unifiedLike = isUnifiedLikeMode(accountMode);
  const { state: selectedPerpState, source: perpStateSource } = selectPerpState({
    allDexsWs: allDexsWs?.error ? null : allDexsWs,
    perpWs: perpWs?.error ? null : perpWs,
    perpHttp: perpHttp.data,
    unifiedLike,
  });
  const spotWsState = (spotWs && !spotWs.error) ? normalizeSpotState(spotWs) : null;
  const spotHttpState = normalizeSpotState(spotHttp.data);
  const spotWsBalances = normalizeSpotBalances(spotWsState);
  const spotHttpBalances = normalizeSpotBalances(spotHttpState);
  const useSpotHttp = !!spotHttpState && (!spotWsState || (unifiedLike && !firstUsdcBalance(spotWsBalances) && spotHttpBalances.length > 0));
  const spotState = useSpotHttp ? spotHttpState : spotWsState;
  const spotStateSource = useSpotHttp ? 'http:spotClearinghouseState' : (spotWsState ? 'ws:spotState' : null);
  const openOrders = Array.isArray(openOrdersWs?.orders) ? openOrdersWs.orders : (Array.isArray(openOrdersWs) ? openOrdersWs : []);
  const fills = Array.isArray(fillsWs?.fills) ? fillsWs.fills : (Array.isArray(fillsWs) ? fillsWs : []);
  const outcomeById = new Map((metadata?.outcome?.outcomes || []).map((o) => [Number(o.outcome), o]));

  const balances = useSpotHttp ? spotHttpBalances : spotWsBalances;
  const usdc = firstUsdcBalance(balances);
  const perpAccountValue = accountValueFrom(selectedPerpState);
  const accountValue = unifiedLike && usdc ? usdc.total : perpAccountValue;
  const { positions, source: positionsSource } = selectPositions({
    allDexsWs: allDexsWs?.error ? null : allDexsWs,
    perpWs: perpWs?.error ? null : perpWs,
    perpHttp: perpHttp.data,
  });

  return {
    wallet: maskAddress(walletAddress),
    accountMode,
    unifiedLike,
    accountValue,
    accountValueSource: unifiedLike && usdc ? spotStateSource : perpStateSource,
    perpAccountValue,
    withdrawable: withdrawableFrom(selectedPerpState),
    usdcTotal: usdc?.total ?? null,
    usdcHold: usdc?.hold ?? null,
    usdcAvailable: usdc?.available ?? null,
    positions,
    spotBalances: balances,
    openOrders: openOrders.map((o) => decorateOpenOrder(o, outcomeById)),
    recentFills: fills.slice(-10),
    sources: {
      accountMode: accountModeHttp.data ? 'http:userAbstraction' : null,
      balances: spotStateSource,
      perpState: perpStateSource,
      positions: positionsSource,
      openOrders: 'ws:openOrders',
      fills: 'ws:userFills',
    },
    errors: {
      accountMode: accountModeHttp.error || null,
      perp: perpWs?.error || null,
      perpHttp: perpHttp.error || null,
      allDexs: allDexsWs?.error || null,
      spot: spotWs?.error || spotState?.error || null,
      spotHttp: spotHttp.error || null,
      openOrders: openOrdersWs?.error || null,
      fills: fillsWs?.error || null,
    },
  };
}

function decorateOpenOrder(order, outcomeById) {
  const coin = String(order?.coin || '');
  const match = coin.match(/^[#+](\d+)$/);
  if (!match) return { ...order, displayCoin: coin };

  const encoding = Number(match[1]);
  const outcomeId = Math.floor(encoding / 10);
  const side = encoding % 10;
  if (!Number.isFinite(encoding) || side < 0 || side > 1) return { ...order, displayCoin: coin };

  const outcome = outcomeById.get(outcomeId);
  const sideName = outcome?.sideSpecs?.[side]?.name || `Side ${side}`;
  return {
    ...order,
    displayCoin: outcome ? getOutcomeAssetDisplayName(outcome, sideName) : coin,
    outcome: outcomeId,
    outcomeSide: side,
  };
}

function formatAccountSummary(summary) {
  const lines = [
    `Wallet ${summary.wallet}`,
  ];
  if (summary.accountMode) lines.push(`Account mode: ${summary.accountMode}`);
  if (summary.unifiedLike) {
    lines.push(`Trading account balance: ${Number(summary.accountValue || 0).toFixed(2)} USDC`);
    lines.push(`Perp margin value: ${Number(summary.perpAccountValue || 0).toFixed(2)} USDC`);
    if (summary.usdcHold != null) lines.push(`USDC hold: ${Number(summary.usdcHold || 0).toFixed(2)} USDC`);
    if (summary.usdcAvailable != null) lines.push(`USDC available: ${Number(summary.usdcAvailable || 0).toFixed(2)} USDC`);
  } else {
    lines.push(`Perp account value: ${Number(summary.accountValue || 0).toFixed(2)} USDC`);
  }
  lines.push(`Withdrawable: ${Number(summary.withdrawable || 0).toFixed(2)} USDC`);
  lines.push(`Open positions: ${summary.positions.length}`);
  lines.push(`Open orders: ${summary.openOrders.length}`);
  if (summary.sources?.positions || summary.sources?.balances) {
    const sourceParts = [];
    if (summary.sources.positions) sourceParts.push(`positions=${summary.sources.positions}`);
    if (summary.sources.balances) sourceParts.push(`balances=${summary.sources.balances}`);
    lines.push(`State source: ${sourceParts.join(' | ')}`);
  }
  if (summary.positions.length) {
    lines.push('Positions:');
    for (const p of summary.positions.slice(0, 10)) {
      const dex = p.dex ? ` dex=${p.dex}` : '';
      lines.push(`- ${p.coin} ${p.side}${dex} size=${p.size} value=${p.positionValue.toFixed(2)} pnl=${p.unrealizedPnl.toFixed(2)} roe=${p.returnOnEquityPct.toFixed(2)}%`);
    }
  }
  if (summary.openOrders.length) {
    lines.push('Open orders:');
    for (const o of summary.openOrders.slice(0, 10)) {
      const display = o.displayCoin || o.coin || 'unknown';
      const side = o.side ? ` ${o.side}` : '';
      const size = o.sz || o.origSz || 'n/a';
      const px = o.limitPx || o.px || 'n/a';
      const oid = o.oid || o.cloid || 'n/a';
      lines.push(`- ${display}${side} size=${size} px=${px} oid=${oid}`);
    }
  }
  if (summary.spotBalances.length) {
    lines.push('Spot balances:');
    for (const b of summary.spotBalances.slice(0, 12)) {
      lines.push(`- ${b.coin}: total=${formatNumber(b.total)} hold=${formatNumber(b.hold)} available=${formatNumber(b.available)}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  extractPerpPositions,
  extractAllDexPositions,
  normalizeSpotBalances,
  accountSummary,
  formatAccountSummary,
};
