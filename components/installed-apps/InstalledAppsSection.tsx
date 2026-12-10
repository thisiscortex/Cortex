'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppWindow, LoaderCircle, MessageSquareText, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { InstalledAppPermissionLevel, InstalledAppPrivilegedAction, InstalledAppRecord } from '@/lib/installed-apps/types';
import { installedAppsBridge } from './bridge';
import type { InstalledAppListItem } from './types';
import styles from './installed-apps.module.css';
import InstalledAppIconPreview from './InstalledAppIconPreview';

/** How the app runs: its own native build, or the web version inside Cortex. */
function runtimeLabel(app: InstalledAppRecord): string {
  return app.runtime?.kind === 'tauri' ? 'Tauri' : app.runtime?.kind === 'electron' ? 'Electron' : 'Web';
}

export default function InstalledAppsSection({ onConversationOpened }: { onConversationOpened?: () => void }) {
  const t = useTranslations('installedApps');
  const [apps, setApps] = useState<InstalledAppListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [updates, setUpdates] = useState<Record<string, boolean>>({});
  const refresh = useCallback(async () => {
    const bridge = installedAppsBridge();
    if (!bridge) { setError(t('desktopOnly')); setLoading(false); return; }
    setError('');
    try {
      const next = (await bridge.list()).apps;
      setApps(next);
      const checks = await Promise.all(next.map(async (app) => {
        try { return [app.id, (await bridge.checkUpdate(app.id)).updateAvailable] as const; }
        catch { return [app.id, false] as const; }
      }));
      setUpdates(Object.fromEntries(checks));
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('loadFailed')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const act = async (id: string, action: 'open' | 'source' | 'update') => {
    const bridge = installedAppsBridge();
    if (!bridge) return;
    setBusy(`${id}:${action}`); setError('');
    try {
      if (action === 'open') await bridge.open(id);
      if (action === 'source') { await bridge.openSourceConversation(id); onConversationOpened?.(); }
      if (action === 'update') await bridge.update(id);
      if (action === 'update') await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('actionFailed')); }
    finally { setBusy(''); }
  };

  const setGrant = async (app: InstalledAppRecord, level: InstalledAppPermissionLevel, actions = app.grant.noPromptActions) => {
    const bridge = installedAppsBridge();
    if (!bridge) return;
    setBusy(`${app.id}:grant`); setError('');
    try {
      const result = await bridge.setGrant({ id: app.id, level, noPromptActions: actions });
      if (!result.cancelled) await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('grantFailed')); }
    finally { setBusy(''); }
  };

  const toggleRemembered = (app: InstalledAppRecord, action: InstalledAppPrivilegedAction, enabled: boolean) => {
    const actions = new Set(app.grant.noPromptActions);
    if (enabled) actions.add(action); else actions.delete(action);
    void setGrant(app, 3, [...actions]);
  };

  return <section className={styles.settingsSection}>
    <div className={styles.settingsIntro}>
      <div><strong>{t('heading')}</strong><p>{t('intro')}</p></div>
      <button type="button" className={styles.iconButton} onClick={() => void refresh()} aria-label={t('refresh')}><RefreshCw size={15} /></button>
    </div>
    {loading ? <p className={styles.settingsStatus}><LoaderCircle className={styles.spinner} size={15} /> {t('loading')}</p> : null}
    {!loading && !apps.length ? <p className={styles.settingsStatus}>{t('empty')}</p> : null}
    <div className={styles.appList}>{apps.map((app) => <article className={styles.appRow} key={app.id}>
      <InstalledAppIconPreview icon={app.icon} className={styles.smallIcon} />
      <div className={styles.appDetails}><strong>{app.title}<em className={styles.revisionBadge}>v{app.revision}</em><em className={styles.revisionBadge}>{runtimeLabel(app)}</em>{updates[app.id] ? <em className={styles.updateBadge}>{t('updateAvailable')}</em> : null}</strong><span>{app.source.provider} · {app.source.origin}</span>{app.externalOrigins.length ? <small>{t('origins', { count: app.externalOrigins.length })}</small> : null}<label className={styles.levelPicker}>{t('level')} <select value={app.grant.level} disabled={!!busy} onChange={(event) => void setGrant(app, Number(event.target.value) as InstalledAppPermissionLevel)}><option value={1}>{t('level1')}</option><option value={2}>{t('level2')}</option><option value={3} disabled={app.source.origin !== 'authored'}>{t('level3')}</option></select></label>{app.grant.level === 3 ? <div className={styles.rememberActions}>{(['files.read', 'files.write', 'files.delete', 'process.run'] as InstalledAppPrivilegedAction[]).map((action) => <label key={action}><input type="checkbox" checked={app.grant.noPromptActions.includes(action)} disabled={!!busy} onChange={(event) => toggleRemembered(app, action, event.target.checked)} /> {t('dontAsk', { action })}</label>)}</div> : null}</div>
      <div className={styles.rowActions}>
        <button type="button" onClick={() => void act(app.id, 'open')} disabled={!!busy}><AppWindow size={13} /> {t('open')}</button>
        {app.sourceConversationAvailable ? <button type="button" onClick={() => void act(app.id, 'source')} disabled={!!busy}><MessageSquareText size={13} /> {t('openConversation')}</button> : null}
        {updates[app.id] ? <button type="button" onClick={() => void act(app.id, 'update')} disabled={!!busy}><RefreshCw className={busy === `${app.id}:update` ? styles.spinner : ''} size={13} /> {t('update')}</button> : null}
      </div>
    </article>)}</div>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </section>;
}
