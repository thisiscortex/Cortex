'use client';

import { useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { AppWindow, LoaderCircle, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isInstalledAppSupportedProvider } from '@/lib/installed-apps/types';
import { AppOverlay } from '../NativeViewOcclusion';
import { installedAppsBridge } from './bridge';
import { InstalledAppSourceContext } from './InstalledAppSourceContext';
import type { InstalledAppInspection, InstalledAppSourceContextValue } from './types';
import { useInstallAsAppState } from './useInstallAsAppState';
import InstallAppIdentityFields from './InstallAppIdentityFields';
import { InstallAppBlockers, InstallAppNotices, InstallAppOrigins } from './InstallAppNotices';
import InstallAppError, { askAgentFixPrompt } from './InstallAppError';
import NativeSetupSteps from './NativeSetupSteps';
import styles from './installed-apps.module.css';
import dialog from './install-as-app-dialog.module.css';

type T = ReturnType<typeof useTranslations>;

function runtimeChip(inspection: InstalledAppInspection, t: T): string {
  const target = inspection.runtimeDecision.targetRuntime;
  if (target === 'electron') return 'Electron';
  if (target === 'tauri') return 'Tauri';
  if (inspection.snapshot.mode === 'hosted-project') return t('chip.webProject');
  return inspection.project.kind === 'simple-html' ? t('chip.simpleApp') : t('chip.webProject');
}

/** One plain sentence on how a hosted app will run. */
function hostedSummary(inspection: InstalledAppInspection, t: T): string {
  return inspection.snapshot.mode === 'hosted-project'
    ? t('hostedSummaryFiles', { name: inspection.project.projectName, count: inspection.snapshot.fileCount })
    : t('hostedSummary', { name: inspection.project.projectName });
}

export default function InstallAsAppButton({ path, compact = false, iconOnly = false, label, onChanged, onAskAgent, sourceOverride, trigger }: {
  path: string;
  /** Sends a message to the session that wrote the app; absent outside it. */
  onAskAgent?: ((text: string) => void) | null;
  compact?: boolean;
  iconOnly?: boolean;
  label?: string;
  onChanged?: () => void;
  sourceOverride?: InstalledAppSourceContextValue;
  trigger?: (props: { open: () => void; disabled: boolean; title: string; running: boolean; failed: boolean }) => ReactNode;
}) {
  const t = useTranslations('installApp');
  const contextSource = useContext(InstalledAppSourceContext);
  const source = sourceOverride ?? contextSource;
  const supported = !!source && isInstalledAppSupportedProvider(source.provider);
  const [open, setOpen] = useState(false);
  const state = useInstallAsAppState({ open, path, source, onChanged });
  const { inspection, busy, installedId } = state;
  const buttonLabel = label ?? t('button');
  // A native step keeps running after the dialog closes; reopening shows it.
  const close = () => { if (state.action !== 'install' && state.action !== 'icon') setOpen(false); };

  // A native step or chained run that goes on after the dialog closes.
  const nativeRunning = state.chaining || (!!state.action && state.action !== 'inspect' && state.action !== 'icon');
  const disabledTitle = !source
    ? t('unavailableHere')
    : !supported ? t('unsupportedProvider', { provider: source.provider }) : `${buttonLabel} · ${path}`;
  const nativeTarget = inspection?.runtimeDecision.targetRuntime === 'electron' || inspection?.runtimeDecision.targetRuntime === 'tauri';
  const updating = !!state.updateAppId || !!inspection?.updateAvailable;
  const installLabel = state.action === 'install' ? t(updating ? 'updating' : 'installing')
    : nativeTarget ? t(updating ? 'updateWeb' : 'installWeb')
      : t(updating ? 'updateApp' : 'installApp');
  // A native app whose native build is not installed yet still opens as its web version.
  const webOnly = nativeTarget && !installedId && !!inspection?.installedAppId && !inspection.updateAvailable && !state.identityChanged;

  const defaultTrigger = <button
      type="button"
      className={`${styles.installButton}${compact ? ` ${styles.compact}` : ''}${iconOnly ? ` ${styles.iconOnly}` : ''}`}
      data-miniapp-install-button={iconOnly || undefined}
      disabled={!supported}
      title={disabledTitle}
      aria-label={disabledTitle}
      onClick={() => setOpen(true)}
    >
      <AppWindow size={12} aria-hidden="true" /><span>{buttonLabel}</span>
    </button>;

  return <>
    {trigger ? trigger({ open: () => setOpen(true), disabled: !supported, title: disabledTitle, running: nativeRunning, failed: state.unseenError && !open }) : defaultTrigger}
    {open ? createPortal(<AppOverlay className={styles.overlay} onClick={close} role="presentation">
      <div
        className={dialog.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-as-app-title"
        aria-busy={busy}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
      >
        <header className={dialog.header}>
          <div className={dialog.headerText}>
            <h2 id="install-as-app-title">{t('title')}</h2>
            <p title={path}>{path.split(/[\\/]/).pop()}</p>
          </div>
          {inspection ? <div className={dialog.chips}>
            <span className={dialog.chip}>{runtimeChip(inspection, t)}</span>
            {inspection.origin === 'authored'
              ? <span className={dialog.chip} title={t('chip.authoredHint')}>{t('chip.authored')}</span>
              : <span className={dialog.chip} data-tone="warning">{t('chip.downloaded')}</span>}
          </div> : null}
          <button type="button" className={dialog.close} onClick={close} aria-label={t('close')}><X size={16} /></button>
        </header>

        <div className={dialog.body}>
          {state.action === 'inspect' && !inspection ? <div className={dialog.loading} role="status"><LoaderCircle className={dialog.spinner} size={18} aria-hidden="true" /> {t('inspecting')}</div> : null}
          {inspection ? <>
            <InstallAppBlockers inspection={inspection} />
            <InstallAppIdentityFields
              title={state.title}
              icon={state.icon}
              busy={busy}
              generating={state.action === 'icon'}
              onTitle={state.edit.title}
              onIcon={state.edit.icon}
              onGenerate={state.generateIcon}
            />
            {!inspection.installedAppId && inspection.relatedApps.length ? <label className={dialog.field}>
              <span>{t('installAs')}</span>
              <select value={state.updateAppId} onChange={(event) => state.edit.updateAppId(event.target.value)}>
                <option value="">{t('separateApp')}</option>
                {inspection.relatedApps.map((app) => <option key={app.id} value={app.id}>{t('updateOption', { title: app.title, revision: app.revision, source: app.sourceName })}</option>)}
              </select>
              <small className={dialog.hint}>{t('updateHint')}</small>
            </label> : null}
            <InstallAppNotices inspection={inspection} />
            {inspection.runtimeDecision.targetRuntime === 'hosted-web' ? <p className={dialog.quietLine}>{hostedSummary(inspection, t)}</p> : null}
            {nativeTarget ? <NativeSetupSteps inspection={inspection} state={state} /> : null}
            <InstallAppOrigins origins={inspection.externalOrigins} />
          </> : null}
          {state.error ? <InstallAppError
            message={state.error}
            onAskAgent={onAskAgent ? () => { onAskAgent(askAgentFixPrompt(t, state.title || inspection?.title || path, state.error)); setOpen(false); } : null}
          /> : null}
        </div>

        <footer className={dialog.footer}>
          <button type="button" className={dialog.secondary} onClick={close}>{installedId || webOnly ? t('done') : busy ? t('hide') : t('cancel')}</button>
          {installedId ? <button type="button" className={dialog.primary} onClick={() => { void installedAppsBridge()?.open(installedId); setOpen(false); }}>{t('openApp')}</button>
            : webOnly ? <button type="button" className={dialog.primary} disabled={busy} onClick={() => { void installedAppsBridge()?.open(inspection!.installedAppId!); setOpen(false); }}>{t('openWeb')}</button>
              : <button type="button" className={dialog.primary} disabled={busy || !inspection || !state.title.trim() || inspection.llmIntegration.blocked} onClick={state.install}>
                {state.action === 'install' ? <LoaderCircle className={dialog.spinner} size={14} aria-hidden="true" /> : null}{installLabel}
              </button>}
        </footer>
      </div>
    </AppOverlay>, document.body) : null}
  </>;
}
