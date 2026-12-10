'use client';

import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import StoreAppRemovalList from './StoreAppRemovalList';
import { useStoreAppRemoval } from './useStoreAppRemoval';
import styles from './app-uninstall.module.css';

type UnsupportedReason = 'not-packaged' | 'unsupported-platform' | 'script-missing';

interface UninstallInfo {
  supported: boolean;
  reason?: UnsupportedReason;
  product: string;
  appPath: string | null;
  dataDir: string;
  installedApps: string[];
}

const INTENT_HEADERS = { 'Content-Type': 'application/json', 'x-cortex-app-uninstall': '1' };
const REASON_KEYS: Record<UnsupportedReason, string> = {
  'not-packaged': 'appUninstallUnsupportedNotPackaged',
  'unsupported-platform': 'appUninstallUnsupportedPlatform',
  'script-missing': 'appUninstallUnsupportedScriptMissing',
};

function isUninstallInfo(value: unknown): value is UninstallInfo {
  if (!value || typeof value !== 'object') return false;
  const info = value as Partial<UninstallInfo>;
  return typeof info.supported === 'boolean' && typeof info.product === 'string'
    && typeof info.dataDir === 'string' && Array.isArray(info.installedApps);
}

/** Settings → Uninstall: hands off to the uninstaller shipped in the data dir. */
export default function AppUninstallSection() {
  const t = useTranslations('settings');
  const [info, setInfo] = useState<UninstallInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [keepData, setKeepData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [logPath, setLogPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState<'failed' | 'cancelled' | null>(null);
  const removal = useStoreAppRemoval(info?.supported ? info.installedApps : []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/app-uninstall', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !isUninstallInfo(data)) throw new Error(typeof data.error === 'string' ? data.error : t('appUninstallLoadError'));
      setInfo(data);
      setError(null);
    } catch (cause) {
      setInfo(null);
      setError(cause instanceof Error ? cause.message : t('appUninstallLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const startScript = async () => {
    try {
      const response = await fetch('/api/app-uninstall', {
        method: 'POST', headers: INTENT_HEADERS, cache: 'no-store', body: JSON.stringify({ keepData }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.logPath !== 'string') throw new Error(typeof data.error === 'string' ? data.error : t('appUninstallError'));
      setLogPath(data.logPath);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('appUninstallError'));
      setBusy(false);
    }
  };

  // Deleting the data removes App Store apps' state, so their own uninstall
  // runs first to take down what they placed outside it (Docker stacks, native
  // apps, CLIs). Keeping the data keeps the apps.
  const start = async () => {
    setBusy(true);
    setError(null);
    setStopped(null);
    if (!keepData && removal.pendingCount > 0) {
      const result = await removal.run();
      if (result !== 'done') {
        setStopped(result);
        setBusy(false);
        return;
      }
    }
    await startScript();
  };

  const skipAndContinue = () => {
    removal.skipFailed();
    void start();
  };

  const product = info?.product ?? 'Cortex';
  const unsupported = info && !info.supported && info.reason ? t(REASON_KEYS[info.reason], { product }) : null;

  return (
    <section className={styles.section} aria-labelledby="app-uninstall-title" aria-busy={loading || busy}>
      <div className={styles.head}>
        <div>
          <div id="app-uninstall-title" className={styles.title}>{t('appUninstallTitle', { product })}</div>
          <div className={styles.note}>{t('appUninstallNote')}</div>
        </div>
        {!confirming && !logPath && (
          <button type="button" className={styles.secondary} disabled={loading || !info?.supported} onClick={() => setConfirming(true)}>
            {loading ? <LoaderCircle size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
            {t('appUninstallAction')}
          </button>
        )}
      </div>

      {unsupported && <div className={styles.status}>{unsupported}</div>}

      {confirming && info?.supported && !logPath && (
        <div className={styles.panel}>
          <label className={styles.choice}>
            <input type="checkbox" checked={keepData} disabled={busy} onChange={(event) => { setKeepData(event.target.checked); setStopped(null); }} />
            <span>
              {t('appUninstallKeepData')}
              <span className={styles.choiceHint}>{t('appUninstallKeepDataHint')}</span>
            </span>
          </label>
          {!keepData && <div className={styles.error}>{t('appUninstallDataWarning')}</div>}
          {info.installedApps.length > 0 && keepData && <div className={styles.warning}>{t('appUninstallAppsKept')}</div>}
          {!keepData && removal.rows && removal.rows.some((row) => row.route !== 'none') && (
            <>
              <div className={styles.warning}>{t('appUninstallAppsRemoveFirst')}</div>
              <StoreAppRemovalList rows={removal.rows.filter((row) => row.route !== 'none')} />
            </>
          )}
          {stopped === 'failed' && <div className={styles.error} role="alert">{t('appUninstallAppsFailed', { product })}</div>}
          {stopped === 'cancelled' && <div className={styles.status} role="status">{t('appUninstallAppsCancelled', { product })}</div>}
          <div className={styles.warning}>{t('appUninstallKeptNote')}</div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setConfirming(false); setKeepData(true); setStopped(null); }}>
              {t('appUninstallCancel')}
            </button>
            {stopped === 'failed' && (
              <button type="button" className={styles.secondary} disabled={busy} onClick={skipAndContinue}>
                {t('appUninstallSkipContinue')}
              </button>
            )}
            <button type="button" className={styles.danger} disabled={busy || (!keepData && !removal.ready)} onClick={() => void start()}>
              {busy
                ? (!keepData && removal.pendingCount > 0 ? t('appUninstallRemovingApps') : t('appUninstallStarting'))
                : stopped === 'failed'
                  ? t('appUninstallRetry')
                  : keepData ? t('appUninstallConfirm') : t('appUninstallConfirmDelete')}
            </button>
          </div>
        </div>
      )}

      {logPath && <div className={styles.status} role="status">{t('appUninstallStarted', { product, logPath })}</div>}
      {error && <div className={styles.error} role="alert">{error}</div>}
    </section>
  );
}
