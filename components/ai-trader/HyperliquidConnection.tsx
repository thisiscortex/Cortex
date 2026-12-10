'use client';

import { useState } from 'react';
import type { HyperliquidConnectionStatus } from './types';
import styles from './ai-trader.module.css';

interface Props {
  connection: HyperliquidConnectionStatus;
  busy: boolean;
  mainnetEnabled: boolean;
  onConnect(input: { accountAddress: string; privateKey: string; vaultAddress: string; network: 'mainnet' | 'testnet' }): Promise<boolean>;
  onDisconnect(): Promise<boolean>;
}

export function HyperliquidConnection({ connection, busy, mainnetEnabled, onConnect, onDisconnect }: Props) {
  const [accountAddress, setAccountAddress] = useState(connection.accountAddress || '');
  const [privateKey, setPrivateKey] = useState('');
  const [vaultAddress, setVaultAddress] = useState(connection.vaultAddress || '');
  const [network, setNetwork] = useState<'mainnet' | 'testnet'>(connection.network || 'testnet');
  const [showKey, setShowKey] = useState(false);
  const socketPhase = connection.socket?.phase || (connection.configured ? 'connected' : 'disconnected');
  const socketHealthy = socketPhase === 'connected';
  const canConnect = !!accountAddress && (connection.configured || !!privateKey);
  const canSubmit = !busy && canConnect;
  const canReconnect = !busy && connection.configured && !!accountAddress && !socketHealthy;
  const badgeClass = socketHealthy
    ? styles.readyBadge
    : socketPhase === 'error'
      ? styles.warningBadge
      : styles.mutedBadge;
  const socketLabel = socketHealthy
    ? 'connected'
    : socketPhase === 'stopped' && connection.configured
      ? 'connecting'
      : socketPhase;
  const accountModeLabel = connection.accountMode === 'portfolio_margin'
    ? 'Portfolio margin'
    : connection.accountMode === 'unified'
      ? 'Unified'
      : connection.accountMode === 'standard'
        ? 'Standard'
        : 'Unknown';
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}>
        <div><span className={styles.eyebrow}>Exchange</span><h2>Hyperliquid</h2></div>
        <button
          type="button"
          className={`${badgeClass} ${styles.statusButton}`}
          onClick={async () => {
            if (!canReconnect) return;
            if (await onConnect({ accountAddress, privateKey, vaultAddress, network })) { setPrivateKey(''); setShowKey(false); }
          }}
          disabled={!canReconnect}
          title={connection.configured
            ? socketHealthy
              ? 'Hyperliquid connected'
              : `Reconnect Hyperliquid socket (${socketLabel})`
            : 'Connect Hyperliquid'}
        >
          {busy ? 'Working…' : socketLabel}
        </button>
      </div>
      <p className={styles.copy}>The API wallet key stays in the private compatibility worker and is never returned to this page. Testnet is recommended first.</p>
      <div className={styles.formGrid}>
        <label>Master account address<input value={accountAddress} onChange={(event) => setAccountAddress(event.target.value)} autoComplete="off" spellCheck={false} placeholder="0x…" /></label>
        <label>Network<select value={network} onChange={(event) => setNetwork(event.target.value as 'mainnet' | 'testnet')}><option value="testnet">Testnet (recommended)</option><option value="mainnet" disabled={!mainnetEnabled}>Mainnet{mainnetEnabled ? '' : ' (rollout-gated)'}</option></select></label>
        <label>API wallet private key
          <div className={styles.secretInput}><input type={showKey ? 'text' : 'password'} value={privateKey} onChange={(event) => setPrivateKey(event.target.value)} autoComplete="new-password" spellCheck={false} placeholder={connection.configured ? 'Configured — enter to reconnect' : '64 hex characters'} /><button type="button" onClick={() => setShowKey((value) => !value)}>{showKey ? 'Hide' : 'Show'}</button></div>
        </label>
        <label>Vault address (optional)<input value={vaultAddress} onChange={(event) => setVaultAddress(event.target.value)} autoComplete="off" spellCheck={false} placeholder="0x…" /></label>
      </div>
      <div className={styles.buttonRow}>
        <button className={styles.primaryButton} disabled={!canSubmit} onClick={async () => {
          if (await onConnect({ accountAddress, privateKey, vaultAddress, network })) { setPrivateKey(''); setShowKey(false); }
        }}>{busy ? 'Connecting…' : connection.configured ? 'Reconnect' : 'Connect'}</button>
        {connection.configured && <button className={styles.dangerButton} disabled={busy} onClick={() => void onDisconnect().then((done) => { if (done) { setPrivateKey(''); setShowKey(false); } })}>Disconnect</button>}
      </div>
      {connection.configured && <div className={styles.metrics}>
        <span><b>{connection.balance?.free?.toFixed(2) ?? '—'}</b> free</span><span><b>{accountModeLabel}</b> mode</span><span><b>{connection.balanceSource}</b> balance source</span><span><b>{connection.positionCount}</b> positions</span><span><b>{connection.openOrderCount}</b> open orders</span><span><b>{connection.supportedPairCount}</b> pairs</span>
      </div>}
      {connection.message && <p className={styles.error}>{connection.message}</p>}
    </section>
  );
}
