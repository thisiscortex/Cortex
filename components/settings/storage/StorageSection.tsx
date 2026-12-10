'use client';

import { useCallback, useEffect, useState } from 'react';
import { Cpu, Globe, Loader2, Package, RefreshCw, Trash2 } from 'lucide-react';
import { providerMark } from '@/components/session-workspace/providerInfo';
import { useLocale, useTranslations } from 'next-intl';
import { isCleanupProvider, type ProviderUsage, type StorageUsage } from '@/lib/storage/types';
import { canClearCache, clearCacheAndRestart, listStorageFolders, type StorageFolderId, type StorageFolderList } from './bridge';
import { formatBytes } from './format';
import OpenFolderMenu from './OpenFolderMenu';
import StorageBreakdown, { type StorageSegment } from './StorageBreakdown';
import ModelsPanel from '@/components/models/ModelsPanel';
import ProviderStorageRow from './ProviderStorageRow';
import RuntimeAppsPanel from './RuntimeAppsPanel';
import SessionCleanupPanel from './SessionCleanupPanel';
import StorageRow from './StorageRow';
import TempFilesPanel from './TempFilesPanel';
import { useSessionCleanup } from './useSessionCleanup';
import { useStorageUsage } from './useStorageUsage';
import styles from './storage.module.css';

type Translate = ReturnType<typeof useTranslations>;

/**
 * Only what Cortex can free is counted and shown: sessions, models, installed apps
 * and the web cache. The temp folders are measured but deliberately left out of the
 * total and the bar: they are the system's scratch space, mostly already dead, and
 * counting tens of gigabytes of it would read as Cortex's own footprint.
 */
function totals(usage: StorageUsage) {
  const code = usage.code ? usage.code.transcriptsBytes + usage.code.recordsBytes : 0;
  const codex = usage.codex ? usage.codex.sessionsBytes : 0;
  const others = cleanableProviders(usage).reduce((sum, p) => sum + p.sessionsBytes, 0);
  const models = usage.models ? usage.models.hfBytes + usage.models.ollamaBytes + usage.models.otherBytes : 0;
  const runtime = usage.runtime.appsBytes;
  const app = usage.app ? usage.app.webCacheBytes : 0;
  const temp = usage.temp ? usage.temp.bytes : 0;
  return { code, codex, others, models, runtime, app, temp, all: code + codex + others + models + runtime + app };
}

/** Providers whose sessions Cortex can delete and that have some; the rest has nothing to offer here. */
function cleanableProviders(usage: StorageUsage): ProviderUsage[] {
  return (usage.providers ?? []).filter((p) => isCleanupProvider(p.provider) && p.sessionCount > 0);
}

function codeSegments(usage: StorageUsage, t: Translate): StorageSegment[] {
  const code = usage.code;
  return [
    { id: 'transcripts', label: t('storageDetailTranscripts'), bytes: code?.transcriptsBytes ?? 0, tone: 'code' },
    { id: 'records', label: t('storageDetailRecords'), bytes: code?.recordsBytes ?? 0, tone: 'extra' },
  ];
}

function modelSegments(usage: StorageUsage, t: Translate): StorageSegment[] {
  return [
    { id: 'hf', label: t('storageDetailModelsHf'), bytes: usage.models?.hfBytes ?? 0, tone: 'runtime' },
    { id: 'ollama', label: t('storageDetailModelsOllama'), bytes: usage.models?.ollamaBytes ?? 0, tone: 'extra' },
    { id: 'other', label: t('storageDetailModelsOther'), bytes: usage.models?.otherBytes ?? 0, tone: 'other' },
  ];
}

/** Settings > Storage: what Cortex keeps on this computer, laid out like Claude Desktop's panel. */
export default function StorageSection() {
  const t = useTranslations('settings');
  const locale = useLocale();
  const { state, refresh } = useStorageUsage();
  const cleanup = useSessionCleanup('claude', refresh);
  const codexCleanup = useSessionCleanup('codex', refresh);
  const tempCleanup = useSessionCleanup('temp', refresh);
  const [folders, setFolders] = useState<StorageFolderList>({ ids: [] });
  const [clearable, setClearable] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // The bridge only exists after hydration, so read it in an effect.
  useEffect(() => {
    setClearable(canClearCache());
    let live = true;
    void listStorageFolders().then((found) => { if (live) setFolders(found); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const onClear = useCallback(async () => {
    setClearFailed(false);
    const result = await clearCacheAndRestart({
      message: t('storageClearTitle'),
      detail: t('storageClearDetail'),
      confirm: t('storageClearConfirm'),
      cancel: t('storageCancel'),
    });
    if (!result.ok && result.reason !== 'cancelled') setClearFailed(true);
    else if (result.ok) void refresh();
  }, [refresh, t]);

  /** Open folder for one row: only the folders that exist on this computer. */
  const openFolder = (ids: StorageFolderId[]) => (
    <OpenFolderMenu folders={ids.filter((id) => folders.ids.includes(id))} stateName={folders.stateName} />
  );

  const usage = state.usage;
  if (!usage) {
    return (
      <section className={styles.panel} aria-busy={state.status === 'loading'}>
        <p className={styles.intro}>{state.status === 'error' ? t('storageError') : t('storageLoading')}</p>
        {state.status === 'error' && (
          <button type="button" className={styles.secondaryButton} onClick={refresh}>{t('storageRetry')}</button>
        )}
      </section>
    );
  }

  const sum = totals(usage);
  const minutes = Math.floor(Math.max(0, now - usage.computedAt) / 60_000);
  const checked = minutes < 1 ? t('storageCheckedNow') : t('storageCheckedAgo', { minutes });
  const segments: StorageSegment[] = [
    ...(sum.runtime > 0 ? [{ id: 'runtime', label: t('storageGroupRuntime'), bytes: sum.runtime, tone: 'runtime' as const }] : []),
    ...(usage.models ? [{ id: 'models', label: t('storageGroupModels'), bytes: sum.models, tone: 'models' as const }] : []),
    ...(usage.app ? [{ id: 'app', label: t('storageGroupApp'), bytes: sum.app, tone: 'cache' as const }] : []),
    ...(usage.code ? [{ id: 'code', label: t('storageGroupCode'), bytes: sum.code, tone: 'code' as const }] : []),
    ...(usage.codex ? [{ id: 'codex', label: t('storageGroupCodex'), bytes: sum.codex, tone: 'codex' as const }] : []),
    ...(cleanableProviders(usage).length > 0 ? [{ id: 'providers', label: t('storageGroupProviders'), bytes: sum.others, tone: 'providers' as const }] : []),
  ];
  const shareOf = (bytes: number) => (sum.all > 0 ? bytes / sum.all : 0);

  return (
    <section className={styles.panel} aria-busy={state.refreshing}>
      <p className={styles.intro}>{t('storageIntro')}</p>

      <div className={styles.rowHead}>
        <div>
          <h3 className={styles.rowTitle}>{t('storageDiskUsed')}</h3>
          <p className={styles.rowDescription} role="status">
            {state.refreshing ? (
              <span className={styles.refreshing}>
                <Loader2 size={14} aria-hidden="true" className={styles.spinner} />
                {t('storageRefreshing')}
              </span>
            ) : checked}
            {!state.refreshing && usage.incomplete ? ` ${t('storageIncomplete')}` : ''}
          </p>
        </div>
        <span className={styles.rowSize}>{formatBytes(sum.all, locale)}</span>
      </div>
      <div className={styles.refreshTrack} data-active={state.refreshing || undefined} aria-hidden="true" />
      <StorageBreakdown segments={segments} barLabel={t('storageDiskUsed')} locale={locale} />

      {usage.runtime.apps && usage.runtime.apps.length > 0 && (
        <StorageRow
          label={t('storageGroupRuntime')}
          description={t('storageRuntimeDescription', { count: usage.runtime.apps.length })}
          size={formatBytes(sum.runtime, locale)}
          icon={Package}
          tone="runtime"
          share={shareOf(sum.runtime)}
          detailsLabel={t('storageDetails')}
          actions={openFolder(['appstore', 'state'])}
        >
          <RuntimeAppsPanel apps={usage.runtime.apps} onChanged={refresh} />
        </StorageRow>
      )}

      {usage.models && (
        <StorageRow
          label={t('storageGroupModels')}
          description={t('storageModelsDescription', { count: usage.models.modelCount })}
          size={formatBytes(sum.models, locale)}
          icon={Cpu}
          tone="models"
          share={shareOf(sum.models)}
          detailsLabel={t('storageDetails')}
          actions={openFolder(['modelsHf', 'modelsOllama'])}
        >
          <StorageBreakdown segments={modelSegments(usage, t)} barLabel={t('storageGroupModels')} locale={locale} compact />
          <ModelsPanel onChanged={refresh} />
        </StorageRow>
      )}

      {usage.app && (
        <StorageRow
          label={t('storageGroupApp')}
          description={t('storageAppDescription')}
          size={formatBytes(sum.app, locale)}
          icon={Globe}
          tone="cache"
          share={shareOf(sum.app)}
          detailsLabel={t('storageDetails')}
          actions={openFolder(['cortex'])}
        >
          {clearable && (
            <div className={styles.cleanupActions}>
              <button type="button" className={styles.secondaryButton} onClick={onClear}>{t('storageClearAction')}</button>
            </div>
          )}
          {clearFailed && <p className={styles.warn} role="alert">{t('storageClearFailed')}</p>}
        </StorageRow>
      )}

      {usage.code && (
        <StorageRow
          label={t('storageGroupCode')}
          description={t('storageCodeDescription', { count: usage.code.sessionCount })}
          size={formatBytes(sum.code, locale)}
          mark={providerMark('claude')}
          tone="code"
          share={shareOf(sum.code)}
          detailsLabel={t('storageDetails')}
          actions={openFolder(['claude', 'claudeDesktop'])}
        >
          <StorageBreakdown segments={codeSegments(usage, t)} barLabel={t('storageGroupCode')} locale={locale} compact />
          <SessionCleanupPanel
            provider="claude"
            state={cleanup.state}
            onPreview={cleanup.preview}
            onRun={() => { if (cleanup.state.phase === 'preview') void cleanup.run(cleanup.state.preview); }}
            onClose={cleanup.close}
          />
        </StorageRow>
      )}

      {usage.codex && (
        <StorageRow
          label={t('storageGroupCodex')}
          description={t('storageCodexDescription', { count: usage.codex.sessionCount })}
          size={formatBytes(sum.codex, locale)}
          mark={providerMark('codex')}
          tone="codex"
          share={shareOf(sum.codex)}
          detailsLabel={t('storageDetails')}
          actions={openFolder(['codex', 'codexDesktop'])}
        >
          <SessionCleanupPanel
            provider="codex"
            state={codexCleanup.state}
            onPreview={codexCleanup.preview}
            onRun={() => { if (codexCleanup.state.phase === 'preview') void codexCleanup.run(codexCleanup.state.preview); }}
            onClose={codexCleanup.close}
          />
        </StorageRow>
      )}

      {cleanableProviders(usage).map((provider) => (
        <ProviderStorageRow key={provider.provider} usage={provider} onFinished={refresh} share={shareOf(provider.sessionsBytes)} actions={openFolder([provider.provider as StorageFolderId])} />
      ))}

      {usage.temp && (
        <StorageRow
          label={t('storageGroupOther')}
          description={`${t('storageTempDescription', { count: usage.temp.entryCount })} ${t('storageNotCounted')}`}
          size={formatBytes(sum.temp, locale)}
          icon={Trash2}
          tone="other"
          /* No share bar: this group is outside the total, so a slice of it would lie. */
          detailsLabel={t('storageDetails')}
          actions={openFolder(['temp'])}
        >
          <TempFilesPanel
            state={tempCleanup.state}
            onPreview={tempCleanup.preview}
            onRun={() => { if (tempCleanup.state.phase === 'preview') void tempCleanup.run(tempCleanup.state.preview); }}
            onClose={tempCleanup.close}
          />
        </StorageRow>
      )}

      <div className={styles.footer}>
        <button type="button" className={styles.secondaryButton} onClick={refresh} disabled={state.refreshing}>
          <RefreshCw size={16} aria-hidden="true" className={state.refreshing ? styles.spinner : undefined} />{t('storageRefresh')}
        </button>
      </div>
    </section>
  );
}
