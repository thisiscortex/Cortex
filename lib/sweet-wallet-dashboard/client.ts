import { Contract, JsonRpcProvider, formatUnits, getAddress, isAddress } from 'ethers';
import { Connection, PublicKey } from '@solana/web3.js';
import {
  loadSweetWalletDashboardConfig,
  loadSweetWalletDashboardSession,
  normalizeSweetWalletApp,
  saveSweetWalletDashboardSession,
  type SweetWalletDashboardAccount,
  type SweetWalletDashboardConfig,
  type SweetWalletApp,
} from './config';
import { sweetInviteLink } from './invite-link';

export type DashboardPeriod = 'day' | 'month' | 'year' | 'all';
export type DashboardNetwork = 'all' | 'eth' | 'sol' | 'sui';
export type DashboardScope = 'active' | 'all';
export type DashboardView = 'status' | 'summary' | 'providers' | 'leverage' | 'allocations' | 'transactions' | 'referral';
export type SweetProfitWallets = {
  evmAddress: string;
  solAddress: string;
  suiAddress: string;
};
export type SweetAdKind = 'wallet' | 'explorer';
export type SweetWalletAd = {
  id: string;
  description: string;
  logoUri: string;
  redirectUrl: string;
};
export type SweetExplorerAd = SweetWalletAd & {
  name: string;
  type: string;
};

type JsonObject = Record<string, unknown>;

const RELAY_API = 'https://api.relay.link';
const PARASWAP_PRICE_API = 'https://api.paraswap.io';
const PARASWAP_DASHBOARD_TOKEN_LISTS = [
  'https://tokens.uniswap.org/',
  'https://static.optimism.io/optimism.tokenlist.json',
  'https://tokens.pancakeswap.finance/pancakeswap-extended.json',
] as const;
const PARASWAP_FEE_VAULT = '0x00700052c0608F670705380a4900e0a8080010CC';
const JUPITER_TOKEN_API = 'https://lite-api.jup.ag/tokens/v2/tag?query=verified';
const JUPITER_REFERRAL_PROGRAM = 'REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3';
const DEBRIDGE_STATS_API = 'https://stats-api.dln.trade/api/Orders/filteredList';
const HYPERLIQUID_INFO_API = 'https://api-ui.hyperliquid.xyz/info';
const PARASWAP_CHAINS = [1, 56, 137, 43114, 10, 42161, 8453] as const;
const NETWORK_NAMES: Record<number, string> = {
  1: 'ETH', 10: 'OP', 56: 'BSC', 137: 'POL', 8453: 'BASE', 42161: 'ARB', 43114: 'AVAX',
};

const DASHBOARD_QUERY = `query DashboardQuery($input: TimePeriodInput!) {
  getTotalEarning(input: $input)
  getTotalReferrals(input: $input)
  getTotalFeesBySymbol(input: $input) { symbol totalUSD }
  getTotalAdViews(input: $input) { total }
  getTotalAdClicks(input: $input) { total }
  getTotalTransactionReceiveFee(input: $input) { total }
}`;

const ALLOCATIONS_QUERY = `query GetTotalFeesByNetworkType($input: TimePeriodInput!) {
  getTotalFeesByNetworkType(input: $input) { feeNetworkType totalUSD }
}`;

const TRANSACTIONS_QUERY = `query GetLatestSwapTransactionByReferrer($input: TimePeriodInput!) {
  getLatestSwapTransactionByReferrer(input: $input) {
    amountIn amountInSymbol amountInUsd amountOut amountOutSymbol amountOutUsd createdAt
    feeNetworkType feeReceive fromNetwork id network provider receiveFeeAddress
    receiveFeePercent receiveFeeSymbol receiveFeeUsd referrerId toNetwork txHash updatedAt
    userAddress userId userReceive
  }
}`;

const IDENTITY_QUERY = `query SweetDashboardIdentity {
  me { id email referralCode }
  referralSettings {
    referralSwap { jupiterRefPublicKey suiRefPublicKey paraswapRefPublicKey whopHandler }
  }
}`;

const UPSERT_PROFIT_WALLETS_MUTATION = `mutation UpsertSweetProfitWallets($input: UpsertReferralSwapInput!) {
  upsertReferralSwap(input: $input) {
    jupiterRefPublicKey
    suiRefPublicKey
    paraswapRefPublicKey
  }
}`;

const ADS_SETTINGS_QUERY = `query SweetDashboardAdsSettings {
  referralSettings {
    referralAds { id description logoUri redirectUrl }
    referralExplorerAds { id name type description logoUri redirectUrl }
  }
}`;

const UPSERT_WALLET_ADS_MUTATION = `mutation UpsertSweetDashboardWalletAds($input: UpsertReferralAdsInput!) {
  upsertReferralAds(input: $input) { id description logoUri redirectUrl }
}`;

const UPSERT_EXPLORER_ADS_MUTATION = `mutation UpsertSweetDashboardExplorerAds($input: UpsertReferralExplorerAdsInput!) {
  upsertReferralExplorerAds(input: $input) { id name type description logoUri redirectUrl }
}`;

const REFRESH_MUTATION = `mutation RefreshToken($input: RefreshTokenDto!) {
  refreshToken(input: $input) { accessToken expiresIn refreshToken }
}`;

const PARASWAP_ABI = [
  'function batchGetBalance(address[] tokens, address partner) view returns (uint256[] feeBalances)',
];

export class SweetDashboardError extends Error {
  status: number;
  code: string;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function requireConfig(): SweetWalletDashboardConfig {
  const config = loadSweetWalletDashboardConfig();
  if (!config?.accessToken) {
    throw new SweetDashboardError('SWEET_DASHBOARD_UNCONFIGURED', 'Save a Sweet Wallet access token before loading the dashboard.', 409);
  }
  return config;
}

function finite(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function string(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function requestJson(url: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { Accept: 'application/json', ...init.headers },
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new SweetDashboardError('UPSTREAM_HTTP_ERROR', `Upstream request failed with HTTP ${response.status}.`, 502);
    return payload;
  } catch (error) {
    if (error instanceof SweetDashboardError) throw error;
    if ((error as { name?: string })?.name === 'AbortError') {
      throw new SweetDashboardError('UPSTREAM_TIMEOUT', 'An upstream dashboard service timed out.', 504);
    }
    throw new SweetDashboardError('UPSTREAM_UNAVAILABLE', 'An upstream dashboard service could not be reached.', 502);
  } finally {
    clearTimeout(timeout);
  }
}

function isAuthFailure(payload: JsonObject): boolean {
  return array(payload.errors).some((entry) => {
    const error = object(entry);
    const extensions = object(error.extensions);
    const code = string(extensions.code).toUpperCase();
    return code.includes('AUTH') || code === 'UNAUTHENTICATED' || /token|unauthor/i.test(string(error.message));
  });
}

async function rawGraphql(config: SweetWalletDashboardConfig, query: string, variables: JsonObject, token: string): Promise<JsonObject> {
  const payload = object(await requestJson(config.graphqlEndpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  }));
  return payload;
}

async function refreshAccessToken(
  config: SweetWalletDashboardConfig,
  app: SweetWalletApp = config.app,
): Promise<SweetWalletDashboardConfig | null> {
  if (!config.refreshToken) return null;
  const payload = await rawGraphql(config, REFRESH_MUTATION, {
    input: { refreshToken: config.refreshToken, app },
  }, '');
  const tokens = object(object(payload.data).refreshToken);
  const accessToken = string(tokens.accessToken, 20_000);
  const refreshToken = string(tokens.refreshToken, 20_000);
  if (!accessToken || !refreshToken) return null;
  const current = loadSweetWalletDashboardSession();
  if (!current || current.app !== config.app || current.refreshToken !== config.refreshToken) {
    return loadSweetWalletDashboardConfig();
  }
  saveSweetWalletDashboardSession({ app, accessToken, refreshToken });
  return loadSweetWalletDashboardConfig();
}

async function graphql<T extends JsonObject>(query: string, variables: JsonObject): Promise<T> {
  let config = requireConfig();
  let payload = await rawGraphql(config, query, variables, config.accessToken);
  if (isAuthFailure(payload)) {
    const refreshed = await refreshAccessToken(config);
    if (!refreshed) throw new SweetDashboardError('SWEET_AUTH_EXPIRED', 'The Sweet Wallet session expired and could not be refreshed.', 401);
    config = refreshed;
    payload = await rawGraphql(config, query, variables, config.accessToken);
  }
  if (array(payload.errors).length) {
    throw new SweetDashboardError('SWEET_GRAPHQL_ERROR', string(object(array(payload.errors)[0]).message) || 'Sweet Wallet returned a GraphQL error.', 502);
  }
  return object(payload.data) as T;
}

export function normalizePeriod(value: unknown): DashboardPeriod {
  return value === 'day' || value === 'month' || value === 'year' ? value : 'all';
}

export function normalizeNetwork(value: unknown): DashboardNetwork {
  return value === 'eth' || value === 'sol' || value === 'sui' ? value : 'all';
}

export function normalizeScope(value: unknown): DashboardScope {
  return value === 'all' ? 'all' : 'active';
}

// Validate a candidate in memory. Cancellation may happen while this request is
// in flight; auth.ts decides whether the same attempt may still persist it.
export async function verifySweetRelayIdentity(tokens: { accessToken: string; refreshToken: string }, app: SweetWalletApp): Promise<void> {
  const config = { ...loadSweetWalletDashboardConfig(), ...tokens, app };
  const payload = await rawGraphql(config, IDENTITY_QUERY, {}, tokens.accessToken);
  if (array(payload.errors).length || !string(object(object(payload.data).me).id, 128)) {
    throw new SweetDashboardError('SWEET_IDENTITY_REJECTED', 'Sweet could not verify the signed-in account.', 401);
  }
}

export async function fetchSweetIdentity(): Promise<JsonObject> {
  const data = await graphql<JsonObject>(IDENTITY_QUERY, {});
  const me = object(data.me);
  const referralSwap = object(object(data.referralSettings).referralSwap);
  return {
    user: { id: string(me.id, 128), email: string(me.email, 320), referralCode: string(me.referralCode, 128) },
    referralSwap: {
      evmAddress: string(referralSwap.paraswapRefPublicKey, 64),
      solAddress: string(referralSwap.jupiterRefPublicKey, 64),
      suiAddress: string(referralSwap.suiRefPublicKey, 128),
    },
  };
}

function normalizeOptionalEvmAddress(value: unknown): string {
  const address = string(value, 128).trim();
  if (!address) return '';
  if (!isAddress(address)) throw new SweetDashboardError('SWEET_PROFIT_EVM_INVALID', 'Enter a valid EVM profit wallet address.', 400);
  return getAddress(address);
}

function normalizeOptionalSolAddress(value: unknown): string {
  const address = string(value, 128).trim();
  if (!address) return '';
  try {
    return new PublicKey(address).toBase58();
  } catch {
    throw new SweetDashboardError('SWEET_PROFIT_SOL_INVALID', 'Enter a valid Solana profit wallet address.', 400);
  }
}

function normalizeOptionalSuiAddress(value: unknown): string {
  const address = string(value, 128).trim();
  if (!address) return '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(address)) {
    throw new SweetDashboardError('SWEET_PROFIT_SUI_INVALID', 'Enter a valid 32-byte SUI profit wallet address.', 400);
  }
  return address.toLowerCase();
}

export function normalizeSweetProfitWallets(input: Record<string, unknown>): SweetProfitWallets {
  return {
    evmAddress: normalizeOptionalEvmAddress(input.evmAddress),
    solAddress: normalizeOptionalSolAddress(input.solAddress),
    suiAddress: normalizeOptionalSuiAddress(input.suiAddress),
  };
}

function profitWalletsFromReferralSwap(value: unknown): SweetProfitWallets {
  const referralSwap = object(value);
  return {
    evmAddress: string(referralSwap.paraswapRefPublicKey, 128),
    solAddress: string(referralSwap.jupiterRefPublicKey, 128),
    suiAddress: string(referralSwap.suiRefPublicKey, 128),
  };
}

export async function fetchSweetProfitWallets(): Promise<{ app: SweetWalletApp; wallets: SweetProfitWallets }> {
  const data = await graphql<JsonObject>(IDENTITY_QUERY, {});
  const referralSwap = object(object(data.referralSettings).referralSwap);
  return {
    app: requireConfig().app,
    wallets: profitWalletsFromReferralSwap(referralSwap),
  };
}

export async function updateSweetProfitWallets(input: Record<string, unknown>): Promise<{ app: SweetWalletApp; wallets: SweetProfitWallets }> {
  const wallets = normalizeSweetProfitWallets(input);
  const current = await graphql<JsonObject>(IDENTITY_QUERY, {});
  const currentSwap = object(object(current.referralSettings).referralSwap);
  const data = await graphql<JsonObject>(UPSERT_PROFIT_WALLETS_MUTATION, {
    input: {
      paraswapRefPublicKey: wallets.evmAddress,
      jupiterRefPublicKey: wallets.solAddress,
      suiRefPublicKey: wallets.suiAddress,
      whopHandler: string(currentSwap.whopHandler, 256),
    },
  });
  return {
    app: requireConfig().app,
    wallets: profitWalletsFromReferralSwap(data.upsertReferralSwap),
  };
}

function requiredAdText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string') {
    throw new SweetDashboardError('SWEET_AD_FIELD_INVALID', `${label} is required.`, 400);
  }
  const text = value.trim();
  if (!text || text.length > maximum) {
    throw new SweetDashboardError('SWEET_AD_FIELD_INVALID', `${label} must be between 1 and ${maximum} characters.`, 400);
  }
  return text;
}

function optionalAdUrl(value: unknown, label: string): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 2_048) {
    throw new SweetDashboardError('SWEET_AD_URL_INVALID', `${label} is invalid.`, 400);
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new SweetDashboardError('SWEET_AD_URL_INVALID', `${label} must be a valid HTTPS URL.`, 400);
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new SweetDashboardError('SWEET_AD_URL_INVALID', `${label} must be a credential-free HTTPS URL.`, 400);
  }
  return url.toString();
}

export function normalizeSweetAdCollection(kind: SweetAdKind, input: unknown): Array<Omit<SweetExplorerAd, 'id'> | Omit<SweetWalletAd, 'id'>> {
  if (!Array.isArray(input) || input.length > 50) {
    throw new SweetDashboardError('SWEET_ADS_INVALID', 'Ads must be a list with at most 50 items.', 400);
  }
  const allowed = kind === 'explorer'
    ? new Set(['name', 'type', 'description', 'logoUri', 'redirectUrl'])
    : new Set(['description', 'logoUri', 'redirectUrl']);
  return input.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new SweetDashboardError('SWEET_ADS_INVALID', `Ad ${index + 1} must be an object.`, 400);
    }
    const row = value as Record<string, unknown>;
    const unsupported = Object.keys(row).find((key) => !allowed.has(key));
    if (unsupported) {
      throw new SweetDashboardError('SWEET_AD_FIELD_UNSUPPORTED', `Ad field is not supported: ${unsupported}`, 400);
    }
    const common = {
      description: requiredAdText(row.description, `Ad ${index + 1} description`, 500),
      logoUri: optionalAdUrl(row.logoUri, `Ad ${index + 1} logo URL`),
      redirectUrl: optionalAdUrl(row.redirectUrl, `Ad ${index + 1} redirect URL`),
    };
    return kind === 'explorer' ? {
      ...common,
      name: requiredAdText(row.name, `Ad ${index + 1} name`, 120),
      type: requiredAdText(row.type, `Ad ${index + 1} type`, 64),
    } : common;
  });
}

function walletAds(value: unknown): SweetWalletAd[] {
  return array(value).map((entry) => {
    const row = object(entry);
    return {
      id: string(row.id, 128),
      description: string(row.description, 500),
      logoUri: string(row.logoUri, 2_048),
      redirectUrl: string(row.redirectUrl, 2_048),
    };
  }).filter((entry) => entry.id);
}

function explorerAds(value: unknown): SweetExplorerAd[] {
  return array(value).map((entry) => {
    const row = object(entry);
    return {
      id: string(row.id, 128),
      name: string(row.name, 120),
      type: string(row.type, 64),
      description: string(row.description, 500),
      logoUri: string(row.logoUri, 2_048),
      redirectUrl: string(row.redirectUrl, 2_048),
    };
  }).filter((entry) => entry.id);
}

export async function fetchSweetAdsSettings(): Promise<{
  app: SweetWalletApp;
  walletAds: SweetWalletAd[];
  explorerAds: SweetExplorerAd[];
}> {
  const data = await graphql<JsonObject>(ADS_SETTINGS_QUERY, {});
  const settings = object(data.referralSettings);
  return {
    app: requireConfig().app,
    walletAds: walletAds(settings.referralAds),
    explorerAds: explorerAds(settings.referralExplorerAds),
  };
}

export async function updateSweetAdsSettings(kind: SweetAdKind, input: unknown): Promise<{
  app: SweetWalletApp;
  kind: SweetAdKind;
  ads: SweetWalletAd[] | SweetExplorerAd[];
}> {
  const normalized = normalizeSweetAdCollection(kind, input);
  const current = await graphql<JsonObject>(ADS_SETTINGS_QUERY, {});
  const settings = object(current.referralSettings);
  if (kind === 'explorer') {
    const deletedIds = explorerAds(settings.referralExplorerAds).map((entry) => entry.id);
    const data = await graphql<JsonObject>(UPSERT_EXPLORER_ADS_MUTATION, {
      input: { explorerAds: normalized, deletedIds },
    });
    return { app: requireConfig().app, kind, ads: explorerAds(data.upsertReferralExplorerAds) };
  }
  const deletedIds = walletAds(settings.referralAds).map((entry) => entry.id);
  const data = await graphql<JsonObject>(UPSERT_WALLET_ADS_MUTATION, {
    input: { referralAds: normalized, deletedIds },
  });
  return { app: requireConfig().app, kind, ads: walletAds(data.upsertReferralAds) };
}

export async function switchSweetDashboardApp(value: unknown): Promise<SweetWalletDashboardConfig> {
  const app = normalizeSweetWalletApp(value);
  const config = requireConfig();
  if (config.app === app) return config;
  const previous = loadSweetWalletDashboardSession();
  const switched = await refreshAccessToken(config, app);
  if (!switched) {
    throw new SweetDashboardError('SWEET_APP_SWITCH_FAILED', 'Sweet could not switch to this app with the current session.', 401);
  }
  try {
    await fetchSweetIdentity();
    return loadSweetWalletDashboardConfig();
  } catch (error) {
    if (previous) saveSweetWalletDashboardSession(previous);
    throw error;
  }
}

function periodInput(period: DashboardPeriod, extra: JsonObject = {}): JsonObject {
  return { period, ...extra };
}

export async function fetchSweetGraphqlSummary(period: DashboardPeriod): Promise<JsonObject> {
  const data = await graphql<JsonObject>(DASHBOARD_QUERY, { input: periodInput(period) });
  return {
    totalEarningUsd: finite(data.getTotalEarning),
    totalReferrals: finite(data.getTotalReferrals),
    feesBySymbol: array(data.getTotalFeesBySymbol).map((entry) => ({
      symbol: string(object(entry).symbol, 32) || 'Unknown',
      totalUsd: finite(object(entry).totalUSD),
    })),
    adViews: finite(object(data.getTotalAdViews).total),
    adClicks: finite(object(data.getTotalAdClicks).total),
    feeTransactions: finite(object(data.getTotalTransactionReceiveFee).total),
  };
}

export async function fetchSweetAllocations(period: DashboardPeriod): Promise<JsonObject> {
  const data = await graphql<JsonObject>(ALLOCATIONS_QUERY, { input: periodInput(period) });
  return {
    period,
    allocations: array(data.getTotalFeesByNetworkType).map((entry) => ({
      network: string(object(entry).feeNetworkType, 16),
      totalUsd: finite(object(entry).totalUSD),
    })),
  };
}

export async function fetchSweetTransactions(
  period: DashboardPeriod,
  network: DashboardNetwork,
  skip: number,
  take: number,
): Promise<JsonObject> {
  const boundedSkip = Math.max(0, Math.min(100_000, Math.trunc(skip)));
  const boundedTake = Math.max(1, Math.min(100, Math.trunc(take)));
  const data = await graphql<JsonObject>(TRANSACTIONS_QUERY, {
    input: periodInput(period, {
      skip: boundedSkip,
      take: boundedTake,
      ...(network === 'all' ? {} : { feeNetworkType: network }),
    }),
  });
  const rows = array(data.getLatestSwapTransactionByReferrer).map((entry) => {
    const row = object(entry);
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, 1_000) : value]));
  });
  return { period, network, skip: boundedSkip, take: boundedTake, hasMore: rows.length === boundedTake, rows };
}

function selectedAccounts(config: SweetWalletDashboardConfig): SweetWalletDashboardAccount[] {
  const primary: SweetWalletDashboardAccount = {
    id: 'active',
    name: 'Active referral account',
    ...(config.evmAddress ? { evmAddress: config.evmAddress } : {}),
    ...(config.solAddress ? { solAddress: config.solAddress } : {}),
  };
  const accounts = [primary];
  const seen = new Set<string>();
  return accounts.filter((entry) => {
    const key = `${entry.evmAddress?.toLowerCase() || ''}:${entry.solAddress || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return !!entry.evmAddress || !!entry.solAddress;
  });
}

async function relayFees(evmAddress: string): Promise<JsonObject> {
  const payload = object(await requestJson(`${RELAY_API}/app-fees/${encodeURIComponent(evmAddress)}/balances?recipient=${encodeURIComponent(evmAddress)}`));
  const items = array(payload.balances).map((entry, index) => {
    const row = object(entry);
    const currency = object(row.currency);
    const metadata = object(currency.metadata);
    return {
      key: `relay-${string(currency.chainId, 24)}-${string(currency.symbol, 32)}-${index}`,
      symbol: string(currency.symbol, 32) || 'Unknown',
      network: string(currency.chainId, 24),
      amount: string(row.amountFormatted, 128) || '0',
      amountUsd: finite(row.amountUsd),
      contractAddress: string(currency.address, 128),
      logo: string(metadata.logoURI, 2_048),
    };
  });
  return { provider: 'relay', state: items.length ? 'ready_data' : 'ready_empty', items };
}

async function paraswapFees(config: SweetWalletDashboardConfig, evmAddress: string): Promise<JsonObject> {
  const items: JsonObject[] = [];
  const failures: JsonObject[] = [];
  const tokenLists = await Promise.all(PARASWAP_DASHBOARD_TOKEN_LISTS.map((url) => requestJson(url)));
  const tokensByChain = new Map<number, JsonObject[]>();
  const seen = new Set<string>();
  for (const payload of tokenLists) {
    for (const value of array(object(payload).tokens)) {
      const token = object(value);
      const chainId = Math.trunc(finite(token.chainId));
      const address = string(token.address, 64).toLowerCase();
      if (!PARASWAP_CHAINS.includes(chainId as typeof PARASWAP_CHAINS[number]) || !/^0x[0-9a-f]{40}$/.test(address)) continue;
      const key = `${chainId}:${address}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rows = tokensByChain.get(chainId) || [];
      rows.push({ ...token, address });
      tokensByChain.set(chainId, rows);
    }
  }
  for (const chainId of PARASWAP_CHAINS) {
    const rpcUrl = config.evmRpcUrls[String(chainId)];
    if (!rpcUrl) {
      failures.push({ chainId, code: 'missing_rpc' });
      continue;
    }
    try {
      const pricesPayload = await requestJson(`${PARASWAP_PRICE_API}/fiat/prices/${chainId}`);
      const tokens = (tokensByChain.get(chainId) || []).slice(0, 1_500);
      const prices = object(object(pricesPayload).prices);
      const provider = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });
      const vault = new Contract(PARASWAP_FEE_VAULT, PARASWAP_ABI, provider);
      for (let offset = 0; offset < tokens.length; offset += 50) {
        const chunk = tokens.slice(offset, offset + 50);
        const balances = await vault.batchGetBalance(chunk.map((token) => token.address), evmAddress) as bigint[];
        chunk.forEach((token, index) => {
          const balance = balances[index] || 0n;
          if (balance === 0n) return;
          const decimals = Math.max(0, Math.min(255, Math.trunc(finite(token.decimals))));
          const amount = formatUnits(balance, decimals);
          const address = string(token.address, 64);
          const priceEntry = prices[address.toLowerCase()] ?? prices[address];
          const price = finite(object(priceEntry).price ?? priceEntry);
          items.push({
            key: `paraswap-${chainId}-${address}`,
            symbol: string(token.symbol, 32) || 'Unknown',
            network: NETWORK_NAMES[chainId] || String(chainId),
            chainId,
            amount,
            amountUsd: finite(amount) * price,
            contractAddress: address,
            logo: string(token.img || token.logoURI, 2_048),
          });
        });
      }
    } catch (error) {
      failures.push({ chainId, code: error instanceof SweetDashboardError ? error.code : 'rpc_or_contract_error' });
    }
  }
  return {
    provider: 'paraswap',
    state: failures.length ? (items.length ? 'partial' : 'error') : items.length ? 'ready_data' : 'ready_empty',
    items,
    failures,
  };
}

async function jupiterFees(config: SweetWalletDashboardConfig, solAddress: string): Promise<JsonObject> {
  const connection = new Connection(config.solanaRpcUrl, 'confirmed');
  const programId = new PublicKey(JUPITER_REFERRAL_PROGRAM);
  const referralAccounts = await connection.getParsedProgramAccounts(programId, {
    filters: [{ memcmp: { offset: 8, bytes: solAddress } }],
  });
  if (!referralAccounts.length) return { provider: 'jupiter', state: 'ready_empty', referralAccount: null, items: [] };
  const referralAccount = referralAccounts[0].pubkey;
  const tokenRows = array(await requestJson(JUPITER_TOKEN_API)).slice(0, 600).map((entry) => object(entry));
  const derived = tokenRows.map((token) => PublicKey.findProgramAddressSync([
    Buffer.from('referral_ata'), referralAccount.toBuffer(), new PublicKey(string(token.id, 64)).toBuffer(),
  ], programId)[0]);
  const items: JsonObject[] = [];
  for (let offset = 0; offset < derived.length; offset += 100) {
    const response = await connection.getMultipleParsedAccounts(derived.slice(offset, offset + 100));
    response.value.forEach((account, index) => {
      if (!account || !('parsed' in account.data)) return;
      const info = object(object(account.data.parsed).info);
      const tokenAmount = object(info.tokenAmount);
      const amount = string(tokenAmount.uiAmountString, 128) || String(finite(tokenAmount.uiAmount));
      if (finite(amount) <= 0) return;
      const token = tokenRows[offset + index];
      items.push({
        key: `jupiter-${string(token.id, 64)}`,
        symbol: string(token.symbol, 32) || 'Unknown',
        network: 'SOL',
        amount,
        amountUsd: finite(amount) * finite(token.usdPrice),
        contractAddress: string(token.id, 64),
        logo: string(token.icon, 2_048),
      });
    });
  }
  return { provider: 'jupiter', state: items.length ? 'ready_data' : 'ready_empty', referralAccount: referralAccount.toBase58(), items };
}

async function debridgeFees(solAddress: string): Promise<JsonObject> {
  const orders: JsonObject[] = [];
  let truncated = false;
  for (let page = 0; page < 25; page += 1) {
    const payload = object(await requestJson(DEBRIDGE_STATS_API, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        giveChainIds: [7565164],
        takeChainIds: [],
        orderStates: ['ClaimedUnlock'],
        filter: solAddress,
        skip: page * 100,
        take: 100,
      }),
    }));
    const rows = array(payload.orders).map((entry) => object(entry));
    orders.push(...rows);
    if (rows.length < 100) break;
    if (page === 24) truncated = true;
  }
  const items = orders.filter((row) => string(object(object(row.affiliateFee).beneficiarySrc).stringValue, 64) === solAddress).map((row, index) => {
    const affiliateFee = object(row.affiliateFee);
    const amount = object(affiliateFee.amount);
    const metadata = object(row.giveOfferWithMetadata);
    const decimals = Math.max(0, Math.min(255, Math.trunc(finite(metadata.decimals))));
    const raw = string(amount.bigIntegerValue, 200) || '0';
    const amountUi = finite(raw) / 10 ** decimals;
    const symbol = string(metadata.symbol, 32) || 'Unknown';
    return {
      key: `debridge-${string(object(row.orderId).stringValue, 128) || index}`,
      orderId: string(object(row.orderId).stringValue, 256) || string(object(row.orderId).bytesArrayValue, 1_000),
      symbol,
      network: 'SOL',
      amount: String(amountUi),
      amountUsd: symbol === 'USDC' ? amountUi : 0,
      contractAddress: string(object(metadata.tokenAddress).stringValue, 128),
      logo: string(metadata.logoURI, 2_048),
      claimability: 'candidate_not_onchain_verified',
    };
  });
  return {
    provider: 'debridge',
    state: items.length ? (truncated ? 'partial' : 'ready_data') : 'ready_empty',
    items,
    truncated,
    notice: 'Rows come from the deBridge stats API. Cortex does not claim or sign and does not label them on-chain verified.',
  };
}

async function providerResult(name: string, address: string | undefined, work: () => Promise<JsonObject>): Promise<JsonObject> {
  if (!address) return { provider: name, state: 'missing_address', items: [] };
  try {
    return await work();
  } catch (error) {
    return { provider: name, state: 'error', items: [], error: error instanceof SweetDashboardError ? error.code : 'upstream_error' };
  }
}

async function providersForAccount(config: SweetWalletDashboardConfig, account: SweetWalletDashboardAccount): Promise<JsonObject> {
  const [relay, paraswap, jupiter, debridge] = await Promise.all([
    providerResult('relay', account.evmAddress, () => relayFees(account.evmAddress!)),
    providerResult('paraswap', account.evmAddress, () => paraswapFees(config, account.evmAddress!)),
    providerResult('jupiter', account.solAddress, () => jupiterFees(config, account.solAddress!)),
    providerResult('debridge', account.solAddress, () => debridgeFees(account.solAddress!)),
  ]);
  const providers = [relay, paraswap, jupiter, debridge];
  const totalUnclaimedUsd = providers.reduce<number>(
    (sum, provider) => sum + array(provider.items).reduce<number>((subtotal, item) => subtotal + finite(object(item).amountUsd), 0),
    0,
  );
  return { account, providers, totalUnclaimedUsd };
}

export async function fetchSweetProviderFees(scope: DashboardScope): Promise<JsonObject> {
  const config = requireConfig();
  const identity = await fetchSweetIdentity();
  const referral = object(identity.referralSwap);
  const effective = {
    ...config,
    evmAddress: config.evmAddress || string(referral.evmAddress, 64),
    solAddress: config.solAddress || string(referral.solAddress, 64),
  };
  const accounts = selectedAccounts(effective);
  const results: JsonObject[] = [];
  for (let index = 0; index < accounts.length; index += 2) {
    results.push(...await Promise.all(accounts.slice(index, index + 2).map((account) => providersForAccount(effective, account))));
  }
  return {
    scope,
    accounts: results,
    totalUnclaimedUsd: results.reduce((sum, result) => sum + finite(result.totalUnclaimedUsd), 0),
    fetchedAt: new Date().toISOString(),
  };
}

async function hyperliquidReferral(evmAddress: string): Promise<JsonObject> {
  const response = object(await requestJson(HYPERLIQUID_INFO_API, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Origin: 'https://app.hyperliquid.xyz',
      Referer: 'https://app.hyperliquid.xyz/',
    },
    body: JSON.stringify({ type: 'referral', user: evmAddress }),
  }));
  const referrerState = object(response.referrerState);
  return {
    state: 'ready',
    stage: string(referrerState.stage, 64) || 'unknown',
    referredBy: response.referredBy ?? null,
    cumulativeVolume: string(response.cumVlm, 128) || '0',
    unclaimedRewardsUsd: finite(response.unclaimedRewards),
    claimedRewardsUsd: finite(response.claimedRewards),
    builderRewards: response.builderRewards ?? null,
    referrerState,
    rewardHistory: array(response.rewardHistory).slice(0, 1_000),
    claimEligible: finite(response.unclaimedRewards) >= 1,
    claimEnabled: false,
  };
}

export async function fetchSweetLeverage(scope: DashboardScope): Promise<JsonObject> {
  const config = requireConfig();
  const identity = await fetchSweetIdentity();
  const referralEvm = string(object(identity.referralSwap).evmAddress, 64);
  const effective = { ...config, evmAddress: config.evmAddress || referralEvm };
  const accounts = selectedAccounts(effective);
  const rows: JsonObject[] = await Promise.all(accounts.map(async (account): Promise<JsonObject> => {
    if (!account.evmAddress) return { account, state: 'missing_address', stage: 'setup_fee_collection' };
    try {
      return { account, ...(await hyperliquidReferral(account.evmAddress)) };
    } catch (error) {
      return { account, state: 'error', stage: 'fetch_failed', error: error instanceof SweetDashboardError ? error.code : 'upstream_error' };
    }
  }));
  return {
    scope,
    accounts: rows,
    totalUnclaimedRewardsUsd: rows.reduce((sum, row) => sum + finite(row.unclaimedRewardsUsd), 0),
    readOnly: true,
  };
}

export async function fetchSweetSummary(period: DashboardPeriod, scope: DashboardScope): Promise<JsonObject> {
  const [identity, dashboard, providerFees, leverage] = await Promise.all([
    fetchSweetIdentity(),
    fetchSweetGraphqlSummary(period),
    fetchSweetProviderFees(scope),
    fetchSweetLeverage(scope),
  ]);
  return {
    period,
    scope,
    identity,
    dashboard,
    totalUnclaimedUsd: finite(providerFees.totalUnclaimedUsd) + finite(leverage.totalUnclaimedRewardsUsd),
    providerUnclaimedUsd: finite(providerFees.totalUnclaimedUsd),
    hyperliquidUnclaimedUsd: finite(leverage.totalUnclaimedRewardsUsd),
    fetchedAt: new Date().toISOString(),
    readOnly: true,
  };
}

export async function fetchSweetReferralLink(): Promise<JsonObject> {
  const identity = await fetchSweetIdentity();
  const referralCode = string(object(identity.user).referralCode, 128).trim();
  return {
    available: !!referralCode,
    referralCode,
    inviteLink: referralCode ? sweetInviteLink(referralCode) : '',
    readOnly: true,
  };
}

export async function getSweetDashboardView(view: DashboardView, input: JsonObject): Promise<JsonObject> {
  const period = normalizePeriod(input.period);
  const scope = normalizeScope(input.scope);
  if (view === 'status') {
    const config = loadSweetWalletDashboardConfig();
    return {
      configured: !!config.accessToken,
      signedIn: !!config.accessToken,
      app: config.app,
      readOnly: true,
      claimsEnabled: false,
    };
  }
  if (view === 'summary') return fetchSweetSummary(period, scope);
  if (view === 'providers') return fetchSweetProviderFees(scope);
  if (view === 'leverage') return fetchSweetLeverage(scope);
  if (view === 'allocations') return fetchSweetAllocations(period);
  if (view === 'referral') return fetchSweetReferralLink();
  if (view === 'transactions') {
    return fetchSweetTransactions(period, normalizeNetwork(input.network), finite(input.skip), finite(input.take) || 10);
  }
  throw new SweetDashboardError('SWEET_DASHBOARD_VIEW_UNSUPPORTED', 'Unsupported Sweet dashboard view.', 400);
}
