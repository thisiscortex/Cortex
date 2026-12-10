const { postInfo } = require('./client');
const { decorateOutcomeMeta, getOutcomeAssetDisplayName } = require('./outcome-display');

function clean(value) {
  return String(value || '').trim();
}

function upper(value) {
  return clean(value).toUpperCase();
}

function normalizeAssetQuery(value) {
  return upper(value)
    .replace(/^HL:/, '')
    .replace(/USDT$/, 'USD')
    .replace(/\s+/g, '');
}

function tokenByIndex(spotMeta, index) {
  return (spotMeta?.tokens || []).find((t) => Number(t.index) === Number(index));
}

function spotCtxFor(ctxs, market) {
  return (ctxs || []).find((ctx) => String(ctx.coin) === String(market.name) || String(ctx.coin) === `@${market.index}`) || null;
}

async function loadMetadata(options = {}) {
  const [perp, spot, outcome] = await Promise.all([
    postInfo({ type: 'metaAndAssetCtxs' }, options),
    postInfo({ type: 'spotMetaAndAssetCtxs' }, options),
    postInfo({ type: 'outcomeMeta' }, options).catch((err) => ({ outcomes: [], error: err.message })),
  ]);
  return { perp, spot, outcome: decorateOutcomeMeta(outcome) };
}

function resolvePerpFromMeta(query, perpMetaAndCtxs) {
  const q = normalizeAssetQuery(query).replace(/-PERP$/, '').replace(/USD$/, '');
  const meta = Array.isArray(perpMetaAndCtxs) ? perpMetaAndCtxs[0] : perpMetaAndCtxs;
  const ctxs = Array.isArray(perpMetaAndCtxs) ? perpMetaAndCtxs[1] : [];
  const universe = Array.isArray(meta?.universe) ? meta.universe : [];
  const matches = [];

  universe.forEach((item, index) => {
    const name = String(item.name || '');
    const nameUpper = upper(name);
    const baseUpper = nameUpper.replace(/-PERP$/, '');
    if (
      nameUpper === q ||
      baseUpper === q ||
      `${baseUpper}USD` === q ||
      `${baseUpper}-PERP` === normalizeAssetQuery(query)
    ) {
      matches.push({ item, index, ctx: ctxs[index] || null });
    }
  });

  if (matches.length !== 1) {
    return { ok: false, reason: matches.length ? 'ambiguous_perp' : 'unknown_perp', choices: matches };
  }

  const m = matches[0];
  const name = String(m.item.name);
  return {
    ok: true,
    asset: {
      type: 'perp',
      symbol: `${name}-PERP`,
      display: `${name}-PERP`,
      internalName: `${name}-PERP`,
      exchangeCoin: name,
      assetId: m.index,
      midKey: `${name}-PERP`,
      szDecimals: Number.isInteger(m.item.szDecimals) ? m.item.szDecimals : 4,
      maxLeverage: Number(m.item.maxLeverage || 1),
      meta: m.item,
      ctx: m.ctx,
    },
  };
}

function resolveSpotFromMeta(query, spotMetaAndCtxs) {
  const q = normalizeAssetQuery(query).replace(/-SPOT$/, '');
  const spotMeta = Array.isArray(spotMetaAndCtxs) ? spotMetaAndCtxs[0] : spotMetaAndCtxs;
  const ctxs = Array.isArray(spotMetaAndCtxs) ? spotMetaAndCtxs[1] : [];
  const universe = Array.isArray(spotMeta?.universe) ? spotMeta.universe : [];
  const matches = [];

  universe.forEach((market, ctxIndex) => {
    const baseToken = tokenByIndex(spotMeta, market.tokens?.[0]);
    const quoteToken = tokenByIndex(spotMeta, market.tokens?.[1]);
    const base = upper(baseToken?.name);
    const quote = upper(quoteToken?.name);
    const marketName = upper(market.name);
    const candidates = new Set([
      base,
      `${base}-SPOT`,
      `${base}/${quote}`,
      `${base}${quote}`,
      marketName,
      `@${market.index}`,
    ]);
    if (candidates.has(q) || candidates.has(normalizeAssetQuery(query))) {
      matches.push({ market, baseToken, quoteToken, ctx: spotCtxFor(ctxs, market) });
    }
  });

  if (matches.length > 1) {
    const preferred = matches.filter((m) => upper(m.quoteToken?.name) === 'USDC');
    if (preferred.length === 1) matches.splice(0, matches.length, preferred[0]);
  }

  if (matches.length !== 1) {
    return { ok: false, reason: matches.length ? 'ambiguous_spot' : 'unknown_spot', choices: matches };
  }

  const m = matches[0];
  const base = String(m.baseToken?.name || '').toUpperCase();
  const quote = String(m.quoteToken?.name || 'USDC').toUpperCase();
  return {
    ok: true,
    asset: {
      type: 'spot',
      symbol: `${base}-SPOT`,
      display: `${base}/${quote}`,
      internalName: `${base}-SPOT`,
      exchangeCoin: m.market.name,
      assetId: 10000 + Number(m.market.index),
      midKey: `${base}-SPOT`,
      rawMidKey: m.market.name,
      szDecimals: Number.isInteger(m.baseToken?.szDecimals) ? m.baseToken.szDecimals : 4,
      meta: m.market,
      baseToken: m.baseToken,
      quoteToken: m.quoteToken,
      ctx: m.ctx,
    },
  };
}

function parseOutcomeSide(side) {
  const s = String(side ?? '').trim().toLowerCase();
  if (s === '0' || s === 'yes' || s === 'change' || s === 'up' || s === 'true') return 0;
  if (s === '1' || s === 'no' || s === 'nochange' || s === 'no_change' || s === 'down' || s === 'false') return 1;
  if (side === 0 || side === 1) return side;
  return null;
}

function outcomeEncoding(outcome, side) {
  return 10 * Number(outcome) + Number(side);
}

function resolveOutcomeFromMeta(query, outcomeMeta, side, options = {}) {
  const q = clean(query);
  const qUpper = upper(q);
  const outcomes = Array.isArray(outcomeMeta?.outcomes) ? outcomeMeta.outcomes : [];
  const explicitCoin = qUpper.match(/^[#+](\d+)$/);
  let selectedSide = parseOutcomeSide(side);

  if (explicitCoin) {
    const encoding = Number(explicitCoin[1]);
    const outcome = Math.floor(encoding / 10);
    selectedSide = encoding % 10;
    const spec = outcomes.find((o) => Number(o.outcome) === outcome) || { outcome, name: `Outcome ${outcome}`, sideSpecs: [{ name: 'Side 0' }, { name: 'Side 1' }] };
    return outcomeAsset(spec, selectedSide, options);
  }

  const numeric = qUpper.match(/^OUTCOME:?(\d+)$/) || qUpper.match(/^(\d+)$/);
  let matches = [];
  if (numeric) {
    const outcomeId = Number(numeric[1]);
    matches = outcomes.filter((o) => Number(o.outcome) === outcomeId);
  } else {
    matches = outcomes.filter((o) => {
      const name = upper(o.name);
      const desc = upper(o.description);
      return name.includes(qUpper) || desc.includes(qUpper);
    });
  }

  if (matches.length !== 1) {
    return { ok: false, reason: matches.length ? 'ambiguous_outcome' : 'unknown_outcome', choices: matches.slice(0, 20) };
  }

  if (selectedSide === null) {
    return { ok: false, reason: 'missing_outcome_side', choices: (matches[0].sideSpecs || []).map((s, i) => ({ side: i, name: s.name })) };
  }

  return outcomeAsset(matches[0], selectedSide, options);
}

function outcomeAsset(spec, side, options = {}) {
  if (side !== 0 && side !== 1) return { ok: false, reason: 'invalid_outcome_side' };
  const encoding = outcomeEncoding(spec.outcome, side);
  const sideName = spec.sideSpecs?.[side]?.name || `Side ${side}`;
  return {
    ok: true,
    asset: {
      type: 'outcome',
      symbol: `#${encoding}`,
      display: getOutcomeAssetDisplayName(spec, sideName),
      internalName: `#${encoding}`,
      exchangeCoin: `#${encoding}`,
      tokenName: `+${encoding}`,
      assetId: 100000000 + encoding,
      midKey: `#${encoding}`,
      rawMidKey: `#${encoding}`,
      szDecimals: Number.isInteger(options.outcomeSzDecimals) ? options.outcomeSzDecimals : Number(process.env.HL_OUTCOME_SZ_DECIMALS || 2),
      outcome: Number(spec.outcome),
      outcomeSide: side,
      outcomeSideName: sideName,
      quoteToken: spec.quoteToken || 'USDC',
      meta: spec,
    },
  };
}

async function resolveAsset(query, options = {}) {
  const metadata = options.metadata || await loadMetadata(options);
  const type = clean(options.type || '').toLowerCase();

  if (type === 'perp' || type === 'perps') return resolvePerpFromMeta(query, metadata.perp);
  if (type === 'spot') return resolveSpotFromMeta(query, metadata.spot);
  if (type === 'outcome' || type === 'hip4' || type === 'hip-4') {
    return resolveOutcomeFromMeta(query, metadata.outcome, options.outcomeSide ?? options.side, options);
  }

  const results = [
    resolvePerpFromMeta(query, metadata.perp),
    resolveSpotFromMeta(query, metadata.spot),
  ].filter((r) => r.ok);

  if (results.length === 1) return results[0];
  if (results.length > 1) return { ok: false, reason: 'ambiguous_asset_type', choices: results.map((r) => r.asset) };

  const outcomeResult = resolveOutcomeFromMeta(query, metadata.outcome, options.outcomeSide ?? options.side, options);
  if (outcomeResult.ok) return outcomeResult;
  return { ok: false, reason: 'unknown_asset', choices: [] };
}

function injectOutcomeAssetIntoSdk(sdk, asset) {
  if (!sdk?.symbolConversion || asset?.type !== 'outcome') return;
  if (sdk.symbolConversion.assetToIndexMap?.set) {
    sdk.symbolConversion.assetToIndexMap.set(asset.exchangeCoin, asset.assetId);
  }
  if (sdk.symbolConversion.exchangeToInternalNameMap?.set) {
    sdk.symbolConversion.exchangeToInternalNameMap.set(asset.exchangeCoin, asset.exchangeCoin);
  }
}

module.exports = {
  loadMetadata,
  resolveAsset,
  resolvePerpFromMeta,
  resolveSpotFromMeta,
  resolveOutcomeFromMeta,
  parseOutcomeSide,
  outcomeEncoding,
  injectOutcomeAssetIntoSdk,
};
