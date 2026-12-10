'use client';

// The Mini app side of Cortex Builder. It runs the same five steps as Cortex
// (builderFlow.ts): connect, source, sync, release, publish. The difference is
// in step 2 — Cortex clones its source, a mini app generates it from a
// template — and in where it publishes. Building is free; publishing is the
// paid Builder path. Source, sync, release and publish all work: a release
// builds a macOS DMG on this Mac and, on request, a Windows installer on GitHub
// Actions, and uploads both to the app's GitHub release.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppWindow, Check, Clock, FolderGit2, Lock, MessageSquarePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { miniAppFixPrompt } from '@/lib/builder/miniapps/fix-request';
import { InfoTip } from '../InfoTip';
import { BuilderStepNav } from '../BuilderStepNav';
import { BUILDER_FLOW } from '../builderFlow';
import builder from '../builder.module.css';
import studio from '../studio.module.css';
import styles from './miniApp.module.css';
import { MiniAppConnectStep } from './MiniAppConnectStep';
import { MiniAppSourceStep } from './MiniAppSourceStep';
import { MiniAppSyncStep } from './MiniAppSyncStep';
import { MiniAppReleaseStep } from './MiniAppReleaseStep';
import { WindowsRustSetup } from './WindowsRustSetup';
import { MiniAppPublishStep } from './MiniAppPublishStep';
import type { MiniAppChat, MiniAppsState } from './useMiniApps';
import { useMiniAppRelease, type MiniAppReleaseOptions } from './useMiniAppRelease';
import { useMiniAppSigning } from './useMiniAppSigning';
import { useReleaseSetup } from '../useReleaseSetup';

interface MiniAppStudioProps {
  /** Server-owned host identity, also available before a source is selected. */
  hostPlatform: string | null;
  /** GitHub login Builder is connected with, shared with the Cortex flow. */
  account: string | null;
  /** Opens the shared GitHub connection (step 1 of the Cortex flow). */
  onConnectAccount: () => void;
  onSwitchAccount: () => void;
  /** Opens a trusted URL in the external browser (the Builder Pass page). */
  onOpenUrl: (url: string) => Promise<void>;
  /** Opens a Cortex chat in a mini app's folder, optionally with a first message. */
  onOpenChat: (path: string, title: string, firstMessage?: string) => void;
  /** Reopens an existing Cortex chat. */
  onResumeChat: (chat: MiniAppChat) => void;
  /** Builder's mini app sources, shared with the rail's target picker. */
  miniApps: MiniAppsState;
  /** The rail's target picker (Cortex, a mini app, or a new one). */
  targetPicker: ReactNode;
}

export function MiniAppStudio({ hostPlatform, account, onConnectAccount, onSwitchAccount, onOpenUrl, onOpenChat, onResumeChat, miniApps, targetPicker }: MiniAppStudioProps) {
  const t = useTranslations('cortexBuilderMiniApp');
  const tb = useTranslations('cortexBuilder');
  const [step, setStep] = useState(account ? 2 : 1);
  // Release choices are remembered per mini app, like Cortex's.
  const setup = useReleaseSetup(miniApps.selected?.key ?? null);
  const release = useMiniAppRelease(miniApps.selected?.key ?? null);
  const platform = release.platform ?? hostPlatform;
  const windowsHost = platform === 'win32';
  const { control: signingControl, signing } = useMiniAppSigning(step === 4 && platform === 'darwin', setup.storedSigned, setup.signed, setup.setSignedAutomatically, setup.chooseSigned, (url) => { void onOpenUrl(url); });
  const options: MiniAppReleaseOptions = { kind: setup.bump, buildWindows: !windowsHost && setup.buildWindows, signed: !windowsHost && setup.signed && signing?.ready === true, macArch: setup.macArch, storePackage: !windowsHost && setup.storePackage };
  const { loadCandidate } = release;
  const jobState = release.job?.state;

  // The next version, for the size tiles and the publish step: refreshed when the
  // size changes, when the source is pushed and when a release finishes.
  useEffect(() => {
    if (step >= 4 && release.repo) void loadCandidate(setup.bump);
  }, [step, setup.bump, release.repo, release.syncedCommit, jobState, loadCandidate]);

  // Picking a mini app (or a new one) in the target picker opens its Source step.
  const source = miniApps.source;
  const firstSource = useRef(true);
  useEffect(() => {
    if (firstSource.current) { firstSource.current = false; return; }
    setStep(2);
  }, [source]);

  // A running release, started here or by the chat agent, is what the user came to see.
  const releaseActive = release.active;
  useEffect(() => { if (releaseActive) setStep(BUILDER_FLOW.length); }, [releaseActive]);

  // Same as "Open chat" in the Source step: resume the app's chat, else start one in its folder.
  const openProject = async () => {
    const app = miniApps.selected;
    if (!app) return;
    const chat = await miniApps.resolveChat(app.key);
    if (chat) onResumeChat(chat);
    else onOpenChat(app.path, app.name);
  };

  // A new chat in the app's folder, sent at once: resuming one cannot carry a message.
  const askFix = (problem: string) => {
    const app = miniApps.selected;
    if (app) onOpenChat(app.path, app.name, miniAppFixPrompt(problem));
  };

  const steps = BUILDER_FLOW.map(({ id, key }) => ({
    id,
    title: tb(`flow.${key}.title`),
    hint: t(`step.${key}.hint`),
  }));
  const current = BUILDER_FLOW.find((entry) => entry.id === step) ?? BUILDER_FLOW[0];
  // The target picker already chose the app: Source is its repository, or the form of a new app.
  const stepText = current.key === 'source' && miniApps.source === 'new' ? 'sourceNew' : current.key;
  const next = () => setStep((value) => Math.min(value + 1, BUILDER_FLOW.length));

  return (
    <div className={builder.body}>
      <aside className={builder.rail}>
        <div className={builder.brand}>
          <span className={styles.brandMark}><AppWindow size={22} aria-hidden /></span>
          <div>
            <div className={builder.brandName}>{t('brandName')}</div>
            <div className={builder.brandSub}>{t('brandSub')}</div>
          </div>
        </div>

        {targetPicker}

        <BuilderStepNav
          steps={steps}
          current={step}
          done={{ 1: Boolean(account) }}
          // Setting up and publishing a release need the source on GitHub first.
          isDisabled={(id) => id > 3 && !release.syncedCommit}
          onSelect={setStep}
        />

        <div className={builder.railFoot}>
          <div className={builder.workspace}>
            <div className={builder.workspaceHead}>
              <span><FolderGit2 size={12} aria-hidden /> {t('sourcePanelTitle')}</span>
              {miniApps.selected?.entry ? (
                <span className={builder.workspaceReady}><Check size={10} strokeWidth={3} aria-hidden /> {tb('workspaceReady')}</span>
              ) : null}
            </div>
            <div className={builder.path} title={miniApps.selected?.path || undefined}>
              {miniApps.selected ? miniApps.selected.path.replace(/^\/Users\/[^/]+/, '~') : t('sourcePanelNone')}
            </div>
            {miniApps.selected && release.syncedCommit ? (
              <div className={builder.meta}>
                <span className={builder.chip}>main</span>
                <span className={builder.chip}>{release.syncedCommit.slice(0, 7)}</span>
              </div>
            ) : null}
            {miniApps.selected ? (
              <div className={builder.workspaceActions}>
                <button type="button" className={`${builder.button} ${builder.workspacePrimary}`} disabled={miniApps.busy} onClick={() => void openProject()} title={t('sourcePanelOpenTitle')}>
                  <MessageSquarePlus size={15} aria-hidden /> {tb('btnOpenProject')}
                </button>
              </div>
            ) : null}
          </div>

          <div className={builder.assurance}>
            <Lock size={14} aria-hidden />
            <div>
              <div className={builder.assuranceTitle}>{t('assuranceTitle')}</div>
              <div className={builder.assuranceCopy}>{windowsHost ? tb('windowsHost.assuranceCopy') : platform === 'darwin' ? t('assuranceCopy') : '…'}</div>
            </div>
          </div>
        </div>
      </aside>

      <main className={builder.main}>
        {windowsHost && (!miniApps.selected || release.runtime === 'tauri') ? <WindowsRustSetup /> : null}
        <div className={styles.comingSoon} role="status">
          <Clock size={15} aria-hidden />
          <span>{windowsHost ? tb('windowsHost.description') : platform === 'darwin' ? t('comingSoon') : '…'}</span>
        </div>

        <div key={step} className={builder.card} aria-live="polite">
          <div className={studio.stepHead}>
            <h2 className={studio.stepHeadTitle}>{t(`step.${stepText}.heading`)}</h2>
            <InfoTip label={t('infoAboutStep')}>{windowsHost && ['release', 'publish'].includes(stepText) ? tb(`windowsHost.${stepText}Info`) : t(`step.${stepText}.info`)}</InfoTip>
          </div>
          {current.key === 'connect' ? <MiniAppConnectStep account={account} onConnect={onConnectAccount} onSwitch={onSwitchAccount} onContinue={next} /> : null}
          {current.key === 'source' ? <MiniAppSourceStep miniApps={miniApps} release={release} account={account} onConnectAccount={onConnectAccount} onOpenChat={onOpenChat} onResumeChat={onResumeChat} onContinue={next} /> : null}
          {current.key === 'sync' ? <MiniAppSyncStep account={account} selected={miniApps.selected} release={release} onContinue={next} onAskFix={askFix} /> : null}
          {current.key === 'release' ? <MiniAppReleaseStep release={release} setup={setup} signing={signingControl} onContinue={next} /> : null}
          {current.key === 'publish' ? <MiniAppPublishStep selected={miniApps.selected} release={release} options={options} onChange={() => setStep(4)} onOpenUrl={onOpenUrl} onAskFix={askFix} /> : null}
        </div>
      </main>
    </div>
  );
}
