import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Divider,
  LinearProgress,
  Link,
  Skeleton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { ethers } from 'ethers'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ARBITRUM_CHAIN_ID,
  HLP_VAULT_ADDRESS,
  MINIMUM_BRIDGE_DEPOSIT_USDC,
  VaultDetails,
  VaultSummary,
  depositUsdcToHyperliquid,
  formatUsdMicros,
  getArbitrumBalances,
  getClearinghouseState,
  getUserVaultEquities,
  getVaultCatalog,
  getVaultDetails,
  normalizeAddress,
  parseUsdMicros,
  submitVaultTransfer,
  vaultEquityForAddress,
} from '../../domain/hyperliquid'

type Operation = 'bridge' | 'vault'
type VaultDirection = 'deposit' | 'withdraw'

interface AccountSnapshot {
  accountValue: string
  withdrawable: string
  walletEth: string
  walletUsdc: string
  selectedVaultEquity: string
  vaultEquities: Record<string, string>
}

interface InjectedEthereumProvider {
  isMetaMask?: boolean
  providers?: InjectedEthereumProvider[]
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>
  on?(event: string, listener: (value: unknown) => void): void
  removeListener?(event: string, listener: (value: unknown) => void): void
}

interface Eip6963ProviderDetail {
  info?: { rdns?: string; name?: string }
  provider?: InjectedEthereumProvider
}

const EMPTY_SNAPSHOT: AccountSnapshot = {
  accountValue: '0',
  withdrawable: '0',
  walletEth: '0',
  walletUsdc: '0',
  selectedVaultEquity: '0',
  vaultEquities: {},
}

const PANEL_SX = {
  borderRadius: 3,
  border: '1px solid rgba(54, 89, 123, .13)',
  background: 'rgba(255, 255, 255, .88)',
  boxShadow: '0 14px 40px rgba(49, 91, 143, .09)',
  backdropFilter: 'blur(12px)',
}

const INSET_SX = {
  borderRadius: 2.25,
  border: '1px solid rgba(54, 89, 123, .12)',
  background: 'rgba(235, 244, 255, .72)',
}

function Home() {
  const [walletProvider, setWalletProvider] = useState<InjectedEthereumProvider | null>(null)
  const [walletAddress, setWalletAddress] = useState('')
  const [chainId, setChainId] = useState<number | null>(null)
  const provider = useMemo(
    () => walletProvider
      ? new ethers.providers.Web3Provider(walletProvider as ethers.providers.ExternalProvider, 'any')
      : null,
    [walletProvider],
  )
  const [operation, setOperation] = useState<Operation>('vault')
  const [direction, setDirection] = useState<VaultDirection>('deposit')
  const [amount, setAmount] = useState('')
  const [vaultAddressInput, setVaultAddressInput] = useState(HLP_VAULT_ADDRESS)
  const [vault, setVault] = useState<VaultDetails | null>(null)
  const [vaultCatalog, setVaultCatalog] = useState<VaultSummary[]>([])
  const [vaultCatalogQuery, setVaultCatalogQuery] = useState('')
  const [vaultCatalogLimit, setVaultCatalogLimit] = useState(6)
  const [vaultCatalogLoading, setVaultCatalogLoading] = useState(true)
  const [vaultCatalogError, setVaultCatalogError] = useState<string | null>(null)
  const [verifyingVaultAddress, setVerifyingVaultAddress] = useState('')
  const [snapshot, setSnapshot] = useState<AccountSnapshot>(EMPTY_SNAPSHOT)
  const [loading, setLoading] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [snapshotReady, setSnapshotReady] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isArbitrum = chainId === ARBITRUM_CHAIN_ID
  const walletNetworkLabel = chainId === null
    ? 'Network unavailable'
    : isArbitrum
      ? 'Arbitrum One'
      : `Chain ${chainId}`

  useEffect(() => {
    const selectMetaMask = (candidate?: InjectedEthereumProvider, rdns?: string) => {
      if (!candidate || (rdns !== 'io.metamask' && candidate.isMetaMask !== true)) return
      setWalletProvider((current) => current || candidate)
    }
    const announced = (event: Event) => {
      const detail = (event as CustomEvent<Eip6963ProviderDetail>).detail
      selectMetaMask(detail?.provider, detail?.info?.rdns)
    }
    window.addEventListener('eip6963:announceProvider', announced)
    window.dispatchEvent(new Event('eip6963:requestProvider'))
    selectMetaMask(findLegacyMetaMaskProvider())
    return () => window.removeEventListener('eip6963:announceProvider', announced)
  }, [])

  useEffect(() => {
    if (!walletProvider) {
      setWalletAddress('')
      setChainId(null)
      setSnapshot(EMPTY_SNAPSHOT)
      setSnapshotReady(false)
      return
    }
    const applyAccounts = (value: unknown) => {
      const accounts = Array.isArray(value) ? value : []
      const first = typeof accounts[0] === 'string' ? accounts[0] : ''
      setWalletAddress(first ? normalizeAddress(first) : '')
    }
    const applyChain = (value: unknown) => {
      const parsed = typeof value === 'string' ? Number.parseInt(value, 16) : Number(value)
      setChainId(Number.isSafeInteger(parsed) ? parsed : null)
    }
    void walletProvider.request({ method: 'eth_accounts' }).then(applyAccounts).catch(() => applyAccounts([]))
    void walletProvider.request({ method: 'eth_chainId' }).then(applyChain).catch(() => applyChain(null))
    walletProvider.on?.('accountsChanged', applyAccounts)
    walletProvider.on?.('chainChanged', applyChain)
    return () => {
      walletProvider.removeListener?.('accountsChanged', applyAccounts)
      walletProvider.removeListener?.('chainChanged', applyChain)
    }
  }, [walletProvider])

  const openMetaMaskApproval = useCallback(async () => {
    if (!window.w3iHedgeFundHost) return
    try {
      await window.w3iHedgeFundHost.openMetaMask()
    } catch (cause) {
      setError(`Cortex could not open MetaMask: ${errorMessage(cause)}`)
    }
  }, [])

  const connectMetaMask = useCallback(async () => {
    setError(null)
    if (!walletProvider) {
      setError('MetaMask is not available in this W3I window. Close W3I, then install or enable MetaMask in Cortex Browser and open W3I again.')
      return
    }
    if (connecting) {
      await openMetaMaskApproval()
      return
    }
    setConnecting(true)
    try {
      const accountRequest = walletProvider.request({ method: 'eth_requestAccounts' })
      void openMetaMaskApproval()
      const accounts = await accountRequest
      const first = Array.isArray(accounts) && typeof accounts[0] === 'string' ? accounts[0] : ''
      if (!first) throw new Error('MetaMask did not share an account with W3I.')
      setWalletAddress(normalizeAddress(first))
      const nextChain = await walletProvider.request({ method: 'eth_chainId' })
      setChainId(typeof nextChain === 'string' ? Number.parseInt(nextChain, 16) : Number(nextChain))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setConnecting(false)
    }
  }, [connecting, openMetaMaskApproval, walletProvider])

  const switchToArbitrum = useCallback(async () => {
    setError(null)
    if (!walletProvider) {
      setError('MetaMask is not available in this W3I window.')
      return
    }
    try {
      await walletProvider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0xa4b1' }],
      })
    } catch (cause) {
      if (providerErrorCode(cause) !== 4902) {
        setError(errorMessage(cause))
        return
      }
      try {
        await walletProvider.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: '0xa4b1',
            chainName: 'Arbitrum One',
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            rpcUrls: ['https://arb1.arbitrum.io/rpc'],
            blockExplorerUrls: ['https://arbiscan.io'],
          }],
        })
      } catch (addCause) {
        setError(errorMessage(addCause))
        return
      }
    }
    setChainId(ARBITRUM_CHAIN_ID)
  }, [walletProvider])

  const disconnectMetaMask = useCallback(async () => {
    if (!walletProvider || !walletAddress) return
    setError(null)
    setNotice(null)
    setDisconnecting(true)
    try {
      await walletProvider.request({
        method: 'wallet_revokePermissions',
        params: [{ eth_accounts: {} }],
      })
      setWalletAddress('')
      setChainId(null)
      setSnapshot(EMPTY_SNAPSHOT)
      setSnapshotReady(false)
      setAmount('')
      setNotice('MetaMask disconnected from W3I. Your wallet and funds were not changed.')
    } catch (cause) {
      setError(`MetaMask could not disconnect W3I: ${errorMessage(cause)}`)
    } finally {
      setDisconnecting(false)
    }
  }, [walletAddress, walletProvider])

  const loadVaultCatalog = useCallback(async () => {
    setVaultCatalogLoading(true)
    setVaultCatalogError(null)
    try {
      setVaultCatalog(await getVaultCatalog())
    } catch (cause) {
      setVaultCatalogError(errorMessage(cause))
    } finally {
      setVaultCatalogLoading(false)
    }
  }, [])

  const loadVault = useCallback(async (candidate = vaultAddressInput) => {
    setError(null)
    try {
      const candidateAddress = normalizeAddress(candidate)
      setVerifyingVaultAddress(candidateAddress)
      const details = await getVaultDetails(candidateAddress, walletAddress || undefined)
      setVaultAddressInput(details.vaultAddress)
      setVault(details)
      setSnapshot((current) => ({
        ...current,
        selectedVaultEquity: current.vaultEquities[details.vaultAddress]
          || String(details.vaultEquity ?? '0'),
      }))
      return details
    } catch (cause) {
      setVault(null)
      setError(errorMessage(cause))
      return null
    } finally {
      setVerifyingVaultAddress('')
    }
  }, [vaultAddressInput, walletAddress])

  const refresh = useCallback(async (quiet = false) => {
    if (!walletAddress) {
      setSnapshot(EMPTY_SNAPSHOT)
      setSnapshotReady(false)
      return
    }
    if (!quiet) setRefreshing(true)
    setError(null)
    try {
      const selectedAddress = vault?.vaultAddress || normalizeAddress(vaultAddressInput)
      const [state, equities, details] = await Promise.all([
        getClearinghouseState(walletAddress),
        getUserVaultEquities(walletAddress),
        getVaultDetails(selectedAddress, walletAddress),
      ])
      setVault(details)
      let walletEth = '0'
      let walletUsdc = '0'
      if (provider && isArbitrum) {
        const balances = await getArbitrumBalances(provider, walletAddress)
        walletEth = ethers.utils.formatEther(balances.eth)
        walletUsdc = ethers.utils.formatUnits(balances.usdc, 6)
      }
      setSnapshot({
        accountValue: state.marginSummary?.accountValue || state.marginSummary?.totalRawUsd || '0',
        withdrawable: state.withdrawable || '0',
        walletEth,
        walletUsdc,
        selectedVaultEquity: vaultEquityForAddress(equities, selectedAddress),
        vaultEquities: Object.fromEntries(equities.map((entry) => [normalizeAddress(entry.vaultAddress), entry.equity])),
      })
      setSnapshotReady(true)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      if (!quiet) setRefreshing(false)
    }
  }, [isArbitrum, provider, vault?.vaultAddress, vaultAddressInput, walletAddress])

  useEffect(() => {
    void loadVault(HLP_VAULT_ADDRESS)
  }, [walletAddress]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadVaultCatalog()
  }, [loadVaultCatalog])

  useEffect(() => {
    setVaultCatalogLimit(6)
  }, [vaultCatalogQuery])

  useEffect(() => {
    void refresh()
  }, [walletAddress, isArbitrum]) // eslint-disable-line react-hooks/exhaustive-deps

  const amountError = useMemo(() => {
    if (!amount.trim()) return ''
    try {
      const micros = parseUsdMicros(amount, operation === 'bridge'
        ? { minimum: MINIMUM_BRIDGE_DEPOSIT_USDC }
        : {})
      if (operation === 'bridge') {
        if (micros > decimalToMicros(snapshot.walletUsdc)) return 'Amount exceeds wallet USDC balance.'
      } else if (direction === 'deposit') {
        if (micros > decimalToMicros(snapshot.withdrawable)) return 'Amount exceeds withdrawable Hyperliquid balance.'
        if (!vault?.allowDeposits || vault.isClosed) return 'This vault is not accepting deposits.'
      } else if (micros > decimalToMicros(snapshot.selectedVaultEquity)) {
        return 'Amount exceeds your equity in this vault.'
      }
      return ''
    } catch (cause) {
      return errorMessage(cause)
    }
  }, [amount, direction, operation, snapshot.selectedVaultEquity, snapshot.walletUsdc, snapshot.withdrawable, vault])

  const canSubmit = !!walletAddress && !!provider && isArbitrum && !!amount.trim() && !amountError && !loading
  const availableAmount = operation === 'bridge'
    ? snapshot.walletUsdc
    : direction === 'deposit'
      ? snapshot.withdrawable
      : snapshot.selectedVaultEquity
  const availableLabel = operation === 'bridge'
    ? 'Wallet USDC available'
    : direction === 'deposit'
      ? 'Hyperliquid balance available'
      : 'Selected vault equity available'
  const canUseMaximum = snapshotReady && Number.isFinite(Number(availableAmount)) && Number(availableAmount) > 0
  const normalizedVaultQuery = vaultCatalogQuery.trim().toLowerCase()
  const filteredVaultCatalog = useMemo(() => vaultCatalog.filter((candidate) => (
    !normalizedVaultQuery
    || `${candidate.name} ${candidate.vaultAddress} ${candidate.leader}`.toLowerCase().includes(normalizedVaultQuery)
  )), [normalizedVaultQuery, vaultCatalog])
  const protocolVaults = filteredVaultCatalog.filter((candidate) => candidate.isProtocol)
  const userVaults = filteredVaultCatalog.filter((candidate) => !candidate.isProtocol)
  const visibleUserVaults = userVaults.slice(0, vaultCatalogLimit)
  const totalVaultTvl = useMemo(
    () => vaultCatalog.reduce((total, candidate) => total + Number(candidate.tvl), 0),
    [vaultCatalog],
  )

  const handleSubmit = async () => {
    if (!walletAddress) return void connectMetaMask()
    if (!provider) {
      setError('MetaMask is not available in this W3I window.')
      return
    }
    if (!isArbitrum) return void switchToArbitrum()
    if (!canSubmit) return
    setError(null)
    setNotice(null)
    setLoading(true)
    try {
      if (operation === 'bridge') {
        const canonicalAmount = formatUsdMicros(parseUsdMicros(amount, {
          minimum: MINIMUM_BRIDGE_DEPOSIT_USDC,
        }))
        if (!window.confirm(
          `Deposit ${canonicalAmount} native USDC from Arbitrum to your Hyperliquid account?\n\nThis sends real funds to the official Hyperliquid Bridge2 contract. The next wallet prompt is the final transaction approval.`,
        )) return
        const result = await depositUsdcToHyperliquid(provider, walletAddress, canonicalAmount)
        setNotice(`Arbitrum transaction confirmed in block ${result.blockNumber}. Hyperliquid credit can take about a minute. Transaction: ${result.hash}`)
        setAmount('')
        await refresh(true)
        return
      }

      if (!vault) throw new Error('Load and verify a vault before continuing.')
      const canonicalAmount = formatUsdMicros(parseUsdMicros(amount))
      const verb = direction === 'deposit' ? 'into' : 'from'
      if (!window.confirm(
        `${direction === 'deposit' ? 'Deposit' : 'Withdraw'} ${canonicalAmount} USDC ${verb} ${vault.name}?\n\nVault: ${vault.vaultAddress}\n\nThis is a real Hyperliquid action. The next wallet signature is the final approval.`,
      )) return
      const baseline = snapshot.selectedVaultEquity
      await submitVaultTransfer(
        provider.getSigner(),
        walletAddress,
        vault.vaultAddress,
        canonicalAmount,
        direction === 'deposit',
      )
      setNotice('Hyperliquid accepted the vault transfer. Verifying the updated vault equity…')
      const changed = await waitForVaultReadback(vault.vaultAddress, walletAddress, baseline)
      await refresh(true)
      setAmount('')
      setNotice(changed
        ? 'Hyperliquid accepted the transfer and the updated vault equity was verified.'
        : 'Hyperliquid accepted the transfer. The public equity readback has not updated yet; use Refresh before taking another action.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Container maxWidth="lg" sx={{ position: 'relative', zIndex: 1, pb: { xs: 3, md: 4 } }}>
      <Stack spacing={{ xs: 1.4, md: 1.8 }}>
        <Card elevation={0} sx={{ ...PANEL_SX, position: 'relative', overflow: 'hidden' }}>
          {refreshing && <LinearProgress aria-label="Refreshing wallet and Hyperliquid balances" sx={{ position: 'absolute', inset: '0 0 auto', height: 2, bgcolor: 'rgba(32,86,216,.08)' }} />}
          <CardContent sx={{ position: 'relative', p: { xs: 1.6, sm: 2.4, md: 3 } }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.3fr) minmax(270px, .7fr)' }, alignItems: 'center', gap: { xs: 1.4, sm: 2, md: 3 } }}>
              <Box>
                <Stack direction="row" alignItems="center" gap={1} sx={{ mb: .9 }}>
                  <Chip label="VERIFIED MAINNET CORE" size="small" sx={{ color: 'primary.main', bgcolor: 'rgba(32,86,216,.08)', fontWeight: 800, letterSpacing: '.06em' }} />
                  <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>Read public state · approve in wallet</Typography>
                </Stack>
                <Typography variant="h4" fontWeight={800} sx={{ maxWidth: 700, fontSize: { xs: 26, sm: 34, md: 38 }, lineHeight: 1.08 }}>
                  See your funds before you move them.
                </Typography>
                <Typography color="text.secondary" sx={{ mt: .8, maxWidth: 690, fontSize: { xs: 12.5, sm: 14 }, lineHeight: 1.55 }}>
                  Review your Arbitrum wallet, Hyperliquid balance, and verified vault position in one self-custodial view. Every action still needs MetaMask approval.
                </Typography>
              </Box>
              <Box sx={{ ...INSET_SX, p: { xs: 1.25, sm: 1.7 } }} aria-label="Wallet session">
                <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                  <Stack direction="row" alignItems="center" gap={1}>
                    <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: walletAddress ? 'primary.main' : 'rgba(96,113,136,.35)', boxShadow: walletAddress ? '0 0 14px rgba(32,86,216,.48)' : 'none' }} />
                    <Typography variant="overline" color="text.secondary" fontWeight={800}>Wallet session</Typography>
                  </Stack>
                  <Chip size="small" label={walletAddress ? walletNetworkLabel : 'Not connected'} color={walletAddress ? isArbitrum ? 'success' : 'warning' : 'default'} variant="outlined" />
                </Stack>
                {walletAddress ? (
                  <>
                    <Typography fontWeight={800} sx={{ mt: 1.2 }}>MetaMask connected</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: .35, fontFamily: 'monospace', overflowWrap: 'anywhere' }} title={walletAddress}>{shortAddress(walletAddress)}</Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} gap={.8} sx={{ mt: 1.4 }}>
                      <Button fullWidth variant="outlined" disabled={refreshing || loading || disconnecting} onClick={() => void refresh()}>
                        {refreshing ? <CircularProgress size={19} /> : 'Refresh funds'}
                      </Button>
                      <Button fullWidth color="error" variant="outlined" disabled={loading || disconnecting} onClick={() => void disconnectMetaMask()}>
                        {disconnecting ? <CircularProgress size={19} color="inherit" /> : 'Disconnect'}
                      </Button>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: .9, lineHeight: 1.5 }}>
                      Disconnect revokes this app’s account permission. It never moves funds or locks MetaMask.
                    </Typography>
                  </>
                ) : (
                  <>
                    <Typography fontWeight={800} sx={{ mt: 1.2 }}>Connect Cortex MetaMask</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: .4, lineHeight: 1.5 }}>
                      Share one account to load balances—never your seed phrase or private key.
                    </Typography>
                    <Button fullWidth variant="contained" disabled={disconnecting} onClick={() => void connectMetaMask()} sx={{ mt: 1.4, py: 1 }}>
                      {connecting ? 'Open MetaMask approval' : 'Connect MetaMask'}
                    </Button>
                  </>
                )}
              </Box>
            </Box>
          </CardContent>
        </Card>

        {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}
        {notice && <Alert severity="success" onClose={() => setNotice(null)} sx={{ overflowWrap: 'anywhere' }}>{notice}</Alert>}
        {!walletProvider && <Alert severity="warning">MetaMask is unavailable in this W3I window. Enable or reload MetaMask in Cortex Browser, then reopen W3I.</Alert>}
        {walletProvider && !walletAddress && connecting && <Alert severity="info">Approve or unlock the connection in MetaMask. If its window was closed, press Open MetaMask approval again.</Alert>}
        {walletAddress && !isArbitrum && (
          <Alert severity="warning" action={<Button onClick={() => void switchToArbitrum()}>Switch network</Button>}>
            Switch to Arbitrum One. This audited build does not send other tokens or use cross-chain swap routes.
          </Alert>
        )}

        <Box component="section" aria-labelledby="funds-heading">
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'flex-end' }} gap={1} sx={{ px: { xs: .3, md: .5 }, mb: .9 }}>
            <Box>
              <Typography variant="overline" color="primary.main" fontWeight={800}>Portfolio</Typography>
              <Typography id="funds-heading" variant="h5" fontWeight={800}>Your funds</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: .35 }}>Wallet funding, trading balance, and this vault position stay separate and clearly labeled.</Typography>
            </Box>
            <Chip label={walletAddress ? 'Live public readback' : 'Connect to load balances'} size="small" variant="outlined" />
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1 }}>
            <Metric label="Wallet funding" value={snapshotReady ? formatMoney(snapshot.walletUsdc) : walletAddress ? 'Loading…' : '—'} detail={snapshotReady ? `${formatEth(snapshot.walletEth)} available for Arbitrum gas` : 'Native Arbitrum USDC'} loading={!!walletAddress && refreshing && !snapshotReady} accent />
            <Metric label="Hyperliquid account" value={snapshotReady ? formatMoney(snapshot.accountValue) : walletAddress ? 'Loading…' : '—'} detail="Current clearinghouse account value" loading={!!walletAddress && refreshing && !snapshotReady} />
            <Metric label="Available to invest" value={snapshotReady ? formatMoney(snapshot.withdrawable) : walletAddress ? 'Loading…' : '—'} detail="Withdrawable Hyperliquid balance" loading={!!walletAddress && refreshing && !snapshotReady} />
            <Metric label="Selected vault position" value={snapshotReady ? formatMoney(snapshot.selectedVaultEquity) : walletAddress ? 'Loading…' : '—'} detail={vault ? vault.name : 'Load a verified vault'} loading={!!walletAddress && refreshing && !snapshotReady} />
          </Box>
        </Box>

        <Card component="section" aria-labelledby="vault-catalog-heading" elevation={0} sx={{ ...PANEL_SX }}>
          <CardContent sx={{ p: { xs: 1.6, sm: 2.2, md: 2.6 } }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} gap={1.2}>
              <Box>
                <Typography variant="overline" color="primary.main" fontWeight={800}>Hyperliquid origin catalog</Typography>
                <Typography id="vault-catalog-heading" variant="h5" fontWeight={800} sx={{ fontSize: { xs: 20, md: 22 } }}>Explore vaults</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: .35 }}>
                  Open aggregate and user vaults, ranked by current TVL. HLP child strategies are excluded to avoid double-counting.
                </Typography>
              </Box>
              <Stack direction="row" gap={.8} alignItems="center" flexWrap="wrap">
                <Chip size="small" variant="outlined" label={vaultCatalogLoading ? 'Loading TVL…' : `${formatCompactMoney(String(totalVaultTvl))} total TVL`} />
                <Button size="small" variant="outlined" disabled={vaultCatalogLoading} onClick={() => void loadVaultCatalog()}>
                  {vaultCatalogLoading ? <CircularProgress size={17} /> : 'Refresh list'}
                </Button>
              </Stack>
            </Stack>

            <TextField
              fullWidth
              size="small"
              label="Search by vault, address, or leader"
              value={vaultCatalogQuery}
              onChange={(event) => setVaultCatalogQuery(event.target.value.slice(0, 80))}
              sx={{ mt: 1.5 }}
            />

            {vaultCatalogLoading ? (
              <VaultCatalogSkeleton />
            ) : vaultCatalogError ? (
              <Alert severity="warning" sx={{ mt: 1.4 }} action={<Button onClick={() => void loadVaultCatalog()}>Retry</Button>}>
                Vault discovery could not load: {vaultCatalogError}
              </Alert>
            ) : (
              <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                <VaultCatalogSection
                  title="Protocol vaults"
                  vaults={protocolVaults}
                  selectedAddress={vault?.vaultAddress || ''}
                  verifyingAddress={verifyingVaultAddress}
                  hasWallet={!!walletAddress}
                  vaultEquities={snapshot.vaultEquities}
                  onSelect={(candidate) => void loadVault(candidate.vaultAddress)}
                />
                <VaultCatalogSection
                  title="User vaults"
                  vaults={visibleUserVaults}
                  selectedAddress={vault?.vaultAddress || ''}
                  verifyingAddress={verifyingVaultAddress}
                  hasWallet={!!walletAddress}
                  vaultEquities={snapshot.vaultEquities}
                  onSelect={(candidate) => void loadVault(candidate.vaultAddress)}
                />
                {userVaults.length > visibleUserVaults.length && (
                  <Button size="small" variant="outlined" sx={{ alignSelf: 'center' }} onClick={() => setVaultCatalogLimit((current) => current + 6)}>
                    Show 6 more · {userVaults.length - visibleUserVaults.length} remaining
                  </Button>
                )}
                {protocolVaults.length === 0 && userVaults.length === 0 && (
                  <Box sx={{ ...INSET_SX, p: 2, textAlign: 'center' }}>
                    <Typography fontWeight={700}>No matching open vaults</Typography>
                    <Typography variant="body2" color="text.secondary">Try a different name, leader, or address.</Typography>
                  </Box>
                )}
              </Stack>
            )}

            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.2, lineHeight: 1.5 }}>
              Discovery matches Hyperliquid’s vault page feed. Selecting a row revalidates its address through the official Info API before W3I enables any transfer.
            </Typography>
          </CardContent>
        </Card>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, .88fr) minmax(0, 1.12fr)' }, gap: 1.5, alignItems: 'stretch' }}>
          <Card elevation={0} sx={{ ...PANEL_SX }}>
            <CardContent sx={{ p: { xs: 2, sm: 2.3, md: 2.6 } }}>
              <Typography variant="overline" color="primary.main" fontWeight={800}>Move funds</Typography>
              <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: 20, md: 22 } }}>Choose one clear action</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: .6, lineHeight: 1.65 }}>
                Funding moves native Arbitrum USDC to Hyperliquid. Vault transfers move available Hyperliquid balance into or out of the verified vault.
              </Typography>
              <ToggleButtonGroup exclusive fullWidth value={operation} aria-label="Fund action" onChange={(_, value: Operation | null) => value && setOperation(value)} sx={{ mt: 1.6, mb: 1 }}>
                <ToggleButton value="vault">Vault transfer</ToggleButton>
                <ToggleButton value="bridge">Fund Hyperliquid</ToggleButton>
              </ToggleButtonGroup>
              {operation === 'vault' && (
                <ToggleButtonGroup exclusive fullWidth value={direction} aria-label="Vault transfer direction" onChange={(_, value: VaultDirection | null) => value && setDirection(value)} sx={{ mb: 1.1 }}>
                  <ToggleButton value="deposit">Deposit</ToggleButton>
                  <ToggleButton value="withdraw">Withdraw</ToggleButton>
                </ToggleButtonGroup>
              )}
              <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ ...INSET_SX, px: 1.4, py: .9, mb: 1.1 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary">{availableLabel}</Typography>
                  <Typography fontWeight={800}>{snapshotReady ? formatMoney(availableAmount) : '—'}</Typography>
                </Box>
                <Button size="small" disabled={!canUseMaximum} onClick={() => setAmount(availableAmount)}>Use max</Button>
              </Stack>
              <TextField fullWidth label="Amount (USDC)" value={amount} onChange={(event) => setAmount(event.target.value)} error={!!amountError} helperText={amountError || (operation === 'bridge' ? `Native Arbitrum USDC only; Hyperliquid requires at least ${MINIMUM_BRIDGE_DEPOSIT_USDC} USDC.` : 'Up to 6 decimals. You review the exact amount before MetaMask approval.')} inputProps={{ inputMode: 'decimal' }} />
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: .7, mt: 1.4 }} aria-label="Transaction approval flow">
                <FlowStep number="1" label="Enter amount" />
                <FlowStep number="2" label="Review details" />
                <FlowStep number="3" label="Approve wallet" />
              </Box>
              <Button fullWidth variant="contained" disabled={loading || (!!walletAddress && isArbitrum && !canSubmit)} onClick={() => void handleSubmit()} sx={{ mt: 1.4, py: 1.1, fontWeight: 800 }}>
                {loading ? <CircularProgress size={23} color="inherit" /> : !walletAddress
                  ? connecting ? 'Open MetaMask approval' : 'Connect wallet to continue'
                  : !isArbitrum ? 'Switch to Arbitrum One'
                    : operation === 'bridge' ? 'Review Hyperliquid funding' : `Review vault ${direction}`}
              </Button>
            </CardContent>
          </Card>

          <Card elevation={0} sx={{ ...PANEL_SX }}>
            <CardContent sx={{ p: { xs: 2, sm: 2.3, md: 2.6 } }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1}>
                <Box>
                  <Typography variant="overline" color="secondary.main" fontWeight={800}>Official Info API</Typography>
                  <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: 20, md: 22 } }}>Verified vault</Typography>
                </Box>
                {vault && <Chip size="small" color={vault.allowDeposits && !vault.isClosed ? 'success' : 'warning'} label={vault.allowDeposits && !vault.isClosed ? 'Deposits open' : 'Deposits closed'} sx={{ alignSelf: 'flex-start' }} />}
              </Stack>
              <Typography color="text.secondary" variant="body2" sx={{ mt: .6, mb: 1.5, lineHeight: 1.6 }}>HLP is selected by default. Any other address is freshly verified with Hyperliquid before W3I enables a transfer.</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField fullWidth label="Vault address" value={vaultAddressInput} onChange={(event) => setVaultAddressInput(event.target.value)} inputProps={{ spellCheck: false }} />
                <Button variant="outlined" disabled={!!verifyingVaultAddress} onClick={() => void loadVault()} sx={{ minWidth: 116 }}>
                  {verifyingVaultAddress ? <CircularProgress size={18} /> : 'Verify vault'}
                </Button>
              </Stack>
              <Divider sx={{ my: 1.8, borderColor: 'rgba(54,89,123,.12)' }} />
              {vault ? (
                <Stack spacing={1.4}>
                  <Box>
                    <Typography variant="h6" fontWeight={800}>{vault.name}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: .5, lineHeight: 1.65 }}>{vault.description || 'No description supplied by Hyperliquid.'}</Typography>
                  </Box>
                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' }, gap: .8 }}>
                    <VaultStat label="Vault TVL" value={formatVaultTvl(vault.portfolio)} />
                    <VaultStat label="Current APR" value={formatPercent(vault.apr)} />
                    <VaultStat label="Your position" value={snapshotReady ? formatMoney(snapshot.selectedVaultEquity) : '—'} />
                    <VaultStat label="Leader fee" value={formatPercent(vault.leaderCommission)} />
                  </Box>
                  <Box sx={{ ...INSET_SX, p: 1.4 }}>
                    <Stack spacing={1}>
                      <DataRow label="Vault address" value={shortAddress(vault.vaultAddress)} title={vault.vaultAddress} />
                      <DataRow label="Leader" value={shortAddress(vault.leader)} title={vault.leader} />
                      <DataRow label="Followers returned" value={String(vault.followers?.length || 0)} />
                      <DataRow label="Source" value="Hyperliquid Info API" />
                    </Stack>
                  </Box>
                </Stack>
              ) : (
                <Box sx={{ ...INSET_SX, p: 3, textAlign: 'center' }}>
                  <Typography fontWeight={700}>No verified vault loaded</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: .5 }}>Check the address and verify again.</Typography>
                </Box>
              )}
            </CardContent>
          </Card>
        </Box>

        <Alert severity="warning" sx={{ alignItems: 'center' }}>
          Vaults can lose money. Past APR is not a forecast. W3I does not provide investment advice and never asks for a seed phrase or private key. Verify independently on the{' '}
          <Link href="https://app.hyperliquid.xyz/vaults" target="_blank" rel="noreferrer">official Hyperliquid vault page</Link>.
        </Alert>
      </Stack>
    </Container>
  )
}

function VaultCatalogSection({
  title,
  vaults,
  selectedAddress,
  verifyingAddress,
  hasWallet,
  vaultEquities,
  onSelect,
}: {
  title: string
  vaults: VaultSummary[]
  selectedAddress: string
  verifyingAddress: string
  hasWallet: boolean
  vaultEquities: Record<string, string>
  onSelect: (vault: VaultSummary) => void
}) {
  const columns = 'minmax(190px, 2fr) minmax(110px, 1fr) 82px 105px 112px 70px 88px'
  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: .65 }}>{title}</Typography>
      {vaults.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ ...INSET_SX, p: 1.2 }}>No matching vaults in this section.</Typography>
      ) : (
        <Box role="table" aria-label={title}>
          <Box role="row" sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: columns, gap: 1, px: 1.1, pb: .55 }}>
            {['Vault', 'Leader', '30D APR', 'TVL', 'Your deposit', 'Age', ''].map((label) => (
              <Typography role="columnheader" key={label} variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
            ))}
          </Box>
          <Stack spacing={.65}>
            {vaults.map((candidate) => {
              const selected = candidate.vaultAddress === selectedAddress
              const verifying = candidate.vaultAddress === verifyingAddress
              const deposit = hasWallet ? formatMoney(vaultEquities[candidate.vaultAddress] || '0') : '—'
              return (
                <Box role="row" key={candidate.vaultAddress}>
                  <Box
                    sx={{
                      ...INSET_SX,
                      display: { xs: 'none', md: 'grid' },
                      gridTemplateColumns: columns,
                      alignItems: 'center',
                      gap: 1,
                      px: 1.1,
                      py: .8,
                      borderColor: selected ? 'rgba(32,86,216,.38)' : INSET_SX.border,
                      background: selected ? 'rgba(32,86,216,.075)' : INSET_SX.background,
                    }}>
                    <Box role="cell" minWidth={0}>
                      <Typography variant="body2" fontWeight={800} noWrap title={candidate.name}>{candidate.name}</Typography>
                      <Typography variant="caption" color="text.secondary" fontFamily="monospace">{shortAddress(candidate.vaultAddress)}</Typography>
                    </Box>
                    <Typography role="cell" variant="body2" fontFamily="monospace" noWrap title={candidate.leader}>{shortAddress(candidate.leader)}</Typography>
                    <Typography role="cell" variant="body2" fontWeight={700} color={candidate.apr !== null && candidate.apr < 0 ? 'error.main' : 'success.main'}>{formatPercent(candidate.apr)}</Typography>
                    <Typography role="cell" variant="body2" fontWeight={700} noWrap>{formatCompactMoney(candidate.tvl)}</Typography>
                    <Typography role="cell" variant="body2" noWrap>{deposit}</Typography>
                    <Typography role="cell" variant="body2">{formatAgeDays(candidate.createdAt)}</Typography>
                    <Button role="cell" size="small" variant={selected ? 'contained' : 'outlined'} disabled={verifying} onClick={() => onSelect(candidate)}>
                      {verifying ? <CircularProgress size={16} color="inherit" /> : selected ? 'Selected' : 'Select'}
                    </Button>
                  </Box>

                  <Box sx={{ ...INSET_SX, display: { xs: 'block', md: 'none' }, p: 1.15, borderColor: selected ? 'rgba(32,86,216,.38)' : INSET_SX.border, background: selected ? 'rgba(32,86,216,.075)' : INSET_SX.background }}>
                    <Stack direction="row" justifyContent="space-between" gap={1} alignItems="flex-start">
                      <Box minWidth={0}>
                        <Typography variant="body2" fontWeight={800}>{candidate.name}</Typography>
                        <Typography variant="caption" color="text.secondary" fontFamily="monospace">{shortAddress(candidate.vaultAddress)}</Typography>
                      </Box>
                      {selected && <Chip size="small" color="primary" label="Selected" />}
                    </Stack>
                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: .7, my: .9 }}>
                      <CompactVaultStat label="TVL" value={formatCompactMoney(candidate.tvl)} />
                      <CompactVaultStat label="30D APR" value={formatPercent(candidate.apr)} />
                      <CompactVaultStat label="Your deposit" value={deposit} />
                    </Box>
                    <Button fullWidth size="small" variant={selected ? 'contained' : 'outlined'} disabled={verifying} onClick={() => onSelect(candidate)}>
                      {verifying ? <CircularProgress size={16} color="inherit" /> : selected ? 'Selected and verified' : 'Select and verify'}
                    </Button>
                  </Box>
                </Box>
              )
            })}
          </Stack>
        </Box>
      )}
    </Box>
  )
}

function CompactVaultStat({ label, value }: { label: string; value: string }) {
  return (
    <Box minWidth={0}>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 9 }}>{label}</Typography>
      <Typography variant="caption" fontWeight={800} display="block" noWrap title={value}>{value}</Typography>
    </Box>
  )
}

function VaultCatalogSkeleton() {
  return (
    <Stack spacing={.7} sx={{ mt: 1.5 }} aria-label="Loading Hyperliquid vault catalog">
      <Skeleton width={120} height={22} />
      {[0, 1, 2, 3].map((row) => <Skeleton key={row} variant="rounded" height={54} />)}
    </Stack>
  )
}

function Metric({ label, value, detail, loading = false, accent = false }: { label: string; value: string; detail: string; loading?: boolean; accent?: boolean }) {
  return (
    <Card elevation={0} sx={{ ...PANEL_SX, minWidth: 0, background: accent ? 'radial-gradient(circle at 90% 10%, rgba(32,86,216,.12), transparent 48%), rgba(255,255,255,.92)' : PANEL_SX.background }}>
      <CardContent sx={{ p: 1.7, '&:last-child': { pb: 1.7 } }}>
        <Typography variant="overline" color={accent ? 'primary.main' : 'text.secondary'} fontWeight={800}>{label}</Typography>
        {loading ? <Skeleton width="65%" height={36} sx={{ my: .15 }} /> : <Typography variant="h6" fontWeight={800} noWrap title={value}>{value}</Typography>}
        <Typography variant="caption" color="text.secondary" noWrap title={detail}>{detail}</Typography>
      </CardContent>
    </Card>
  )
}

function VaultStat({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ ...INSET_SX, p: 1, minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={800} noWrap title={value}>{value}</Typography>
    </Box>
  )
}

function FlowStep({ number, label }: { number: string; label: string }) {
  return (
    <Stack alignItems="center" gap={.5} sx={{ ...INSET_SX, px: .5, py: .8, textAlign: 'center' }}>
      <Box sx={{ display: 'grid', placeItems: 'center', width: 22, height: 22, borderRadius: '50%', bgcolor: 'rgba(32,86,216,.1)', color: 'primary.main', fontSize: 11, fontWeight: 800 }}>{number}</Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: { xs: 9, sm: 11 } }}>{label}</Typography>
    </Stack>
  )
}

function DataRow({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" gap={2}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={700} textAlign="right" title={title}>{value}</Typography>
    </Stack>
  )
}

async function waitForVaultReadback(vaultAddress: string, user: string, baseline: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) await delay(1_500)
    const equity = vaultEquityForAddress(await getUserVaultEquities(user), vaultAddress)
    if (equity !== baseline) return true
  }
  return false
}

function decimalToMicros(value: string): bigint {
  const normalized = String(value || '0').trim()
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return 0n
  const [whole, fraction = ''] = normalized.split('.')
  return BigInt(whole) * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'))
}

function formatMoney(value: string): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return 'Unavailable'
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(number)} USDC`
}

function formatEth(value: string): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return 'ETH unavailable'
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 5 }).format(number)} ETH`
}

function formatVaultTvl(portfolio: unknown[] | undefined): string {
  if (!Array.isArray(portfolio)) return 'Unavailable'
  const preferred = portfolio.find((entry) => Array.isArray(entry) && entry[0] === 'allTime')
    || portfolio.find((entry) => Array.isArray(entry) && entry[0] === 'day')
  if (!Array.isArray(preferred) || !preferred[1] || typeof preferred[1] !== 'object') return 'Unavailable'
  const history = (preferred[1] as { accountValueHistory?: unknown }).accountValueHistory
  if (!Array.isArray(history) || history.length === 0) return 'Unavailable'
  const latest = history[history.length - 1]
  if (!Array.isArray(latest) || latest.length < 2) return 'Unavailable'
  return formatCompactMoney(String(latest[1]))
}

function formatCompactMoney(value: string): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return 'Unavailable'
  return `${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(number)} USDC`
}

function formatAgeDays(createdAt: number | null): string {
  if (!createdAt) return '—'
  const days = Math.max(0, Math.floor((Date.now() - createdAt) / 86_400_000))
  return `${days}d`
}

function formatPercent(value: unknown): string {
  const number = Number(value)
  return Number.isFinite(number) ? `${(number * 100).toFixed(2)}%` : 'Unavailable'
}

function shortAddress(value: string): string {
  return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    const nested = (cause as any)?.response?.data?.response || (cause as any)?.response?.data
    if (nested) {
      try { return `${cause.message}: ${JSON.stringify(nested).slice(0, 400)}` } catch { /* ignore */ }
    }
    return cause.message
  }
  return 'The operation failed without a readable error. No success has been assumed.'
}

function findLegacyMetaMaskProvider(): InjectedEthereumProvider | undefined {
  const ethereum = (window as Window & { ethereum?: InjectedEthereumProvider }).ethereum
  if (!ethereum) return undefined
  return ethereum.providers?.find((candidate) => candidate.isMetaMask === true)
    || (ethereum.isMetaMask === true ? ethereum : undefined)
}

function providerErrorCode(cause: unknown): number | null {
  if (!cause || typeof cause !== 'object' || !('code' in cause)) return null
  const code = Number((cause as { code?: unknown }).code)
  return Number.isFinite(code) ? code : null
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds))
}

export default Home
