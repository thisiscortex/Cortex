'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import type { InstalledAppIcon, InstalledAppRuntimeRecord } from '@/lib/installed-apps/types';
import type { LocalNativeArtifactStatus } from '@/lib/installed-apps/local-runtime/types';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { installedAppsBridge } from './bridge';
import { MINI_APPS_CHANGED_EVENT } from './useMiniAppSession';
import type { InstalledAppInspection, InstalledAppSourceContextValue, NativeStepProgress } from './types';

/** Which request is running, so only its own control shows progress. */
export type InstallAsAppAction = 'inspect' | 'install' | 'icon' | 'prepare' | 'dependencies' | 'build' | 'native';

/** Steps whose commands run long enough to show output, and that Cancel can stop. */
export const CANCELLABLE_ACTIONS: ReadonlySet<InstallAsAppAction> = new Set(['dependencies', 'build']);
const NATIVE_ACTIONS: ReadonlySet<InstallAsAppAction> = new Set(['prepare', 'dependencies', 'build', 'native']);
const PROGRESS_POLL_MS = 1_000;

const DEFAULT_ICON_COLOR = '#6d5dfc';

export function initialsFor(title: string): string {
  return title.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'A';
}

type Native = {
  runtimePreparation: InstalledAppInspection['runtimePreparation'];
  runtimeDependencies: InstalledAppInspection['runtimeDependencies'];
  localArtifact: LocalNativeArtifactStatus | null;
  nativeRuntime: InstalledAppRuntimeRecord | null;
};

/** Whether the installed native runtime is the build of the current artifact. */
export function nativeRuntimeCurrent(artifact: LocalNativeArtifactStatus | null, runtime: InstalledAppRuntimeRecord | null): boolean {
  return !!artifact?.ready && !!runtime && runtime.sourceHash === artifact.sourceHash && runtime.artifactHash === artifact.artifactHash;
}

function sameIdentity(saved: NonNullable<InstalledAppInspection['savedIdentity']>, title: string, icon: InstalledAppIcon): boolean {
  return saved.title === title.trim()
    && (['background', 'accent', 'glyph', 'symbol'] as const).every((key) => saved.icon[key] === icon[key]);
}

/** Owns the Install as app dialog: the inspection and every install step. */
export function useInstallAsAppState({ open, path, source, onChanged }: {
  open: boolean;
  path: string;
  source: InstalledAppSourceContextValue | null | undefined;
  onChanged?: () => void;
}) {
  const locale = useLocale();
  const [inspection, setInspection] = useState<InstalledAppInspection | null>(null);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState<InstalledAppIcon>({ background: DEFAULT_ICON_COLOR, accent: '#ffffff', glyph: 'A', symbol: 'letters' });
  const [updateAppId, setUpdateAppId] = useState('');
  const [action, setAction] = useState<InstallAsAppAction | null>(null);
  const [error, setError] = useState('');
  // A step that failed while the dialog was hidden: the trigger flags it and reopening shows it.
  const [unseenError, setUnseenError] = useState(false);
  const [installedId, setInstalledId] = useState('');
  const [runtimePreparation, setRuntimePreparation] = useState<Native['runtimePreparation']>(null);
  const [runtimeDependencies, setRuntimeDependencies] = useState<Native['runtimeDependencies']>(null);
  const [localArtifact, setLocalArtifact] = useState<LocalNativeArtifactStatus | null>(null);
  const [nativeRuntime, setNativeRuntime] = useState<InstalledAppRuntimeRecord | null>(null);
  const [spotlightIndexed, setSpotlightIndexed] = useState<boolean | null>(null);
  const [nativeStatusLoading, setNativeStatusLoading] = useState(false);
  const [progress, setProgress] = useState<NativeStepProgress | null>(null);
  const [chaining, setChaining] = useState(false);
  const [inspectEpoch, setInspectEpoch] = useState(0);
  const actionRef = useRef<InstallAsAppAction | null>(null);
  actionRef.current = action;
  const input = useMemo(() => source ? {
    provider: source.provider,
    slug: source.slug,
    sessionId: source.sessionId,
    path,
  } : null, [path, source?.provider, source?.sessionId, source?.slug]);
  const options = useCallback((chain = false) => ({ locale, ...(chain ? { chain: true } : {}) }), [locale]);

  /** The name and icon saved for the app being installed, or defaults from its source. */
  const showIdentity = useCallback((saved: InstalledAppInspection['savedIdentity'], sourceTitle: string) => {
    setTitle(saved?.title ?? sourceTitle);
    setIcon(saved?.icon ?? { background: DEFAULT_ICON_COLOR, accent: '#ffffff', glyph: initialsFor(sourceTitle), symbol: 'letters' });
  }, []);

  const openRef = useRef(open);
  openRef.current = open;
  // Only a failure that lands while the dialog is hidden counts as unseen.
  useEffect(() => {
    if (!error) setUnseenError(false);
    else if (!openRef.current) setUnseenError(true);
  }, [error]);

  useEffect(() => {
    if (!open || !input) return;
    // Reopening while a step still runs shows that step, not a fresh dialog.
    if (actionRef.current && actionRef.current !== 'inspect') return;
    // Reopening after a hidden failure shows that failure and its log.
    if (unseenError) { setUnseenError(false); return; }
    let cancelled = false;
    setAction('inspect'); setError(''); setInspection(null); setInstalledId(''); setRuntimePreparation(null); setRuntimeDependencies(null); setLocalArtifact(null); setNativeRuntime(null); setSpotlightIndexed(null); setNativeStatusLoading(false); setProgress(null);
    const bridge = installedAppsBridge();
    if (!bridge) {
      setAction(null); setError('Install as app needs the desktop app.');
      return;
    }
    void bridge.inspect(input).then((result) => {
      if (cancelled) return;
      setInspection(result);
      setRuntimePreparation(result.runtimePreparation ?? null);
      setRuntimeDependencies(result.runtimeDependencies ?? null);
      setLocalArtifact(result.localArtifact ?? null);
      setNativeRuntime(result.nativeRuntime ?? null);
      // Check again keeps what the user has typed since the dialog opened.
      if (inspectEpoch === 0) showIdentity(result.savedIdentity, result.title);
      setUpdateAppId(result.installedAppId || result.suggestedUpdateAppId || '');
      const native = result.runtimeDecision.targetRuntime === 'electron' || result.runtimeDecision.targetRuntime === 'tauri';
      // A native app counts as installed only once its native build is.
      if (result.installedAppId && !result.updateAvailable && !native) setInstalledId(result.installedAppId);
      if (result.installedAppId && result.runtimeDependencies?.ready) {
        setNativeStatusLoading(true);
        void bridge.nativeInstallStatus(result.installedAppId).then((status) => {
          if (!cancelled) {
            setLocalArtifact(status.artifact);
            setNativeRuntime(status.runtime ?? null);
            if (!status.runtimeStale && nativeRuntimeCurrent(status.artifact, status.runtime ?? null)) setInstalledId(result.installedAppId!);
          }
        }).catch(() => undefined).finally(() => { if (!cancelled) setNativeStatusLoading(false); });
      }
    }).catch((reason: unknown) => {
      if (!cancelled) setError(ipcErrorMessage(reason, 'The artifact could not be inspected.'));
    }).finally(() => { if (!cancelled) setAction(null); });
    return () => { cancelled = true; };
  }, [input, open, inspectEpoch, showIdentity]);

  // While a native step runs, read its live output once a second.
  const appId = inspection?.installedAppId ?? null;
  useEffect(() => {
    if (!action || !NATIVE_ACTIONS.has(action) || !appId) { setProgress(null); return; }
    const bridge = installedAppsBridge();
    if (!bridge?.nativeProgress) return;
    let stopped = false;
    const read = () => { void bridge.nativeProgress(appId).then((result) => { if (!stopped) setProgress(result.progress); }).catch(() => undefined); };
    read();
    const timer = window.setInterval(read, PROGRESS_POLL_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [action, appId]);

  /** An install or native step also shows on the session bars outside this dialog. */
  const announceChange = () => { onChanged?.(); window.dispatchEvent(new Event(MINI_APPS_CHANGED_EVENT)); };

  /** Runs one request at a time and turns a failure into the dialog's error line. */
  const run = async (next: InstallAsAppAction, fallback: string, task: () => Promise<boolean>): Promise<boolean> => {
    setAction(next); setError('');
    try { return await task(); } catch (reason) { setError(ipcErrorMessage(reason, fallback)); return false; } finally { setAction(null); }
  };

  /** The installed app still carries another name or icon than the dialog shows. */
  const identityChanged = !!inspection?.installedAppId && !!inspection.savedIdentity
    && !sameIdentity(inspection.savedIdentity, title, icon);

  /** Reads the native steps again for the app as it is saved now. */
  const readNativeSteps = async () => {
    const fresh = await installedAppsBridge()!.inspect(input!).catch(() => null);
    setRuntimePreparation(fresh?.runtimePreparation ?? null);
    setRuntimeDependencies(fresh?.runtimeDependencies ?? null);
    setLocalArtifact(fresh?.localArtifact ?? null);
    setNativeRuntime(fresh?.nativeRuntime ?? null);
    if (fresh?.installedAppId && nativeRuntimeCurrent(fresh.localArtifact ?? null, fresh.nativeRuntime ?? null)) setInstalledId(fresh.installedAppId);
  };

  const installHosted = (): Promise<string | null> => {
    const bridge = installedAppsBridge();
    if (!bridge || !input || !inspection) return Promise.resolve(null);
    let id: string | null = null;
    const native = inspection.runtimeDecision.targetRuntime !== 'hosted-web';
    return run('install', 'The app could not be installed.', async () => {
      const result = await bridge.install({ ...input, title, icon, ...(updateAppId ? { updateAppId } : {}) });
      if (result.cancelled || !result.app) return false;
      id = result.app.id;
      if (!native) setInstalledId(result.app.id);
      setInspection((current) => current ? { ...current, installedAppId: result.app!.id, updateAvailable: false, suggestedUpdateAppId: null, savedIdentity: { title: title.trim(), icon } } : current);
      // A new name, icon or source can make an earlier native build stale.
      if (native) await readNativeSteps();
      announceChange();
      return true;
    }).then((ok) => (ok ? id : null));
  };

  const install = () => { void installHosted(); };

  const generateIcon = () => {
    const bridge = installedAppsBridge();
    if (!bridge || !input || !inspection) return;
    void run('icon', 'The model could not generate an app icon.', async () => {
      const result = await bridge.generateIcon({ ...input, title });
      setIcon(result.icon);
      setInstalledId('');
      return true;
    });
  };

  // Each native step returns whether it finished, so the chain knows to go on.
  const stepPrepare = (id: string, chain: boolean) => {
    const bridge = installedAppsBridge()!;
    return run('prepare', 'The managed native workspace could not be prepared.', async () => {
      const result = await bridge.prepareRuntime(id, options(chain));
      if (result.cancelled || !result.preparation) return false;
      setRuntimePreparation(result.preparation); setRuntimeDependencies(null); announceChange();
      return true;
    });
  };
  const stepDependencies = (id: string, chain: boolean) => {
    const bridge = installedAppsBridge()!;
    return run('dependencies', 'Frozen native dependencies could not be installed.', async () => {
      const result = await bridge.prepareDependencies(id, options(chain));
      if (result.cancelled || !result.dependencies) return false;
      setRuntimeDependencies(result.dependencies);
      announceChange();
      const status = await bridge.nativeInstallStatus(id).catch(() => null);
      if (status) { setLocalArtifact(status.artifact); setNativeRuntime(status.runtime ?? null); }
      return true;
    });
  };
  const stepBuild = (id: string, chain: boolean) => {
    const bridge = installedAppsBridge()!;
    return run('build', 'The verified local native app could not be built.', async () => {
      const result = await bridge.buildLocalArtifact(id, options(chain));
      if (result.cancelled) return false;
      setLocalArtifact(result.artifact);
      announceChange();
      const status = await bridge.nativeInstallStatus(id).catch(() => null);
      if (status) setNativeRuntime(status.runtime ?? null);
      return true;
    });
  };
  const stepInstall = (id: string, chain: boolean) => {
    const bridge = installedAppsBridge()!;
    return run('native', 'The verified native app could not be installed.', async () => {
      const result = await bridge.installNative(id, options(chain));
      if (result.cancelled || !result.runtime) return false;
      setNativeRuntime(result.runtime);
      setSpotlightIndexed(result.spotlightIndexed ?? null);
      setInstalledId(id);
      announceChange();
      return true;
    });
  };

  const prepareRuntime = () => {
    const id = inspection?.installedAppId;
    if (!installedAppsBridge() || !id || !inspection?.nativeSource?.buildEligible) return;
    void stepPrepare(id, false);
  };
  const prepareDependencies = () => {
    const id = inspection?.installedAppId;
    if (!installedAppsBridge() || !id || !runtimePreparation?.prepared || runtimePreparation.stale) return;
    void stepDependencies(id, false);
  };
  const buildLocalArtifact = () => {
    const id = inspection?.installedAppId;
    if (!installedAppsBridge() || !id || !runtimeDependencies?.ready) return;
    // The build takes the saved name and icon, so edits are saved first.
    if (identityChanged) void installHosted().then((saved) => { if (saved) void stepBuild(saved, false); });
    else void stepBuild(id, false);
  };
  const installNative = () => {
    const id = inspection?.installedAppId;
    if (!installedAppsBridge() || !id || !localArtifact?.ready) return;
    void stepInstall(id, false);
  };

  /**
   * Every step still to do, in order, from one click. The first native
   * confirmation offers "continue without asking" for this exact revision; a
   * cancel or failure stops the chain where it is.
   */
  const runRemaining = async () => {
    if (!installedAppsBridge() || !inspection?.nativeSource?.buildEligible) return;
    setChaining(true);
    try {
      const id = (!identityChanged && inspection.installedAppId) || await installHosted();
      if (!id) return;
      const prepared = !!runtimePreparation?.prepared && !runtimePreparation.stale;
      if (!prepared && !await stepPrepare(id, true)) return;
      if (!(prepared && runtimeDependencies?.ready) && !await stepDependencies(id, true)) return;
      const bridge = installedAppsBridge()!;
      const status = await bridge.nativeInstallStatus(id).catch(() => null);
      if (!status?.artifact.ready && !await stepBuild(id, true)) return;
      const after = await bridge.nativeInstallStatus(id).catch(() => null);
      if (!after || after.runtimeStale || !nativeRuntimeCurrent(after.artifact, after.runtime ?? null)) await stepInstall(id, true);
      else { setLocalArtifact(after.artifact); setNativeRuntime(after.runtime ?? null); setInstalledId(id); }
    } finally { setChaining(false); }
  };

  const cancelStep = () => {
    const id = inspection?.installedAppId;
    const bridge = installedAppsBridge();
    if (!id || !bridge?.nativeCancel) return;
    void bridge.nativeCancel(id).catch((reason: unknown) => setError(ipcErrorMessage(reason, 'The step could not be cancelled.')));
  };

  /** Inspects again, for after the user installed a missing tool. */
  const reinspect = () => { if (!action) setInspectEpoch((value) => value + 1); };

  /** Any edit to the name, icon or target means the installed copy no longer matches. */
  const edit = {
    title: (value: string) => { setTitle(value); setInstalledId(''); },
    icon: (patch: Partial<InstalledAppIcon>) => { setIcon((current) => ({ ...current, ...patch })); setInstalledId(''); },
    updateAppId: (value: string) => {
      setUpdateAppId(value); setInstalledId('');
      if (inspection) showIdentity(inspection.relatedApps.find((app) => app.id === value) ?? null, inspection.title);
    },
  };

  return {
    inspection, title, icon, identityChanged, updateAppId, action, busy: action !== null || chaining, chaining, error, unseenError, installedId, progress,
    native: { runtimePreparation, runtimeDependencies, localArtifact, nativeRuntime, spotlightIndexed, nativeStatusLoading },
    edit, install, generateIcon, prepareRuntime, prepareDependencies, buildLocalArtifact, installNative, runRemaining, cancelStep, reinspect,
  };
}

export type InstallAsAppState = ReturnType<typeof useInstallAsAppState>;
