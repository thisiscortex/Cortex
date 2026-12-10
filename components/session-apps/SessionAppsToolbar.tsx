'use client';

// The start of the toolbar under every session's composer: fold it to the left,
// open the list of mini apps, and — where the session has no project bar yet —
// turn the conversation into a mini app. The project bar of a session that
// builds something (`children`) sits right after it, in the same footer row.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { refreshMiniAppProjects } from '../cortex-builder/mini-app/miniAppProjects';
import { installedAppsBridge } from '../installed-apps/bridge';
import { MINI_APPS_CHANGED_EVENT } from '../installed-apps/useMiniAppSession';
import { AppConfirmDialog } from './AppConfirmDialog';
import { AppsPopover } from './AppsPopover';
import { CurrentAppBar } from './CurrentAppBar';
import { DeleteAppDialog } from './DeleteAppDialog';
import { NewAppDialog } from './NewAppDialog';
import styles from './sessionApps.module.css';
import { useAppCatalog } from './useAppCatalog';
import { useAppNavigation, type NewAppMode, type SessionAppsHost } from './useAppNavigation';
import { useAppRemoval } from './useAppRemoval';
import { CORTEX_APP_KEY, useCortexApp } from './useCortexApp';
import { useMiniAppRuns } from './useMiniAppRuns';
import { useToolbarFold } from './useToolbarCollapsed';

const OPEN_POLL_MS = 2_500;
const CLOSED_POLL_MS = 15_000;

interface SessionAppsToolbarProps {
  builderInstalled: boolean;
  cwd: string | undefined;
  /** The mini app the session's transcript built, when it has one. */
  sessionApp: { path: string; name: string } | null;
  /** The session builds Cortex itself. */
  cortexSession: boolean;
  hasConversation: boolean;
  /** The agent is answering. */
  responding: boolean;
  host: SessionAppsHost;
  onOpenBuilder: ((path: string) => void) | null;
  /** Opens Cortex Builder on Cortex itself. */
  onOpenCortexBuilder: () => void;
  /** The session's project bar, if it has one. */
  children: ReactNode;
}

export function SessionAppsToolbar({ builderInstalled, cwd, sessionApp, cortexSession, hasConversation, responding, host, onOpenBuilder, onOpenCortexBuilder, children }: SessionAppsToolbarProps) {
  const t = useTranslations('sessionApps');
  const catalog = useAppCatalog(builderInstalled);
  const [open, setOpen] = useState(false);
  const { collapsed, fold, motion, ref: cluster } = useToolbarFold();
  const anchor = useRef<HTMLButtonElement | null>(null);
  const pollMs = open ? OPEN_POLL_MS : CLOSED_POLL_MS;
  const refreshCatalog = catalog.refresh;
  // An uninstalled app leaves the session bars too, and is listed as a project again.
  const afterUninstall = useCallback(async () => {
    window.dispatchEvent(new Event(MINI_APPS_CHANGED_EVENT));
    await Promise.all([refreshCatalog(), refreshMiniAppProjects()]);
  }, [refreshCatalog]);
  const runs = useMiniAppRuns(catalog.apps, pollMs, afterUninstall);
  const cortex = useCortexApp(builderInstalled, pollMs);
  const cortexCurrent = cortexSession && cortex.isFolder(cwd);
  const activeCount = runs.activeCount + (cortex.running ? 1 : 0);

  const current = cortexSession ? null : (sessionApp
    ? catalog.apps.find((app) => app.entry === sessionApp.path)
    : catalog.apps.find((app) => app.path === cwd)) ?? null;
  // The list's name for the app, so a question and its row never disagree.
  const currentName = cortexSession ? (cortexCurrent ? cortex.app!.name : null) : current?.name ?? sessionApp?.name ?? null;
  // A session that builds something already (an app, or Cortex) is left to it.
  const newAppMode: NewAppMode = (currentName || cortexSession) && builderInstalled ? 'project' : currentName && cwd ? 'session' : 'conversation';
  const canSend = Boolean(host.send) && !responding;
  const navigation = useAppNavigation({ catalog, host: { ...host, send: canSend ? host.send : null }, currentName, mode: newAppMode, cwd });

  const removal = useAppRemoval({ refresh: catalog.refresh, onSessionDeleted: host.sessionDeleted, partialMessage: (message) => t('deletePartial', { message }) });
  const canDelete = typeof window !== 'undefined' && Boolean(installedAppsBridge()?.deleteApp);

  // A session in an app's folder shows that app even before it mentions a file.
  const projectBar = children || (current ? <CurrentAppBar key={current.key} app={current} onOpenBuilder={onOpenBuilder ? () => onOpenBuilder(current.path) : null} /> : null);

  const openCortexBuilder = () => {
    setOpen(false);
    void cortex.act('select').then(onOpenCortexBuilder);
  };
  const selectCortex = () => {
    const app = cortex.app;
    if (!app) return;
    setOpen(false);
    if (cortexCurrent) return;
    navigation.select({ key: CORTEX_APP_KEY, name: app.name, path: app.path, resolve: async () => { await cortex.act('select'); return cortex.resolveChat(); } });
  };

  const refresh = catalog.refresh;
  // The app a session writes appears in the list as soon as the toolbar knows it.
  useEffect(() => { void refresh(); }, [sessionApp?.path, refresh]);
  const closeList = useCallback(() => setOpen(false), []);
  const toggleList = () => { if (!open) void refresh(); setOpen(!open); };

  return (
    <>
      <div ref={cluster} className={styles.cluster} data-motion={motion} role="group" aria-label={t('toolbarLabel')}>
        {collapsed ? (
          <button type="button" className={styles.clusterButton} onClick={() => fold(false)} aria-label={t('expand')} title={t('expand')}>
            <LayoutGrid size={14} aria-hidden />
            {activeCount > 0 ? <span className={styles.liveDot} role="img" aria-label={t('runningCount', { count: activeCount })} /> : null}
            <ChevronRight size={13} aria-hidden />
          </button>
        ) : (
          <>
            <button type="button" className={`${styles.clusterButton} ${styles.fold}`} onClick={() => { setOpen(false); fold(true); }} aria-label={t('collapse')} title={t('collapse')}>
              <ChevronLeft size={14} aria-hidden />
            </button>
            <button ref={anchor} type="button" className={styles.clusterButton} onClick={toggleList} aria-haspopup="dialog" aria-expanded={open} title={t('listLabel')}>
              <LayoutGrid size={14} aria-hidden />
              <span className={styles.clusterLabel}>{t('apps')}</span>
              {activeCount > 0 ? (
                <span className={styles.count} aria-label={t('runningCount', { count: activeCount })}><span className={styles.liveDot} aria-hidden /> {activeCount}</span>
              ) : null}
            </button>
            {projectBar ? null : (
              <button type="button" className={`${styles.clusterButton} ${styles.make}`} onClick={navigation.askCreate} aria-label={t('makeApp')} title={t('createBody')}>
                <Plus size={14} aria-hidden /> <span>{t('makeApp')}</span>
              </button>
            )}
          </>
        )}
      </div>
      {collapsed ? null : projectBar}

      {open && !collapsed ? (
        <AppsPopover
          anchor={anchor}
          runs={runs}
          currentKey={current?.key ?? null}
          cortex={cortex}
          cortexCurrent={cortexCurrent}
          onSelectCortex={selectCortex}
          onOpenCortexBuilder={openCortexBuilder}
          onSelect={(key) => {
            setOpen(false);
            const app = catalog.apps.find((entry) => entry.key === key);
            if (app && app.key !== current?.key) navigation.select(app);
          }}
          onCreate={() => { setOpen(false); navigation.askCreate(); }}
          onOpenBuilder={onOpenBuilder ? (path) => { setOpen(false); onOpenBuilder(path); } : null}
          onDelete={canDelete ? (key) => {
            setOpen(false);
            const app = catalog.apps.find((entry) => entry.key === key);
            if (app) void removal.ask(app);
          } : null}
          onClose={closeList}
          onAskAgent={canSend ? host.send : null}
        />
      ) : null}

      {removal.removal ? (
        <DeleteAppDialog
          removal={removal.removal}
          builderInstalled={builderInstalled}
          onWithSessions={removal.setWithSessions}
          onConfirm={() => { void removal.confirm(); }}
          onCancel={removal.close}
        />
      ) : null}
      {navigation.dialog?.kind === 'switch' ? (
        <AppConfirmDialog
          title={t('switchTitle', { name: navigation.dialog.app.name })}
          body={t('switchBody', { current: currentName ?? '', name: navigation.dialog.app.name })}
          confirmLabel={t('switchConfirm')}
          busy={navigation.busy}
          onConfirm={() => { if (navigation.dialog?.kind === 'switch') void navigation.goTo(navigation.dialog.app); }}
          onCancel={navigation.close}
        />
      ) : null}
      {navigation.dialog?.kind === 'create' ? (
        <NewAppDialog
          currentName={currentName}
          mode={newAppMode}
          cwd={cwd}
          hasConversation={hasConversation}
          canSend={canSend}
          busy={navigation.busy}
          failed={navigation.failed}
          onCreate={(idea, suffix, runtime) => { void navigation.create(idea, suffix, runtime); }}
          onCancel={navigation.close}
        />
      ) : null}
    </>
  );
}
