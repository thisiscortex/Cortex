export type AiTraderMonitorSnapshot = {
  version: 1;
  configured: boolean;
  readOnly: true;
  venue: 'hyperliquid';
  network: 'mainnet' | 'testnet';
  address: string | null;
  accountMode: 'standard' | 'unified' | 'portfolio_margin' | 'unknown';
  balanceSource: 'clearinghouseState' | 'spotClearinghouseState' | 'unavailable';
  accountStateRevision: string | null;
  balance: { total: number | null; free: number | null; used: number | null } | null;
  collateral: { token: string; total: number | null; hold: number | null; available: number | null; source: string } | null;
  positions: Array<{
    symbol: string;
    side: 'long' | 'short';
    contracts: number;
    entryPrice: number | null;
    markPrice: number | null;
    notional: number | null;
    leverage: number | null;
    collateral: number | null;
    unrealizedPnl: number;
    percentage: number | null;
    liquidationPrice: number | null;
    marginMode: string | null;
    isolated: boolean;
  }>;
  openOrders: Array<{
    id: string;
    symbol: string;
    side: 'buy' | 'sell';
    type: string;
    price: number | null;
    amount: number;
    filled: number;
    reduceOnly: boolean;
    timestamp: string | null;
  }>;
  recentClosedFills: Array<{
    id: string;
    symbol: string;
    side: 'buy' | 'sell';
    price: number | null;
    amount: number;
    fee: number;
    realizedPnl: number;
    netPnl: number;
    timestamp: string;
  }>;
  coinStats: Array<{
    symbol: string;
    trades: number;
    wins: number;
    losses: number;
    netPnl: number;
  }>;
  equityHistory: Array<{ timestamp: string; value: number }>;
  lastFillsUpdatedAt: string | null;
  lastRefreshedAt: string | null;
  monitorStatus: 'live' | 'stale' | 'starting' | 'not_connected';
  socket: { phase: 'connected' | 'connecting' | 'reconnecting' | 'stopped' | 'disposed' | 'unavailable'; connectedAt: string | null; lastMessageAt: string | null };
  lastError: string | null;
};

const ACCOUNT_MODES = new Set<AiTraderMonitorSnapshot['accountMode']>(['standard', 'unified', 'portfolio_margin', 'unknown']);
const BALANCE_SOURCES = new Set<AiTraderMonitorSnapshot['balanceSource']>(['clearinghouseState', 'spotClearinghouseState', 'unavailable']);
const SOCKET_PHASES = new Set<AiTraderMonitorSnapshot['socket']['phase']>(['connected', 'connecting', 'reconnecting', 'stopped', 'disposed', 'unavailable']);
const MONITOR_STATUSES = new Set<AiTraderMonitorSnapshot['monitorStatus']>(['live', 'stale', 'starting', 'not_connected']);

export function emptyAiTraderMonitorSnapshot(): AiTraderMonitorSnapshot {
  return {
    version: 1,
    configured: false,
    readOnly: true,
    venue: 'hyperliquid',
    network: 'mainnet',
    address: null,
    accountMode: 'unknown',
    balanceSource: 'unavailable',
    accountStateRevision: null,
    balance: null,
    collateral: null,
    positions: [],
    openOrders: [],
    recentClosedFills: [],
    coinStats: [],
    equityHistory: [],
    lastFillsUpdatedAt: null,
    lastRefreshedAt: null,
    monitorStatus: 'not_connected',
    socket: { phase: 'stopped', connectedAt: null, lastMessageAt: null },
    lastError: null,
  };
}

// This whitelist is deliberately repeated at the Next boundary. The Electron
// writer already creates a sanitized snapshot, but the web route must never
// pass through arbitrary storage fields if a local file is stale or corrupted.
export function normalizeAiTraderMonitorSnapshot(value: unknown): AiTraderMonitorSnapshot {
  const raw = record(value);
  if (!raw) return emptyAiTraderMonitorSnapshot();
  const fallback = emptyAiTraderMonitorSnapshot();
  const rawBalance = record(raw.balance);
  const rawCollateral = record(raw.collateral);
  const rawSocket = record(raw.socket);
  const accountMode = string(raw.accountMode, 32);
  const balanceSource = string(raw.balanceSource, 32);
  const socketPhase = string(rawSocket?.phase, 32);
  const monitorStatus = string(raw.monitorStatus, 32);
  return {
    ...fallback,
    configured: raw.configured === true,
    network: raw.network === 'testnet' ? 'testnet' : 'mainnet',
    address: maskedAddress(raw.address),
    accountMode: ACCOUNT_MODES.has(accountMode as AiTraderMonitorSnapshot['accountMode'])
      ? accountMode as AiTraderMonitorSnapshot['accountMode']
      : 'unknown',
    balanceSource: BALANCE_SOURCES.has(balanceSource as AiTraderMonitorSnapshot['balanceSource'])
      ? balanceSource as AiTraderMonitorSnapshot['balanceSource']
      : 'unavailable',
    accountStateRevision: stringOrNull(raw.accountStateRevision, 128),
    balance: rawBalance ? {
      total: numberOrNull(rawBalance.total),
      free: numberOrNull(rawBalance.free),
      used: numberOrNull(rawBalance.used),
    } : null,
    collateral: rawCollateral ? {
      token: string(rawCollateral.token, 24) || 'USDC',
      total: numberOrNull(rawCollateral.total),
      hold: numberOrNull(rawCollateral.hold),
      available: numberOrNull(rawCollateral.available),
      source: string(rawCollateral.source, 40) || 'unavailable',
    } : null,
    positions: Array.isArray(raw.positions) ? raw.positions.slice(0, 200).flatMap((item) => {
      const position = normalizePosition(item);
      return position ? [position] : [];
    }) : [],
    openOrders: Array.isArray(raw.openOrders) ? raw.openOrders.slice(0, 200).flatMap((item) => {
      const order = normalizeOrder(item);
      return order ? [order] : [];
    }) : [],
    recentClosedFills: Array.isArray(raw.recentClosedFills) ? raw.recentClosedFills.slice(0, 50).flatMap((item) => {
      const fill = normalizeFill(item);
      return fill ? [fill] : [];
    }) : [],
    coinStats: Array.isArray(raw.coinStats) ? raw.coinStats.slice(0, 100).flatMap((item) => {
      const stat = normalizeCoinStat(item);
      return stat ? [stat] : [];
    }) : [],
    equityHistory: Array.isArray(raw.equityHistory) ? raw.equityHistory.slice(-1_440).flatMap((item) => {
      const sample = normalizeEquitySample(item);
      return sample ? [sample] : [];
    }) : [],
    lastFillsUpdatedAt: timestamp(raw.lastFillsUpdatedAt),
    lastRefreshedAt: timestamp(raw.lastRefreshedAt),
    monitorStatus: MONITOR_STATUSES.has(monitorStatus as AiTraderMonitorSnapshot['monitorStatus'])
      ? monitorStatus as AiTraderMonitorSnapshot['monitorStatus']
      : raw.configured === true ? 'starting' : 'not_connected',
    socket: {
      phase: SOCKET_PHASES.has(socketPhase as AiTraderMonitorSnapshot['socket']['phase'])
        ? socketPhase as AiTraderMonitorSnapshot['socket']['phase']
        : 'stopped',
      connectedAt: timestamp(rawSocket?.connectedAt),
      lastMessageAt: timestamp(rawSocket?.lastMessageAt),
    },
    lastError: stringOrNull(raw.lastError, 500),
  };
}

function normalizePosition(value: unknown): AiTraderMonitorSnapshot['positions'][number] | null {
  const raw = record(value);
  const symbol = string(raw?.symbol, 80);
  if (!symbol) return null;
  return {
    symbol,
    side: raw?.side === 'short' ? 'short' : 'long',
    contracts: numberOrZero(raw?.contracts),
    entryPrice: numberOrNull(raw?.entryPrice),
    markPrice: numberOrNull(raw?.markPrice),
    notional: numberOrNull(raw?.notional),
    leverage: numberOrNull(raw?.leverage),
    collateral: numberOrNull(raw?.collateral),
    unrealizedPnl: numberOrZero(raw?.unrealizedPnl),
    percentage: numberOrNull(raw?.percentage),
    liquidationPrice: numberOrNull(raw?.liquidationPrice),
    marginMode: stringOrNull(raw?.marginMode, 32),
    isolated: raw?.isolated === true,
  };
}

function normalizeOrder(value: unknown): AiTraderMonitorSnapshot['openOrders'][number] | null {
  const raw = record(value);
  const id = string(raw?.id, 120);
  const symbol = string(raw?.symbol, 80);
  if (!id || !symbol) return null;
  return {
    id,
    symbol,
    side: raw?.side === 'sell' ? 'sell' : 'buy',
    type: string(raw?.type, 40) || 'unknown',
    price: numberOrNull(raw?.price),
    amount: numberOrZero(raw?.amount),
    filled: numberOrZero(raw?.filled),
    reduceOnly: raw?.reduceOnly === true,
    timestamp: timestamp(raw?.timestamp),
  };
}

function normalizeFill(value: unknown): AiTraderMonitorSnapshot['recentClosedFills'][number] | null {
  const raw = record(value);
  const id = string(raw?.id, 160);
  const symbol = string(raw?.symbol, 80);
  const filledAt = timestamp(raw?.timestamp);
  if (!id || !symbol || !filledAt) return null;
  return {
    id,
    symbol,
    side: raw?.side === 'sell' ? 'sell' : 'buy',
    price: numberOrNull(raw?.price),
    amount: numberOrZero(raw?.amount),
    fee: numberOrZero(raw?.fee),
    realizedPnl: numberOrZero(raw?.realizedPnl),
    netPnl: numberOrZero(raw?.netPnl),
    timestamp: filledAt,
  };
}

function normalizeCoinStat(value: unknown): AiTraderMonitorSnapshot['coinStats'][number] | null {
  const raw = record(value);
  const symbol = string(raw?.symbol, 80);
  if (!symbol) return null;
  return {
    symbol,
    trades: Math.max(0, Math.floor(numberOrZero(raw?.trades))),
    wins: Math.max(0, Math.floor(numberOrZero(raw?.wins))),
    losses: Math.max(0, Math.floor(numberOrZero(raw?.losses))),
    netPnl: numberOrZero(raw?.netPnl),
  };
}

function normalizeEquitySample(value: unknown): AiTraderMonitorSnapshot['equityHistory'][number] | null {
  const raw = record(value);
  const sampledAt = timestamp(raw?.timestamp);
  const amount = numberOrNull(raw?.value);
  return sampledAt && amount !== null ? { timestamp: sampledAt, value: amount } : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function numberOrNull(value: unknown): number | null {
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function numberOrZero(value: unknown): number {
  return numberOrNull(value) ?? 0;
}

function string(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').slice(0, limit) : '';
}

function stringOrNull(value: unknown, limit: number): string | null {
  const result = string(value, limit);
  return result || null;
}

function timestamp(value: unknown): string | null {
  const parsed = Date.parse(string(value, 64));
  return Number.isFinite(parsed) && parsed > 0 ? new Date(parsed).toISOString() : null;
}

function maskedAddress(value: unknown): string | null {
  const address = string(value, 64);
  return /^0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}$/.test(address) ? address : null;
}
