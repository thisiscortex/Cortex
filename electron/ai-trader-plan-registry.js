const { createHash, randomBytes } = require('crypto');

const PLAN_TTL_MS = 5 * 60 * 1000;
const MAX_PLANS = 100;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function createAiTraderPlanRegistry() {
  const plans = new Map();

  function prepare({ source, analysisId = null, snapshot, currentSnapshot = snapshot, decisions, legacy = false }) {
    purgeExpired();
    if (!snapshot || snapshot.venue !== 'hyperliquid') throw coded('AI_TRADER_SNAPSHOT_INVALID', 'A fresh Hyperliquid snapshot is required.');
    if (Date.parse(snapshot.expiresAt) <= Date.now()) throw coded('AI_TRADER_SNAPSHOT_STALE', 'The analysis snapshot has expired. Run analysis again.');
    if (!currentSnapshot || currentSnapshot.venue !== 'hyperliquid' || Date.parse(currentSnapshot.expiresAt) <= Date.now()) {
      throw coded('AI_TRADER_SNAPSHOT_STALE', 'A fresh Hyperliquid prepare snapshot is required.');
    }
    if (snapshot.accountAddress !== currentSnapshot.accountAddress || snapshot.network !== currentSnapshot.network) {
      throw coded('AI_TRADER_ACCOUNT_CHANGED', 'The Hyperliquid account or network changed after analysis.');
    }
    if (snapshot.account?.accountMode !== currentSnapshot.account?.accountMode || snapshot.account?.balanceSource !== currentSnapshot.account?.balanceSource) {
      throw coded('AI_TRADER_ACCOUNT_MODE_CHANGED', 'The Hyperliquid account mode or balance source changed after analysis.');
    }
    if (snapshot.account?.accountStateRevision !== currentSnapshot.account?.accountStateRevision) {
      throw coded('AI_TRADER_ACCOUNT_STATE_CHANGED', 'The Hyperliquid account state changed after analysis.');
    }
    if (snapshot.policy.riskRevision !== currentSnapshot.policy.riskRevision) {
      throw coded('AI_TRADER_RISK_CHANGED', 'Risk settings changed after analysis.');
    }
    if (snapshot.symbols.length !== currentSnapshot.symbols.length || snapshot.symbols.some((symbol, index) => symbol !== currentSnapshot.symbols[index])) {
      throw coded('AI_TRADER_SYMBOLS_CHANGED', 'The selected symbols changed after analysis.');
    }
    const normalized = normalizeDecisions(currentSnapshot, decisions, legacy);
    if (!normalized.length) throw coded('AI_TRADER_NOTHING_TO_PREPARE', 'Every decision is HOLD; there is no order to prepare.');
    const digest = sha256(canonical({ snapshotId: currentSnapshot.snapshotId, riskRevision: currentSnapshot.policy.riskRevision, decisions: normalized })).slice(0, 24);
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    const now = Date.now();
    const expiresAt = Math.min(now + PLAN_TTL_MS, Date.parse(currentSnapshot.expiresAt));
    plans.set(tokenHash, {
      tokenHash,
      digest,
      source,
      analysisId,
      snapshotId: currentSnapshot.snapshotId,
      snapshotDigest: sha256(canonical(currentSnapshot)),
      riskRevision: currentSnapshot.policy.riskRevision,
      accountMode: currentSnapshot.account.accountMode,
      balanceSource: currentSnapshot.account.balanceSource,
      accountStateRevision: currentSnapshot.account.accountStateRevision,
      accountAddress: currentSnapshot.accountAddress,
      network: currentSnapshot.network,
      executionMode: currentSnapshot.policy.executionMode,
      decisions: normalized,
      createdAt: now,
      expiresAt,
      state: 'prepared',
    });
    trim();
    return {
      planToken: token,
      planDigest: digest,
      sideEffect: 'none — review only',
      source,
      analysisId,
      snapshotId: currentSnapshot.snapshotId,
      network: currentSnapshot.network,
      accountAddress: currentSnapshot.accountAddress,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      decisions: normalized,
      executeRequirement: 'EXECUTE_REAL_TRADES',
    };
  }

  function consume({ planToken, acknowledgement, current, source }) {
    purgeExpired();
    if (acknowledgement !== 'EXECUTE_REAL_TRADES') throw coded('AI_TRADER_ACK_REQUIRED', 'Exact execution acknowledgement is required.');
    const tokenHash = sha256(String(planToken || ''));
    const plan = plans.get(tokenHash);
    if (!plan || plan.state !== 'prepared') throw coded('AI_TRADER_PLAN_UNAVAILABLE', 'Prepared plan is missing, expired, or already consumed.');
    if (plan.source !== source) throw coded('AI_TRADER_PLAN_SOURCE_CHANGED', 'Prepared plan belongs to a different Cortex control path.');
    // Consume before any network operation. An ambiguous submission can never
    // make the same token executable again.
    plan.state = 'consumed';
    plans.delete(tokenHash);
    if (plan.executionMode !== 'confirm_each_trade') throw coded('AI_TRADER_ANALYSIS_ONLY', 'Execution is disabled while AI Trader is in analysis-only mode.');
    if (!current || current.accountAddress !== plan.accountAddress || current.network !== plan.network) {
      throw coded('AI_TRADER_ACCOUNT_CHANGED', 'The Hyperliquid account or network changed after preparation.');
    }
    if (current.accountMode !== plan.accountMode || current.balanceSource !== plan.balanceSource) {
      throw coded('AI_TRADER_ACCOUNT_MODE_CHANGED', 'The Hyperliquid account mode or balance source changed after preparation.');
    }
    if (current.accountStateRevision !== plan.accountStateRevision) {
      throw coded('AI_TRADER_ACCOUNT_STATE_CHANGED', 'The Hyperliquid account state changed after preparation.');
    }
    if (current.riskRevision !== plan.riskRevision) throw coded('AI_TRADER_RISK_CHANGED', 'Risk settings changed after preparation.');
    return { ...plan, decisions: plan.decisions.map((decision) => ({ ...decision })) };
  }

  function invalidateAll() {
    plans.clear();
  }

  function purgeExpired() {
    const now = Date.now();
    for (const [key, plan] of plans) {
      if (plan.expiresAt <= now) plans.delete(key);
    }
  }

  function trim() {
    if (plans.size <= MAX_PLANS) return;
    const oldest = [...plans.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [key] of oldest.slice(0, plans.size - MAX_PLANS)) plans.delete(key);
  }

  return { prepare, consume, invalidateAll, purgeExpired, size: () => plans.size };
}

function normalizeDecisions(snapshot, decisions, legacy) {
  if (!Array.isArray(decisions) || decisions.length < 1 || decisions.length > 8) throw coded('AI_TRADER_DECISIONS_INVALID', 'Choose between 1 and 8 decisions.');
  const policy = snapshot.policy;
  const free = Number(snapshot.account?.balance?.free);
  if (!(free > 0)) throw coded('AI_TRADER_BALANCE_UNAVAILABLE', 'Free Hyperliquid balance is unavailable.');
  const markets = new Map(snapshot.markets.map((row) => [row.symbol, row]));
  const conflicts = new Set([
    ...(snapshot.account.openOrders || []).filter((order) => !order.reduceOnly).map((order) => order.symbol),
    ...(snapshot.account.positions || []).filter((position) => Number(position.contracts) > 0).map((position) => position.symbol),
  ]);
  let existingExposure = 0;
  for (const position of snapshot.account.positions || []) {
    const contracts = Number(position.contracts);
    if (!(contracts > 0)) continue;
    const markPrice = Number(position.markPrice);
    if (!(markPrice > 0)) throw coded('AI_TRADER_EXPOSURE_UNAVAILABLE', 'Current position exposure is unavailable.');
    existingExposure += contracts * markPrice;
  }
  for (const order of snapshot.account.openOrders || []) {
    if (order.reduceOnly) continue;
    const amount = Number(order.amount);
    if (!(amount > 0)) continue;
    const price = Number(order.price);
    if (!(price > 0)) throw coded('AI_TRADER_EXPOSURE_UNAVAILABLE', 'Current open-order exposure is unavailable.');
    existingExposure += amount * price;
  }
  const seen = new Set();
  let remainingTotal = policy.maxTotalNotionalUsd - existingExposure;
  const result = [];
  for (const decision of decisions) {
    const symbol = String(decision?.symbol || '');
    if (seen.has(symbol) || !snapshot.symbols.includes(symbol)) throw coded('AI_TRADER_SYMBOL_INVALID', `Invalid or duplicate decision symbol: ${symbol}`);
    seen.add(symbol);
    if (!legacy && decision.action === 'hold') continue;
    if (conflicts.has(symbol)) throw coded('AI_TRADER_ORDER_CONFLICT', `${symbol} already has an open non-reduce order.`);
    const market = markets.get(symbol);
    if (!market || !(market.markPrice > 0)) throw coded('AI_TRADER_PRICE_UNAVAILABLE', `A fresh mark price is required for ${symbol}.`);
    const confidence = numeric(decision.confidence, 'confidence');
    if (confidence < policy.minimumConfidence || confidence < 0 || confidence > 100) throw coded('AI_TRADER_CONFIDENCE_REJECTED', `${symbol} confidence is below the configured minimum.`);
    const side = legacy
      ? String(decision.side || '').toLowerCase()
      : decision.action === 'open_long' ? 'buy' : decision.action === 'open_short' ? 'sell' : '';
    if (side !== 'buy' && side !== 'sell') throw coded('AI_TRADER_ACTION_REJECTED', `Unsupported action for ${symbol}.`);
    if (!legacy && !policy.allowedActions.includes(decision.action)) throw coded('AI_TRADER_ACTION_REJECTED', `Policy does not allow ${decision.action}.`);
    const requestedLeverage = finite(decision.leverage ?? decision.requestedLeverage, 'leverage');
    const leverage = Math.max(1, Math.min(Math.floor(requestedLeverage), policy.maxLeverage));
    const pctCap = free * policy.maxPositionPctOfFreeBalance / 100;
    const requestedNotional = legacy
      ? finite(decision.amount, 'amount') * leverage
      : free * finite(decision.requestedNotionalPct, 'requestedNotionalPct') / 100;
    const notional = Math.min(requestedNotional, policy.maxNotionalUsdPerSymbol, pctCap, remainingTotal);
    if (!(notional >= 10)) throw coded('AI_TRADER_NOTIONAL_REJECTED', `${symbol} normalized notional is below the Hyperliquid safety minimum.`);
    remainingTotal -= notional;
    const amount = notional / leverage;
    const entryPrice = legacy && decision.entryPrice != null
      ? finite(decision.entryPrice, 'entryPrice')
      : !legacy && decision.orderType === 'limit'
        ? finite(decision.limitPrice, 'limitPrice')
        : market.markPrice;
    if (!legacy && decision.orderType !== policy.orderType) throw coded('AI_TRADER_ORDER_TYPE_REJECTED', `${symbol} order type does not match the deterministic policy.`);
    const takeProfitPrice = finite(decision.takeProfitPrice, 'takeProfitPrice');
    const stopLossPrice = finite(decision.stopLossPrice, 'stopLossPrice');
    if (side === 'buy' && !(stopLossPrice < entryPrice && entryPrice < takeProfitPrice)) {
      throw coded('AI_TRADER_GEOMETRY_REJECTED', `${symbol} long levels must satisfy SL < entry < TP.`);
    }
    if (side === 'sell' && !(takeProfitPrice < entryPrice && entryPrice < stopLossPrice)) {
      throw coded('AI_TRADER_GEOMETRY_REJECTED', `${symbol} short levels must satisfy TP < entry < SL.`);
    }
    if (!legacy && decision.orderType === 'limit') {
      const slippageBps = Math.abs(entryPrice - market.markPrice) / market.markPrice * 10_000;
      if (slippageBps > policy.maxSlippageBps) throw coded('AI_TRADER_SLIPPAGE_REJECTED', `${symbol} limit price exceeds the configured distance.`);
    }
    result.push({
      symbol,
      side,
      amount: round(amount, 8),
      leverage,
      orderType: policy.orderType,
      entryPrice: round(entryPrice, 8),
      takeProfitPrice: round(takeProfitPrice, 8),
      stopLossPrice: round(stopLossPrice, 8),
      confidence,
      rationale: String(decision.rationale || '').trim().slice(0, 800),
      requestedNotionalUsd: round(requestedNotional, 2),
      normalizedNotionalUsd: round(notional, 2),
    });
  }
  return result;
}

function finite(value, field) {
  const number = numeric(value, field);
  if (!Number.isFinite(number) || number <= 0) throw coded('AI_TRADER_DECISION_INVALID', `${field} must be a positive number.`);
  return number;
}

function numeric(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw coded('AI_TRADER_DECISION_INVALID', `${field} must be a finite number.`);
  return number;
}

function round(value, decimals) {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function coded(code, message) {
  return Object.assign(new Error(message), { code, status: 422 });
}

module.exports = { createAiTraderPlanRegistry, __testUtils: { canonical, normalizeDecisions, sha256 } };
