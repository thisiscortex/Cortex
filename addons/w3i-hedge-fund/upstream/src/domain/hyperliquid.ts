import { encode } from '@msgpack/msgpack'
import axios from 'axios'
import { BigNumber, Contract, providers, Signer, utils } from 'ethers'

export const ARBITRUM_CHAIN_ID = 42161
export const ARBITRUM_USDC_ADDRESS = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
export const HYPERLIQUID_BRIDGE_ADDRESS = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7'
export const HLP_VAULT_ADDRESS = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303'
export const HYPERLIQUID_LIQUIDATOR_VAULT_ADDRESS = '0x63c621a33714ec48660e32f2374895c8026a3a00'
export const MINIMUM_BRIDGE_DEPOSIT_USDC = '5'

const INFO_URL = 'https://api.hyperliquid.xyz/info'
const EXCHANGE_URL = 'https://api.hyperliquid.xyz/exchange'
const VAULT_CATALOG_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/vaults'
const MAX_USD_MICROS = 10_000_000n * 1_000_000n
const REQUEST_TIMEOUT_MS = 15_000
const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
]

const PHANTOM_DOMAIN = {
  name: 'Exchange',
  version: '1',
  chainId: 1337,
  verifyingContract: '0x0000000000000000000000000000000000000000',
}

const AGENT_TYPES = {
  Agent: [
    { name: 'source', type: 'string' },
    { name: 'connectionId', type: 'bytes32' },
  ],
}

let lastNonce = 0

export interface VaultSummary {
  name: string
  vaultAddress: string
  leader: string
  tvl: string
  apr: number | null
  isClosed: boolean
  createdAt: number | null
  relationshipType: 'normal' | 'parent'
  isProtocol: boolean
}

export interface VaultDetails {
  name: string
  vaultAddress: string
  leader: string
  description?: string
  apr?: number
  allowDeposits?: boolean
  isClosed?: boolean
  leaderFraction?: number
  leaderCommission?: number
  maxDistributable?: number
  maxWithdrawable?: number
  vaultEquity?: number | string | null
  followers?: unknown[]
  portfolio?: unknown[]
}

export interface ClearinghouseState {
  withdrawable?: string
  marginSummary?: {
    accountValue?: string
    totalRawUsd?: string
  }
}

export interface UserVaultEquity {
  vaultAddress: string
  equity: string
  lockedUntilTimestamp?: number
}

export interface VaultTransferResult {
  nonce: number
  response: unknown
}

export interface VaultTransferRequest {
  action: ReturnType<typeof buildVaultTransferAction>
  nonce: number
  signature: { r: string; s: string; v: number }
}

export function normalizeAddress(value: string): string {
  try {
    return utils.getAddress(value.trim()).toLowerCase()
  } catch {
    throw new Error('Enter a valid 42-character EVM address.')
  }
}

export function parseUsdMicros(value: string, options: { minimum?: string } = {}): bigint {
  const input = value.trim()
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(input)
  if (!match) throw new Error('Enter a positive USDC amount with no more than 6 decimals.')
  const micros = BigInt(match[1]) * 1_000_000n + BigInt((match[2] || '').padEnd(6, '0'))
  if (micros <= 0n) throw new Error('Amount must be greater than zero.')
  if (micros > MAX_USD_MICROS) throw new Error('Amount exceeds the app safety limit of 10,000,000 USDC.')
  if (options.minimum && micros < parseUsdMicros(options.minimum)) {
    throw new Error(`Amount must be at least ${options.minimum} USDC.`)
  }
  return micros
}

export function formatUsdMicros(value: bigint): string {
  const whole = value / 1_000_000n
  const fraction = (value % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

export async function fetchHyperliquidInfo<T>(body: Record<string, unknown>): Promise<T> {
  const response = await axios.post(INFO_URL, body, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: { 'content-type': 'application/json' },
  })
  if (response.status !== 200 || response.data === null || response.data === undefined) {
    throw new Error('Hyperliquid returned an empty information response.')
  }
  return response.data as T
}

export async function getClearinghouseState(user: string): Promise<ClearinghouseState> {
  return fetchHyperliquidInfo<ClearinghouseState>({
    type: 'clearinghouseState',
    user: normalizeAddress(user),
  })
}

export async function getUserVaultEquities(user: string): Promise<UserVaultEquity[]> {
  const result = await fetchHyperliquidInfo<unknown>({
    type: 'userVaultEquities',
    user: normalizeAddress(user),
  })
  if (!Array.isArray(result)) throw new Error('Hyperliquid returned an invalid vault-equity response.')
  return result.filter(isUserVaultEquity)
}

export async function getVaultCatalog(): Promise<VaultSummary[]> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(VAULT_CATALOG_URL, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Hyperliquid vault discovery returned HTTP ${response.status}.`)
    return normalizeVaultCatalog(await response.json())
  } catch (cause) {
    if (controller.signal.aborted) throw new Error('Hyperliquid vault discovery timed out.')
    throw cause
  } finally {
    window.clearTimeout(timeout)
  }
}

export function normalizeVaultCatalog(value: unknown): VaultSummary[] {
  if (!Array.isArray(value)) throw new Error('Hyperliquid returned an invalid vault catalog.')
  return value
    .map(parseVaultSummary)
    .filter((vault): vault is VaultSummary => vault !== null)
    .sort((left, right) => Number(right.tvl) - Number(left.tvl))
}

export async function getVaultDetails(vaultAddress: string, user?: string): Promise<VaultDetails> {
  const address = normalizeAddress(vaultAddress)
  const result = await fetchHyperliquidInfo<unknown>({
    type: 'vaultDetails',
    vaultAddress: address,
    ...(user ? { user: normalizeAddress(user) } : {}),
  })
  if (!isVaultDetails(result) || normalizeAddress(result.vaultAddress) !== address) {
    throw new Error('No current Hyperliquid vault was found at that address.')
  }
  return result
}

export async function getArbitrumBalances(
  provider: providers.Web3Provider,
  owner: string,
): Promise<{ eth: BigNumber; usdc: BigNumber }> {
  const address = normalizeAddress(owner)
  const network = await provider.getNetwork()
  if (network.chainId !== ARBITRUM_CHAIN_ID) throw new Error('Switch the wallet to Arbitrum One.')
  const usdc = new Contract(ARBITRUM_USDC_ADDRESS, ERC20_ABI, provider)
  const [ethBalance, usdcBalance] = await Promise.all([
    provider.getBalance(address),
    usdc.balanceOf(address) as Promise<BigNumber>,
  ])
  return { eth: ethBalance, usdc: usdcBalance }
}

export async function depositUsdcToHyperliquid(
  provider: providers.Web3Provider,
  owner: string,
  amount: string,
): Promise<{ hash: string; blockNumber: number }> {
  const address = normalizeAddress(owner)
  const micros = parseUsdMicros(amount, { minimum: MINIMUM_BRIDGE_DEPOSIT_USDC })
  const { eth, usdc } = await getArbitrumBalances(provider, address)
  const value = BigNumber.from(micros.toString())
  if (usdc.lt(value)) throw new Error('The connected wallet does not have enough native Arbitrum USDC.')
  if (eth.isZero()) throw new Error('The connected wallet needs Arbitrum ETH for gas.')

  const signerAddress = normalizeAddress(await provider.getSigner().getAddress())
  if (signerAddress !== address) throw new Error('The active wallet account changed. Refresh before depositing.')
  const usdcContract = new Contract(ARBITRUM_USDC_ADDRESS, ERC20_ABI, provider.getSigner())
  const transaction = await usdcContract.transfer(HYPERLIQUID_BRIDGE_ADDRESS, value)
  const receipt = await transaction.wait(1)
  if (receipt.status !== 1) throw new Error('The Arbitrum USDC transfer was not confirmed successfully.')
  return { hash: transaction.hash, blockNumber: receipt.blockNumber }
}

export function buildVaultTransferAction(
  vaultAddress: string,
  amount: string,
  isDeposit: boolean,
): { type: 'vaultTransfer'; vaultAddress: string; isDeposit: boolean; usd: number } {
  const micros = parseUsdMicros(amount)
  return {
    type: 'vaultTransfer',
    vaultAddress: normalizeAddress(vaultAddress),
    isDeposit,
    usd: Number(micros),
  }
}

export function hashL1Action(action: unknown, nonce: number, vaultAddress: string | null = null): string {
  if (!Number.isSafeInteger(nonce) || nonce <= 0) throw new Error('Invalid Hyperliquid nonce.')
  const packed = encode(action)
  const vault = vaultAddress ? utils.arrayify(normalizeAddress(vaultAddress)) : null
  const data = new Uint8Array(packed.length + (vault ? 29 : 9))
  data.set(packed)
  const view = new DataView(data.buffer)
  view.setBigUint64(packed.length, BigInt(nonce), false)
  view.setUint8(packed.length + 8, vault ? 1 : 0)
  if (vault) data.set(vault, packed.length + 9)
  return utils.keccak256(data)
}

export async function submitVaultTransfer(
  signer: Signer,
  owner: string,
  vaultAddress: string,
  amount: string,
  isDeposit: boolean,
): Promise<VaultTransferResult> {
  const request = await createVaultTransferRequest(
    signer,
    owner,
    vaultAddress,
    amount,
    isDeposit,
  )
  const response = await axios.post(EXCHANGE_URL, request, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: { 'content-type': 'application/json' },
  })
  if (
    response.status !== 200
    || response.data?.status !== 'ok'
    || response.data?.response?.type !== 'default'
  ) {
    const detail = response.data?.response || response.data
    throw new Error(`Hyperliquid rejected the vault transfer${detail ? `: ${safeDetail(detail)}` : '.'}`)
  }
  return { nonce: request.nonce, response: response.data }
}

export async function createVaultTransferRequest(
  signer: Signer,
  owner: string,
  vaultAddress: string,
  amount: string,
  isDeposit: boolean,
  nonce = nextNonce(),
): Promise<VaultTransferRequest> {
  const expectedOwner = normalizeAddress(owner)
  const signerOwner = normalizeAddress(await signer.getAddress())
  if (expectedOwner !== signerOwner) throw new Error('The active wallet account changed. Refresh before continuing.')

  const action = buildVaultTransferAction(vaultAddress, amount, isDeposit)
  const connectionId = hashL1Action(action, nonce)
  const typedSigner = signer as Signer & {
    _signTypedData?: (domain: typeof PHANTOM_DOMAIN, types: typeof AGENT_TYPES, value: unknown) => Promise<string>
  }
  if (typeof typedSigner._signTypedData !== 'function') {
    throw new Error('The connected wallet cannot sign Hyperliquid typed data.')
  }
  const rawSignature = await typedSigner._signTypedData(
    PHANTOM_DOMAIN,
    AGENT_TYPES,
    { source: 'a', connectionId },
  )
  const parsed = utils.splitSignature(rawSignature)
  return {
    action,
    nonce,
    signature: { r: parsed.r, s: parsed.s, v: parsed.v },
  }
}

export function vaultEquityForAddress(
  equities: UserVaultEquity[],
  vaultAddress: string,
): string {
  const target = normalizeAddress(vaultAddress)
  return equities.find((entry) => normalizeAddress(entry.vaultAddress) === target)?.equity || '0'
}

function nextNonce(): number {
  const nonce = Math.max(Date.now(), lastNonce + 1)
  lastNonce = nonce
  return nonce
}

function isUserVaultEquity(value: unknown): value is UserVaultEquity {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.vaultAddress === 'string' && typeof item.equity === 'string'
}

function parseVaultSummary(value: unknown): VaultSummary | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const rawSummary = item.summary
  if (!rawSummary || typeof rawSummary !== 'object') return null
  const summary = rawSummary as Record<string, unknown>
  if (summary.isClosed === true) return null
  const relationship = summary.relationship && typeof summary.relationship === 'object'
    ? String((summary.relationship as Record<string, unknown>).type || '')
    : ''
  if (relationship === 'child' || (relationship !== 'normal' && relationship !== 'parent')) return null
  const tvl = Number(summary.tvl)
  if (!Number.isFinite(tvl) || tvl <= 0) return null
  try {
    const vaultAddress = normalizeAddress(String(summary.vaultAddress || ''))
    const leader = normalizeAddress(String(summary.leader || ''))
    const apr = Number(item.apr)
    const createdAt = Number(summary.createTimeMillis)
    return {
      name: boundedLabel(summary.name, 'Unnamed vault'),
      vaultAddress,
      leader,
      tvl: String(summary.tvl),
      apr: Number.isFinite(apr) ? apr : null,
      isClosed: false,
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : null,
      relationshipType: relationship,
      isProtocol: vaultAddress === HLP_VAULT_ADDRESS || vaultAddress === HYPERLIQUID_LIQUIDATOR_VAULT_ADDRESS,
    }
  } catch {
    return null
  }
}

function boundedLabel(value: unknown, fallback: string): string {
  const label = typeof value === 'string' ? value.trim() : ''
  return label ? label.slice(0, 160) : fallback
}

function isVaultDetails(value: unknown): value is VaultDetails {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.name === 'string'
    && typeof item.vaultAddress === 'string'
    && typeof item.leader === 'string'
  )
}

function safeDetail(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 300)
  try {
    return JSON.stringify(value).slice(0, 300)
  } catch {
    return 'unknown response'
  }
}
