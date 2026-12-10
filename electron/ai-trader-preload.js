const { contextBridge, ipcRenderer } = require('electron');

const PROVIDERS = new Set(['claude', 'codex', 'antigravity', 'grok']);
const SYMBOL = /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/;

function provider(value) {
  if (!PROVIDERS.has(value)) throw new Error('Invalid AI Trader provider');
  return value;
}

function model(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('Invalid AI Trader model');
  return value.trim();
}

function symbols(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw new Error('Choose between 1 and 8 symbols');
  const out = value.map((item) => String(item || '').trim().toUpperCase());
  if (new Set(out).size !== out.length || out.some((item) => !SYMBOL.test(item))) throw new Error('Invalid AI Trader symbol list');
  return out;
}

function exactObject(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('Invalid AI Trader input');
  }
  return value;
}

contextBridge.exposeInMainWorld('cortexAiTrader', {
  legacyUi: (method, payload = {}) => ipcRenderer.invoke('ai-trader-ui:legacy', { method, payload }),
  getBootstrap: () => ipcRenderer.invoke('ai-trader-ui:bootstrap'),
  listProviders: (options = {}) => {
    exactObject(options, ['force']);
    return ipcRenderer.invoke('ai-trader-ui:list-providers', { force: options.force === true });
  },
  listModels: (value, options = {}) => {
    exactObject(options, ['force']);
    return ipcRenderer.invoke('ai-trader-ui:list-models', { provider: provider(value), force: options.force === true });
  },
  testProvider: (value, selectedModel) => ipcRenderer.invoke('ai-trader-ui:test-provider', { provider: provider(value), model: model(selectedModel) }),
  updateConfig: (patch) => ipcRenderer.invoke('ai-trader-ui:update-config', exactObject(patch, [
    'inferenceSource', 'provider', 'model', 'reasoning', 'timeoutMs', 'includeCharts', 'includeOhlcv', 'ohlcvSource', 'executionMode', 'acceptDisclosure',
  ])),
  getHyperliquidStatus: () => ipcRenderer.invoke('ai-trader-ui:hyperliquid-status'),
  connectHyperliquid: (input) => {
    const row = exactObject(input, ['accountAddress', 'privateKey', 'vaultAddress', 'network']);
    const accountAddress = String(row.accountAddress || '').trim();
    const privateKey = String(row.privateKey || '').trim();
    const vaultAddress = String(row.vaultAddress || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(accountAddress)) throw new Error('Invalid Hyperliquid master account address');
    if (privateKey && !/^(?:0x)?[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error('Invalid Hyperliquid API wallet private key');
    if (vaultAddress && !/^0x[0-9a-fA-F]{40}$/.test(vaultAddress)) throw new Error('Invalid Hyperliquid vault address');
    if (row.network !== 'mainnet' && row.network !== 'testnet') throw new Error('Invalid Hyperliquid network');
    return ipcRenderer.invoke('ai-trader-ui:hyperliquid-connect', {
      accountAddress,
      privateKey,
      vaultAddress,
      network: row.network,
    });
  },
  disconnectHyperliquid: () => ipcRenderer.invoke('ai-trader-ui:hyperliquid-disconnect'),
  setCoins: (input) => {
    const row = exactObject(input, ['symbols', 'openCharts']);
    return ipcRenderer.invoke('ai-trader-ui:set-coins', { symbols: symbols(row.symbols), openCharts: row.openCharts === true });
  },
  updateRiskPolicy: (input) => {
    const row = exactObject(input, [
      'minimumConfidence', 'maxLeverage', 'maxNotionalUsdPerSymbol', 'maxTotalNotionalUsd',
      'maxPositionPctOfFreeBalance', 'maxSlippageBps', 'orderType',
    ]);
    for (const key of ['minimumConfidence', 'maxLeverage', 'maxNotionalUsdPerSymbol', 'maxTotalNotionalUsd', 'maxPositionPctOfFreeBalance', 'maxSlippageBps']) {
      if (typeof row[key] !== 'number' || !Number.isFinite(row[key])) throw new Error(`Invalid risk field: ${key}`);
    }
    if (row.orderType !== 'market' && row.orderType !== 'limit') throw new Error('Invalid order type');
    return ipcRenderer.invoke('ai-trader-ui:update-risk', row);
  },
  analyze: (input) => {
    const row = exactObject(input, ['symbols']);
    return ipcRenderer.invoke('ai-trader-ui:analyze', { symbols: symbols(row.symbols) });
  },
  prepare: (input) => {
    const row = exactObject(input, ['analysisId']);
    if (typeof row.analysisId !== 'string' || !row.analysisId || row.analysisId.length > 100) throw new Error('Invalid analysis id');
    return ipcRenderer.invoke('ai-trader-ui:prepare', { analysisId: row.analysisId });
  },
  execute: (input) => {
    const row = exactObject(input, ['planToken', 'acknowledgement']);
    if (typeof row.planToken !== 'string' || row.planToken.length > 200 || row.acknowledgement !== 'EXECUTE_REAL_TRADES') throw new Error('Invalid prepared plan execution');
    return ipcRenderer.invoke('ai-trader-ui:execute', row);
  },
  stop: () => ipcRenderer.invoke('ai-trader-ui:stop'),
  onStatus: (callback) => {
    if (typeof callback !== 'function') throw new Error('Status callback must be a function');
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ai-trader-ui:status', listener);
    return () => ipcRenderer.removeListener('ai-trader-ui:status', listener);
  },
});

contextBridge.exposeInMainWorld('cortexAiTraderLegacy', {
  storage: (area, operation, value, hasValue) => ipcRenderer.invoke('ai-trader-ui:legacy-storage', {
    area,
    operation,
    ...(hasValue ? { value } : {}),
  }),
  message: (message) => ipcRenderer.invoke('ai-trader-ui:legacy-message', message),
  openExternal: (url) => ipcRenderer.invoke('ai-trader-ui:open-external', { url: String(url || '') }),
});
