'use client';

import { useTranslations } from 'next-intl';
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
  const ui = useTranslations('interfaceLabels');
  const [accountAddress, setAccountAddress] = useState(connection.accountAddress || '');
  const [privateKey, setPrivateKey] = useState('');
  const [vaultAddress, setVaultAddress] = useState(connection.vaultAddress || '');
  const [network, setNetwork] = useState<'mainnet' | 'testnet'>(connection.network || 'testnet');
  const [showKey, setShowKey] = useState(false);
  const socketPhase = connection.socket?.phase || (connection.configured ? ui('socketConnected') : 'disconnected');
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
    ? ui('socketConnected')
    : socketPhase === 'stopped' && connection.configured
      ? ui('socketConnecting')
      : socketPhase;
  const accountModeLabel = connection.accountMode === 'portfolio_margin'
    ? ui('portfolioMargin')
    : connection.accountMode === 'unified'
      ? ui('unified')
      : connection.accountMode === 'standard'
        ? ui('standard')
        : ui('unknown');
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}>
        <div><span className={styles.eyebrow}>{ui('exchange')}</span><h2>Hyperliquid</h2></div>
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
              ? ui('hyperliquidConnected')
              : ui('reconnectHyperliquidSocketValue', { value: socketLabel })
            : ui('connectHyperliquid')}
        >
          {busy ? ui('working') : socketLabel}
        </button>
      </div>
      <p className={styles.copy}>{ui('apiKeyPrivacy')}</p>
      <div className={styles.formGrid}>
        <label>{ui('masterAccountAddress')}<input value={accountAddress} onChange={(event) => setAccountAddress(event.target.value)} autoComplete="off" spellCheck={false} placeholder="0x…" /></label>
        <label>{ui('network')}<select value={network} onChange={(event) => setNetwork(event.target.value as 'mainnet' | 'testnet')}><option value="testnet">{ui('testnetRecommended')}</option><option value="mainnet" disabled={!mainnetEnabled}>{ui('mainnetOption')}{mainnetEnabled ? '' : ui('rolloutGated')}</option></select></label>
        <label>{ui('walletSecret')}
          <div className={styles.secretInput}><input type={showKey ? 'text' : 'password'} value={privateKey} onChange={(event) => setPrivateKey(event.target.value)} autoComplete="new-password" spellCheck={false} placeholder={connection.configured ? ui('configuredEnterToReconnect') : ui('hexKeyHint')} /><button type="button" onClick={() => setShowKey((value) => !value)}>{showKey ? ui('hide') : ui('show')}</button></div>
        </label>
        <label>{ui('vaultAddressOptional')}<input value={vaultAddress} onChange={(event) => setVaultAddress(event.target.value)} autoComplete="off" spellCheck={false} placeholder="0x…" /></label>
      </div>
      <div className={styles.buttonRow}>
        <button className={styles.primaryButton} disabled={!canSubmit} onClick={async () => {
          if (await onConnect({ accountAddress, privateKey, vaultAddress, network })) { setPrivateKey(''); setShowKey(false); }
        }}>{busy ? ui('connecting') : connection.configured ? ui('reconnect') : ui('connect')}</button>
        {connection.configured && <button className={styles.dangerButton} disabled={busy} onClick={() => void onDisconnect().then((done) => { if (done) { setPrivateKey(''); setShowKey(false); } })}>{ui('disconnect')}</button>}
      </div>
      {connection.configured && <div className={styles.metrics}>
        <span><b>{connection.balance?.free?.toFixed(2) ?? '—'}</b> {ui('freeBalance')}</span><span><b>{accountModeLabel}</b> {ui('mode')}</span><span><b>{connection.balanceSource}</b> {ui('balanceSource')}</span><span><b>{connection.positionCount}</b> {ui('positions')}</span><span><b>{connection.openOrderCount}</b> {ui('ordersLabel')}</span><span><b>{connection.supportedPairCount}</b> {ui('pairs')}</span>
      </div>}
      {connection.message && <p className={styles.error}>{connection.message}</p>}
    </section>
  );
}
