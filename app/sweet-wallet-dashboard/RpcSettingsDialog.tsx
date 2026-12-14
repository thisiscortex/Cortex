'use client';

import { useEffect, useRef } from 'react';
import styles from './sweet-wallet-dashboard.module.css';
import dialog from './RpcSettingsDialog.module.css';
import { AlchemyConnectCard } from './AlchemyConnectCard';
import type { SweetDashboardConfig as Config } from '@/lib/sweet-wallet-dashboard/config-sync';

/**
 * Settings as a popup over the dashboard. Closing it (×, Esc, or a click on the
 * backdrop) never stops a running Alchemy connection: the card keeps its state
 * in the desktop app and the dashboard banner shows the same progress.
 */
export function RpcSettingsDialog({
  config, draft, rpcJson, notice, saving,
  onDraft, onRpcJson, onSave, onClose, onAlchemyChanged,
}: {
  config: Config | null;
  draft: Partial<Config>;
  rpcJson: string;
  notice: string | null;
  saving: boolean;
  onDraft: (next: Partial<Config>) => void;
  onRpcJson: (next: string) => void;
  onSave: () => void;
  onClose: () => void;
  onAlchemyChanged: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);

  return (
    <div className={dialog.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={dialog.dialog} role="dialog" aria-modal="true" aria-labelledby="rpc-settings-title">
        <header className={dialog.head}>
          <div>
            <span className={styles.sectionKicker}>Network settings</span>
            <h2 id="rpc-settings-title">RPC overrides</h2>
            <p>Optional endpoints for teams that manage their own infrastructure. Blank fields use the managed defaults from your connected Alchemy account.</p>
          </div>
          <button ref={closeRef} type="button" className={dialog.close} onClick={onClose} aria-label="Close settings">×</button>
        </header>
        <div className={dialog.body}>
          {notice ? <div className={styles.configNotice} role="status">{notice}</div> : null}
          <AlchemyConnectCard onChanged={onAlchemyChanged} />
          <div className={styles.formGrid}>
            <label className={styles.wide}><span>Solana RPC override</span><input value={draft.solanaRpcUrl || ''} placeholder="Managed Alchemy default" onChange={(event) => onDraft({ ...draft, solanaRpcUrl: event.target.value })} /></label>
            <label className={styles.wide}><span>EVM RPC overrides by chain id</span><textarea rows={6} value={rpcJson} placeholder="{}" onChange={(event) => onRpcJson(event.target.value)} /></label>
          </div>
        </div>
        <footer className={dialog.foot}>
          <span>Managed chain ids: {config?.managedRpc.evmChainIds.join(', ') || '1, 10, 56, 137, 8453, 42161, 43114'}. Credentials stay host-only.</span>
          <div>
            <button type="button" className={styles.secondary} onClick={onClose}>Cancel</button>
            <button type="button" className={styles.primary} disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save RPC overrides'}</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
