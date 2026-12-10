'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './ads-settings.module.css';
import { AdsSettingsCollection } from './AdsSettingsCollection';
import { type AdItem, type AdKind, type AdsSettingsResponse, type ExplorerAd, type WalletAd } from './types';

const same = (left: AdItem[], right: AdItem[]) => JSON.stringify(left) === JSON.stringify(right);
const serialize = (kind: AdKind, ads: AdItem[]) => ads.map((ad) => kind === 'explorer' ? {
  name: 'name' in ad ? ad.name : '',
  type: 'type' in ad ? ad.type : '',
  description: ad.description,
  logoUri: ad.logoUri,
  redirectUrl: ad.redirectUrl,
} : {
  description: ad.description,
  logoUri: ad.logoUri,
  redirectUrl: ad.redirectUrl,
});

export function AdsSettingsManager({ app, appLabel }: { app: string; appLabel: string }) {
  const loadRunRef = useRef(0);
  const [walletAds, setWalletAds] = useState<WalletAd[]>([]);
  const [explorerAds, setExplorerAds] = useState<ExplorerAd[]>([]);
  const [savedWalletAds, setSavedWalletAds] = useState<WalletAd[]>([]);
  const [savedExplorerAds, setSavedExplorerAds] = useState<ExplorerAd[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<AdKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const runId = ++loadRunRef.current;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/ads', { cache: 'no-store', credentials: 'same-origin' });
      const payload = await response.json().catch(() => ({})) as AdsSettingsResponse;
      if (!response.ok || !payload.ok || payload.app !== app || !payload.walletAds || !payload.explorerAds) {
        throw new Error(payload.error || 'Could not load advertising settings.');
      }
      if (loadRunRef.current !== runId) return;
      setWalletAds(payload.walletAds);
      setSavedWalletAds(payload.walletAds);
      setExplorerAds(payload.explorerAds);
      setSavedExplorerAds(payload.explorerAds);
    } catch (loadError) {
      if (loadRunRef.current === runId) setError(loadError instanceof Error ? loadError.message : 'Could not load advertising settings.');
    } finally {
      if (loadRunRef.current === runId) setLoading(false);
    }
  }, [app]);

  useEffect(() => {
    void load();
    return () => { loadRunRef.current += 1; };
  }, [load]);

  const save = async (kind: AdKind) => {
    setSaving(kind);
    setError(null);
    setNotice(null);
    const current = kind === 'wallet' ? walletAds : explorerAds;
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/ads', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ kind, ads: serialize(kind, current) }),
      });
      const payload = await response.json().catch(() => ({})) as AdsSettingsResponse;
      if (!response.ok || !payload.ok || payload.app !== app || payload.kind !== kind || !payload.ads) {
        throw new Error(payload.error || 'Could not save advertising settings.');
      }
      if (kind === 'wallet') {
        const next = payload.ads as WalletAd[];
        setWalletAds(next);
        setSavedWalletAds(next);
      } else {
        const next = payload.ads as ExplorerAd[];
        setExplorerAds(next);
        setSavedExplorerAds(next);
      }
      setNotice(`${appLabel} ${kind === 'wallet' ? 'wallet' : 'explorer'} ads saved.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save advertising settings.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className={styles.manager} aria-labelledby="ads-settings-title">
      <div className={styles.managerHead}>
        <div><span>Mobile parity · {appLabel}</span><h2 id="ads-settings-title">Advertising settings</h2><p>Manage the same ordered wallet and explorer placements used by the mobile app.</p></div>
        <button type="button" className={styles.reloadButton} disabled={loading || saving !== null} onClick={() => void load()}>Reload</button>
      </div>
      {loading ? <div className={styles.loading} role="status">Loading {appLabel} advertising settings…</div> : (
        <div className={styles.collections}>
          <AdsSettingsCollection kind="wallet" title="Wallet Ads" description="Promotions shown in wallet surfaces." ads={walletAds} dirty={!same(walletAds, savedWalletAds)} busy={saving !== null} onChange={(ads) => setWalletAds(ads as WalletAd[])} onSave={() => void save('wallet')} />
          <AdsSettingsCollection kind="explorer" title="Explorer Ads" description="Named placements shown in the explorer." ads={explorerAds} dirty={!same(explorerAds, savedExplorerAds)} busy={saving !== null} onChange={(ads) => setExplorerAds(ads as ExplorerAd[])} onSave={() => void save('explorer')} />
        </div>
      )}
      {notice ? <div className={styles.success} role="status">{notice}</div> : null}
      {error ? <div className={styles.error} role="alert">{error}</div> : null}
    </section>
  );
}
