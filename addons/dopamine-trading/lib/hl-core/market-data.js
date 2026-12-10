const { resolveAsset, loadMetadata } = require('./asset-resolver');
const { wsAllMids, wsL2Book } = require('./ws-info');
const { getOutcomeMarketLabel, getOutcomeAnswerLabel, getOutcomeTitleLabel } = require('./outcome-display');

function normalizeMidKeys(mids = {}) {
  const out = { ...mids };
  for (const [key, value] of Object.entries(mids || {})) {
    if (key.startsWith('@')) continue;
    if (key.startsWith('#')) continue;
    if (!key.endsWith('-PERP')) out[`${key}-PERP`] = value;
  }
  return out;
}

async function getAllMids(sdk, raw = false, options = {}) {
  const mids = await wsAllMids(options);
  return raw ? mids : normalizeMidKeys(mids);
}

async function getMid(sdk, asset, options = {}) {
  if (asset.type === 'outcome') {
    const raw = await getAllMids(sdk, true, options);
    const v = Number(raw[asset.rawMidKey || asset.midKey]);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`No valid mid for ${asset.display}`);
    return v;
  }
  const mids = await getAllMids(sdk, false, options);
  const v = Number(mids[asset.midKey] ?? mids[asset.internalName] ?? mids[asset.exchangeCoin]);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`No valid mid for ${asset.display}`);
  return v;
}

async function getL2Book(asset, options = {}) {
  return wsL2Book(asset.exchangeCoin, options);
}

async function marketSummary(sdk, query, options = {}) {
  const resolved = await resolveAsset(query, options);
  if (!resolved.ok) return resolved;
  const asset = resolved.asset;
  const mid = await getMid(sdk, asset, options).catch(() => null);
  let book = null;
  try {
    book = await getL2Book(asset, options);
  } catch {}
  const bestBid = Number(book?.levels?.[0]?.[0]?.px);
  const bestAsk = Number(book?.levels?.[1]?.[0]?.px);
  return {
    ok: true,
    asset,
    mid,
    bestBid: Number.isFinite(bestBid) ? bestBid : null,
    bestAsk: Number.isFinite(bestAsk) ? bestAsk : null,
    book,
  };
}

async function listMarkets(options = {}) {
  const metadata = options.metadata || await loadMetadata(options);
  const type = String(options.type || 'perp').toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(options.limit || 25)));
  const rawMids = options.mids || await wsAllMids(options).catch(() => ({}));

  if (type === 'spot') {
    const spot = metadata.spot;
    const meta = spot[0];
    const ctxs = spot[1] || [];
    return (meta.universe || []).slice(0, limit).map((m) => {
      const base = (meta.tokens || []).find((t) => Number(t.index) === Number(m.tokens?.[0]));
      const quote = (meta.tokens || []).find((t) => Number(t.index) === Number(m.tokens?.[1]));
      const ctx = ctxs.find((c) => String(c.coin) === String(m.name) || String(c.coin) === `@${m.index}`) || {};
      const wsMid = rawMids[m.name] ?? rawMids[`@${m.index}`] ?? rawMids[`${base?.name || ''}-SPOT`];
      return {
        type: 'spot',
        symbol: `${base?.name || '?'}-SPOT`,
        display: `${base?.name || '?'}/${quote?.name || '?'}`,
        exchangeCoin: m.name,
        mid: wsMid || ctx.midPx || ctx.markPx || null,
        dayNtlVlm: ctx.dayNtlVlm || null,
      };
    });
  }

  if (type === 'outcome' || type === 'hip4' || type === 'hip-4') {
    const outcomes = metadata.outcome?.outcomes || [];
    return outcomes.slice(0, limit).map((o) => ({
      type: 'outcome',
      outcome: o.outcome,
      name: getOutcomeMarketLabel(o),
      answer: getOutcomeAnswerLabel(o),
      display: getOutcomeTitleLabel(o),
      rawName: o.name,
      quoteToken: o.quoteToken || 'USDC',
      sides: (o.sideSpecs || []).map((s, i) => ({ side: i, name: s.name })),
    }));
  }

  const perp = metadata.perp;
  const meta = perp[0];
  const ctxs = perp[1] || [];
  return (meta.universe || []).slice(0, limit).map((m, i) => {
    const ctx = ctxs[i] || {};
    const wsMid = rawMids[m.name] ?? rawMids[`${m.name}-PERP`];
    return {
      type: 'perp',
      symbol: `${m.name}-PERP`,
      exchangeCoin: m.name,
      maxLeverage: m.maxLeverage,
      mid: wsMid || ctx.midPx || ctx.markPx || null,
      funding: ctx.funding || null,
      openInterest: ctx.openInterest || null,
      dayNtlVlm: ctx.dayNtlVlm || null,
    };
  });
}

function formatMarketSummary(summary) {
  if (!summary?.ok) return `Unable to resolve market: ${summary?.reason || 'unknown'}`;
  const a = summary.asset;
  const parts = [
    `${a.display}`,
    `type=${a.type}`,
    `mid=${summary.mid ?? 'n/a'}`,
  ];
  if (summary.bestBid != null) parts.push(`bid=${summary.bestBid}`);
  if (summary.bestAsk != null) parts.push(`ask=${summary.bestAsk}`);
  if (a.type === 'perp') parts.push(`maxLev=${a.maxLeverage || 'n/a'}`);
  if (a.type === 'outcome') parts.push(`outcome=${a.outcome}`, `side=${a.outcomeSideName}`);
  return parts.join(' | ');
}

module.exports = {
  getAllMids,
  getMid,
  getL2Book,
  marketSummary,
  listMarkets,
  formatMarketSummary,
};
