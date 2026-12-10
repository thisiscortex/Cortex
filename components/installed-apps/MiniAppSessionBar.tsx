'use client';

// The project bar under a mini app session's composer: the shared
// ProjectRunBar driving the app's run (its preview window when hosted, its
// local Electron or Tauri process once installed as a native app), Code opening its
// entry file, and Release opening Cortex Builder on this mini app, like a
// Cortex session's bar. Its state comes from useMiniAppSession, which
// SessionsApp shares with the header line.

import { FileText, LoaderCircle, PackagePlus, TriangleAlert, Wand2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { openLocalFile } from '@/lib/file-viewer/client';
import { miniAppNativeSetupAction, miniAppNativeSetupLabelKey, miniAppProjectBarKind } from '@/lib/installed-apps/native-setup-action';
import { ProjectBarButton } from '../session-workspace/project-bar/ProjectSessionBar';
import barStyles from '../session-workspace/project-bar/projectSessionBar.module.css';
import { ProjectRunBar } from '../session-workspace/project-bar/ProjectRunBar';
import { PassChip, ReleaseButton, useReleasePass } from '../session-apps/ReleaseButton';
import MiniAppNativeDebugDialog from './MiniAppNativeDebugDialog';
import InstallAsAppButton from './InstallAsAppButton';
import { askAgentFixPrompt } from './InstallAppError';
import type { MiniAppSession } from './useMiniAppSession';

export default function MiniAppSessionBar({ session, cwd, disabled = false, onOpenBuilder, onAskAgent = null }: {
  session: MiniAppSession;
  cwd?: string;
  disabled?: boolean;
  /** Sends a message in this session, so its agent can fix a failed run. */
  onAskAgent?: ((text: string) => void) | null;
  /** Opens Cortex Builder on this mini app; absent without Builder. */
  onOpenBuilder?: (() => void) | null;
}) {
  const t = useTranslations('projectBar');
  const tm = useTranslations('miniAppBar');
  const ti = useTranslations('installApp');
  const pass = useReleasePass();
  const { path, inspection, appName, runtime, nativeAppId } = session;
  const runtimeLabel = runtime === 'hosted-web' ? tm('hosted') : runtime === 'electron' ? 'Electron' : 'Tauri';
  const projectBarKind = miniAppProjectBarKind(runtime);
  const projectBarIdentity = projectBarKind === 'webApp'
    ? { label: t('webAppLabel'), kicker: t('webAppKicker') }
    : projectBarKind === 'electronApp'
      ? { label: t('electronAppLabel'), kicker: t('electronAppKicker') }
      : { label: t('tauriAppLabel'), kicker: t('tauriAppKicker') };
  const nativeSetupAction = miniAppNativeSetupAction({
    runtime,
    installedAppId: inspection.installedAppId,
    runtimePreparation: inspection.runtimePreparation,
    runtimeDependencies: inspection.runtimeDependencies,
    localArtifact: inspection.localArtifact,
    nativeRuntime: inspection.nativeRuntime,
  });
  const nativeSetupLabelKey = miniAppNativeSetupLabelKey(nativeSetupAction);
  const nativeSetupLabel = nativeSetupLabelKey ? tm(nativeSetupLabelKey) : null;

  return <>
    <ProjectRunBar
      label={projectBarIdentity.label}
      kicker={projectBarIdentity.kicker}
      kickerBadge={onOpenBuilder ? <PassChip pass={pass} /> : null}
      name={appName}
      title={`${runtimeLabel} · ${inspection.project.projectName} · ${path}`}
      run={session.run}
      codeLabel={t('code')}
      debugLabel={nativeAppId ? t('debugNative') : undefined}
      onCode={() => openLocalFile({ path, projectRoot: cwd, preferredView: 'code' })}
      disabled={disabled}
      ship={<>
        {session.run.error ? <>
          {session.run.debug ? <ProjectBarButton showLabel label={tm('showLog')} icon={<FileText size={14} aria-hidden="true" />} onClick={session.run.debug} /> : null}
          {onAskAgent ? <ProjectBarButton showLabel label={tm('askAgent')} icon={<Wand2 size={14} aria-hidden="true" />} disabled={disabled}
            onClick={() => onAskAgent(askAgentFixPrompt(ti, appName, session.run.error!))} /> : null}
        </> : null}
        {/* Mounted for every native app, even once setup is done, so a dialog
            open on its last step is not torn down when that step completes. */}
        {runtime !== 'hosted-web' ? <InstallAsAppButton
          path={path}
          label={nativeSetupLabel ?? undefined}
          sourceOverride={session.source}
          onChanged={session.refresh}
          onAskAgent={onAskAgent}
          trigger={({ open, disabled: installDisabled, running, failed }) => running ? (
            <ProjectBarButton showLabel label={ti('settingUp')} icon={<LoaderCircle size={14} className={barStyles.spin} aria-hidden="true" />} onClick={open} />
          ) : failed ? (
            <ProjectBarButton showLabel label={ti('setupFailed')} icon={<TriangleAlert size={14} aria-hidden="true" />} onClick={open} />
          ) : nativeSetupLabel ? (
            <ProjectBarButton showLabel label={nativeSetupLabel} icon={<PackagePlus size={14} aria-hidden="true" />} onClick={open} disabled={disabled || installDisabled} />
          ) : null}
        /> : null}
        {onOpenBuilder ? <ReleaseButton pass={pass} onOpenBuilder={onOpenBuilder} /> : null}
      </>}
    />
    {session.nativeDebugOpen && nativeAppId && inspection.nativeSource
      ? <MiniAppNativeDebugDialog appId={nativeAppId} projectName={appName} sourceHash={inspection.nativeSource.sourceHash} onClose={session.closeNativeDebug} />
      : null}
  </>;
}
