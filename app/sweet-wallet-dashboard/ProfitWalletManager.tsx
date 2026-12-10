'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './sweet-wallet-dashboard.module.css';

type ProfitWallets = {
  evmAddress: string;
  solAddress: string;
  suiAddress: string;
};
type ProfitWalletField = keyof ProfitWallets;

type ProfitWalletResponse = {
  ok?: boolean;
  app?: string;
  wallets?: ProfitWallets;
  error?: string;
};

const EMPTY_WALLETS: ProfitWallets = { evmAddress: '', solAddress: '', suiAddress: '' };

export function ProfitWalletManager({
  app,
  appLabel,
  onSaved,
}: {
  app: string;
  appLabel: string;
  onSaved: () => void;
}) {
  const loadRunRef = useRef(0);
  const evmInputRef = useRef<HTMLInputElement>(null);
  const solInputRef = useRef<HTMLInputElement>(null);
  const suiInputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<ProfitWallets>(EMPTY_WALLETS);
  const [editingField, setEditingField] = useState<ProfitWalletField | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const runId = ++loadRunRef.current;
    setLoading(true);
    setEditingField(null);
    setError(null);
    setSaved(false);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/profit-wallets', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const payload = await response.json().catch(() => ({})) as ProfitWalletResponse;
      if (!response.ok || !payload.ok || !payload.wallets || payload.app !== app) {
        throw new Error(payload.error || 'Could not load this app’s profit wallets.');
      }
      if (loadRunRef.current === runId) setDraft(payload.wallets);
    } catch (loadError) {
      if (loadRunRef.current === runId) {
        setError(loadError instanceof Error ? loadError.message : 'Could not load profit wallets.');
      }
    } finally {
      if (loadRunRef.current === runId) setLoading(false);
    }
  }, [app]);

  useEffect(() => {
    void load();
    return () => { loadRunRef.current += 1; };
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/profit-wallets', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(draft),
      });
      const payload = await response.json().catch(() => ({})) as ProfitWalletResponse;
      if (!response.ok || !payload.ok || !payload.wallets || payload.app !== app) {
        throw new Error(payload.error || 'Could not save this app’s profit wallets.');
      }
      setDraft(payload.wallets);
      setEditingField(null);
      setSaved(true);
      onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save profit wallets.');
    } finally {
      setSaving(false);
    }
  };

  const beginEditing = (field: ProfitWalletField) => {
    setEditingField(field);
    window.requestAnimationFrame(() => {
      const input = field === 'evmAddress'
        ? evmInputRef.current
        : field === 'solAddress'
          ? solInputRef.current
          : suiInputRef.current;
      input?.focus();
      input?.select();
    });
  };

  return (
    <section className={styles.profitWalletPanel} aria-labelledby="profit-wallet-title">
      <div className={styles.sectionHead}>
        <div>
          <span className={styles.sectionKicker}>Fee destinations · {appLabel}</span>
          <h2 id="profit-wallet-title">Profit wallets</h2>
          <p>Update the public addresses that receive future referral and provider fees for this app only.</p>
        </div>
        <small>Switching app tabs loads that app’s own addresses.</small>
      </div>
      {loading ? (
        <div className={styles.profitWalletLoading} role="status">Loading {appLabel} profit wallets…</div>
      ) : (
        <div className={styles.profitWalletGrid}>
          <div className={styles.profitWalletField}>
            <span className={styles.profitWalletFieldHead}>
              <span>EVM profit wallet</span>
              <button type="button" className={styles.profitWalletEdit} onClick={() => editingField === 'evmAddress' ? setEditingField(null) : beginEditing('evmAddress')}>
                {editingField === 'evmAddress' ? 'Done' : 'Edit'}
              </button>
            </span>
            {editingField === 'evmAddress' ? (
              <input
                ref={evmInputRef}
                autoFocus
                aria-label="Edit EVM profit wallet"
                autoComplete="off"
                spellCheck={false}
                value={draft.evmAddress}
                placeholder="0x…"
                onKeyDown={(event) => { if (event.key === 'Enter') setEditingField(null); }}
                onChange={(event) => { setDraft({ ...draft, evmAddress: event.target.value }); setSaved(false); }}
              />
            ) : <div className={styles.profitWalletValue} title={draft.evmAddress}>{draft.evmAddress || 'Not configured'}</div>}
            <small>Relay, ParaSwap, and Hyperliquid fee destination.</small>
          </div>
          <div className={styles.profitWalletField}>
            <span className={styles.profitWalletFieldHead}>
              <span>Solana profit wallet</span>
              <button type="button" className={styles.profitWalletEdit} onClick={() => editingField === 'solAddress' ? setEditingField(null) : beginEditing('solAddress')}>
                {editingField === 'solAddress' ? 'Done' : 'Edit'}
              </button>
            </span>
            {editingField === 'solAddress' ? (
              <input
                ref={solInputRef}
                autoFocus
                aria-label="Edit Solana profit wallet"
                autoComplete="off"
                spellCheck={false}
                value={draft.solAddress}
                placeholder="Base58 public address"
                onKeyDown={(event) => { if (event.key === 'Enter') setEditingField(null); }}
                onChange={(event) => { setDraft({ ...draft, solAddress: event.target.value }); setSaved(false); }}
              />
            ) : <div className={styles.profitWalletValue} title={draft.solAddress}>{draft.solAddress || 'Not configured'}</div>}
            <small>Jupiter and deBridge fee destination.</small>
          </div>
          <div className={styles.profitWalletField}>
            <span className={styles.profitWalletFieldHead}>
              <span>SUI profit wallet</span>
              <button type="button" className={styles.profitWalletEdit} onClick={() => editingField === 'suiAddress' ? setEditingField(null) : beginEditing('suiAddress')}>
                {editingField === 'suiAddress' ? 'Done' : 'Edit'}
              </button>
            </span>
            {editingField === 'suiAddress' ? (
              <input
                ref={suiInputRef}
                autoFocus
                aria-label="Edit SUI profit wallet"
                autoComplete="off"
                spellCheck={false}
                value={draft.suiAddress}
                placeholder="0x…"
                onKeyDown={(event) => { if (event.key === 'Enter') setEditingField(null); }}
                onChange={(event) => { setDraft({ ...draft, suiAddress: event.target.value }); setSaved(false); }}
              />
            ) : <div className={styles.profitWalletValue} title={draft.suiAddress}>{draft.suiAddress || 'Not configured'}</div>}
            <small>Sweet Factory and SUI fee destination.</small>
          </div>
        </div>
      )}
      <div className={styles.profitWalletActions}>
        <span>Public addresses only. No seed phrase, private key, signature, claim, or transaction is accepted.</span>
        <div>
          <button type="button" className={styles.secondary} disabled={loading || saving} onClick={() => void load()}>Reload</button>
          <button type="button" className={styles.primary} disabled={loading || saving} onClick={() => void save()}>{saving ? 'Saving…' : `Save ${appLabel} wallets`}</button>
        </div>
      </div>
      {saved ? <div className={styles.profitWalletSuccess} role="status">{appLabel} profit wallets saved.</div> : null}
      {error ? <div className={styles.profitWalletError} role="alert">{error}</div> : null}
    </section>
  );
}
