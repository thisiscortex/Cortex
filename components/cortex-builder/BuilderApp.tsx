'use client';

// The Cortex Builder add-on's only UI: a full-screen overlay inside the Cortex
// window. It replaces the standalone Builder app's guided Release flow; the
// Develop tab is gone because Cortex itself is the development surface — the
// workspace card on the rail hands the checkout to Cortex's own conversations
// and terminal. Inside each step, icons and values lead and explanations sit
// behind ⓘ tips.
//
// The wording is deliberately plain ("Small update", not "patch"): this flow is
// the last thing between a working checkout and a public release, so every step
// says what it is about to do before it does it.
//
// Every action goes through /api/builder. Clicking Publish (or Retry) here is
// the user's own decision, so it confirms the release itself. A request an
// agent made is parked until the user confirms or cancels it here, or by text
// or voice in the Builder conversation.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  FolderGit2,
  Loader2,
  Lock,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  Rocket,
  Star,
  UploadCloud,
  UserCheck,
  Warehouse,
  X,
} from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import { BuilderReleaseProgress } from './BuilderReleaseProgress';
import { BuilderReleaseResult } from './BuilderReleaseResult';
import { builderApi as api } from './builderApi';
import { copyText } from './clipboard';
import styles from './builder.module.css';
import studio from './studio.module.css';
import { GhSignIn, type GhAction } from './GhSignIn';
import { InfoTip } from './InfoTip';
import { NextReleasePanel } from './NextReleasePanel';
import { ReleaseSetupStep, type ReleaseKind } from './ReleaseSetupStep';
import { SubmitToStorePanel } from './SubmitToStorePanel';
import { AppBrandingCard } from './AppBrandingCard';
import { SyncFlow, type SyncState } from './SyncFlow';
import { useReleaseSetup } from './useReleaseSetup';
import { PatSignIn } from './PatSignIn';
import { SourceResetLink } from './SourceResetLink';
import { SyncDivergedNotice } from './SyncDivergedNotice';
import { SyncRequiredNotice } from './SyncRequiredNotice';
import { SyncWorkflowsNotice, syncWorkflowProblems } from './SyncWorkflowsNotice';
import { UpstreamUpdateCard } from './UpstreamUpdateCard';
import { macArchSummary } from './MacArchPicker';
import { BuilderTargetPicker, type BuilderTargetValue } from './BuilderTargetPicker';
import { BuilderStepNav } from './BuilderStepNav';
import { RepoPicker } from './RepoPicker';
import { BUILDER_FLOW, BUILDER_TARGET_ID, type BuilderFlowStepKey, type BuilderTargetRequest } from './builderFlow';
import { useBuilderKind } from './useBuilderKind';
import { MiniAppStudio } from './mini-app/MiniAppStudio';
import { useMiniApps } from './mini-app/useMiniApps';
import { projectSlugForCwd } from '@/lib/project-label';
import { newestSessionApp } from '@/lib/installed-apps/session-apps-dir';
import { OPEN_SESSION_EVENT } from '../session-workspace/hooks/useTaskNotificationActivation';
import { useTranslations } from 'next-intl';
import type {
  BuilderCandidate,
  BuilderPreflight,
  BuilderRepository,
  BuilderSigning,
  BuilderSourceCleanConfirmation,
  BuilderStatus,
  BuilderSyncWorkflows,
} from './types';

const IDLE_POLL_MS = 2000;
const ACTIVE_POLL_MS = 800;

interface BuilderAppProps {
  open: boolean;
  onClose: () => void;
  /** Opens a trusted Builder URL in the user's external browser. */
  onOpenUrl: (url: string) => Promise<void>;
  /** Opens GitHub's token page in Cortex Browser; the overlay steps aside until a token is captured. */
  onStartGithubPatSetup: () => Promise<void>;
  /** Brings this overlay back after the browser flow finishes. */
  onShowBuilder: () => void;
  /** Starts a Cortex conversation rooted in a folder (the Develop checkout or a
   *  mini app); a first message, when given, is sent as the user's first turn. */
  onOpenWorkspaceProject: (workspacePath: string, title: string, firstMessage?: string) => void;
  /** The target the sidebar's Builder badge asked for: Cortex, or a mini app project. */
  targetRequest?: BuilderTargetRequest | null;
}

function displayWorkspacePath(workspacePath: string): string {
  return workspacePath.replace(/^\/Users\/[^/]+/, '~');
}

export default function BuilderApp({
  open,
  onClose,
  onOpenUrl,
  onStartGithubPatSetup,
  onShowBuilder,
  onOpenWorkspaceProject,
  targetRequest = null,
}: BuilderAppProps) {
  const t = useTranslations('cortexBuilder');
  const [kind, setKind] = useBuilderKind();
  // The rail's target picker chooses between Cortex and the mini apps, so
  // Builder owns their list (fetched only while the overlay is open).
  const miniApps = useMiniApps(open);
  const targetValue: BuilderTargetValue = kind === 'cortex' ? BUILDER_TARGET_ID : miniApps.source;
  const selectTarget = useCallback((value: BuilderTargetValue) => {
    if (value === BUILDER_TARGET_ID) { setKind('cortex'); return; }
    miniApps.setSource(value);
    setKind('miniapp');
  }, [miniApps, setKind]);

  // The sidebar's Builder badge on a mini app project opens Builder on that
  // app: match its project slug to a source once the list has loaded.
  const handledTargetRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !targetRequest || handledTargetRequest.current === targetRequest.nonce) return;
    if (targetRequest.kind === 'cortex') {
      handledTargetRequest.current = targetRequest.nonce;
      selectTarget(BUILDER_TARGET_ID);
      return;
    }
    if (!miniApps.loaded) return;
    handledTargetRequest.current = targetRequest.nonce;
    const folder = targetRequest.path?.replace(/\/+$/, '');
    const match = miniApps.apps.find((app) => (folder && app.path.replace(/\/+$/, '') === folder) || projectSlugForCwd(app.path) === targetRequest.slug)
      ?? newestSessionApp(miniApps.apps, (parent) => parent === folder || projectSlugForCwd(parent) === targetRequest.slug);
    selectTarget(match ? match.key : 'new');
  }, [miniApps.apps, miniApps.loaded, open, selectTarget, targetRequest]);

  // The shared five-step flow (builderFlow.ts); a mini app runs the same steps.
  const STEP_HINTS: Record<BuilderFlowStepKey, string> = {
    connect: t('stepConnectHint'),
    source: t('stepChooseHint'),
    sync: t('stepSyncHint'),
    release: t('stepSetupHint'),
    publish: t('stepPublishHint'),
  };
  const STEPS = BUILDER_FLOW.map(({ id, key }) => ({ id, title: t(`flow.${key}.title`), hint: STEP_HINTS[key] }));

  const RELEASE_SIZES: { id: ReleaseKind; title: string; hint: string }[] = [
    { id: 'patch', title: t('sizePatchTitle'), hint: t('sizePatchHint') },
    { id: 'minor', title: t('sizeMinorTitle'), hint: t('sizeMinorHint') },
    { id: 'major', title: t('sizeMajorTitle'), hint: t('sizeMajorHint') },
  ];

  const [status, setStatus] = useState<BuilderStatus | null>(null);
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  // A lasting, dismissible note about something that went right but should be
  // known (where a replaced GitHub history was kept).
  const [notice, setNotice] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // What the last sync in this session did with the release workflows; undefined
  // until a sync runs here (the status read model does not carry it).
  const [syncWorkflows, setSyncWorkflows] = useState<BuilderSyncWorkflows | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [switchingTarget, setSwitchingTarget] = useState<string | null>(null);
  const [repositories, setRepositories] = useState<BuilderRepository[]>([]);
  // An account with no writable repositories is a finished load, not a pending one.
  const [repositoriesLoaded, setRepositoriesLoaded] = useState(false);
  // GitHub's repository list can lag a just-created repository; keep it visible meanwhile.
  const justCreatedRepository = useRef<BuilderRepository | null>(null);
  // Fork flow only: star the official repository along with the fork (opt-out).
  const [starOfficial, setStarOfficial] = useState(true);
  // Remembered per target; Windows stays off until chosen, since it uses the
  // user's GitHub Actions minutes.
  const {
    bump, setBump,
    buildDmg, setBuildDmg,
    buildWindows, setBuildWindows,
    buildMacos, setBuildMacos,
    macArch: chosenMacArch, setMacArch,
    signed, chooseSigned, setSignedAutomatically, storedSigned,
  } = useReleaseSetup(status?.activeTargetId || null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [signing, setSigning] = useState<BuilderSigning | null>(null);
  const signingDefaulted = useRef(false);
  const [preflightResult, setPreflightResult] = useState<BuilderPreflight | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const stepTouched = useRef(false);

  const job = status?.job || null;
  const jobRunning = job?.state === 'running';
  const confirmation = status?.confirmation?.status === 'pending' ? status.confirmation : null;
  const workspace = status?.workspace;
  const candidate = status?.releaseCandidate;
  const activeTarget = status?.targets.find((target) => target.id === status.activeTargetId) || null;
  const activeTargetName = activeTarget?.displayName || 'Cortex';
  const supportsDmg = activeTarget?.capabilities.includes('dmg') === true;
  // Only Cortex's source carries Builder's GitHub Actions release workflows.
  const supportsCloudWindows = activeTarget?.id === 'cortex';
  // A Windows PC releases Windows only (locally, or on GitHub Actions if asked).
  const windowsHost = status?.hostPlatform === 'win32';
  const supportsSigning = activeTarget?.capabilities.includes('signing') === true;
  // Apple Silicon or Intel alone: only a Mac build of a target that can do it.
  const supportsSingleMacArch = !windowsHost && activeTarget?.singleMacArch === true;
  const macArch = supportsSingleMacArch ? chosenMacArch : 'both';
  // A Windows PC can add the macOS apps, built on GitHub Actions.
  const cloudMacos = windowsHost && supportsCloudWindows && buildMacos;

  // A failed poll's message is cleared by the next good poll; errors from user
  // actions (run) stay until the next action.
  const pollErrorRef = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setStatus(await api<BuilderStatus>('status'));
      const stale = pollErrorRef.current;
      pollErrorRef.current = null;
      if (stale) setError((current) => (current === stale ? null : current));
    } catch (e) {
      const message = e instanceof Error ? e.message : t('errorReadStatus');
      pollErrorRef.current = message;
      setError(message);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return undefined;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, jobRunning ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [open, refresh, jobRunning]);

  // Keep the final release stage visible while the conversational confirmation
  // is pending; the overlay remains a read-only progress surface then.
  useEffect(() => {
    if (confirmation) setStep(5);
  }, [confirmation]);

  // In the fork flow only a fork is this product's repository: a private
  // copy left from before the source went public must not be suggested, or
  // its squashed history would receive the fork's.
  const isSourceRepo = (fullName: string) => {
    const repo = repositories.find((candidate) => candidate.fullName === fullName);
    const name = fullName.split('/')[1];
    if (status?.sourceMode === 'fork') {
      return Boolean(repo?.fork) && (name === status.sourceRepoName || name === `${status.sourceRepoName}-fork`);
    }
    return name === status?.sourceRepoName;
  };

  // Connected, but Builder could not reach or create the release repository.
  const accessPending = Boolean(status?.auth.connected)
    && (!status?.auth.distributionRepository || Boolean(status?.auth.distributionError));

  // Land on the first unfinished step the first time status arrives, then leave
  // navigation to the user.
  useEffect(() => {
    if (!status || stepTouched.current) return;
    if (!status.auth.connected || accessPending) setStep(1);
    else if (!status.selectedRepository) setStep(2);
    else if (!status.sourceSync) setStep(3);
    else setStep(4);
  }, [status]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [job?.tail]);

  const run = useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<T | null> => {
    setBusy(label);
    setError(null);
    setErrorCode(null);
    try {
      const result = await fn();
      await refresh();
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errorGenericFailed', { label }));
      setErrorCode(typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : null);
      return null;
    } finally {
      setBusy(null);
    }
  }, [refresh, t]);

  const copyDeviceCode = useCallback(async (code: string) => {
    if (await copyText(code)) {
      setError(null);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } else {
      setError('Could not copy the code. Select it and copy it manually.');
    }
  }, []);

  const loadSigning = useCallback(async () => {
    try {
      const result = await api<{ signing: BuilderSigning }>('signing');
      setSigning(result.signing);
    } catch {
      setSigning(null);
    }
  }, []);

  useEffect(() => {
    if (open && step === 4 && supportsSigning) void loadSigning();
  }, [open, step, supportsSigning, loadSigning]);

  // Everything needed to sign is in place: sign, unless the user turned signing
  // off last time. Otherwise the release builds unsigned.
  useEffect(() => {
    if (signing?.ready && !signingDefaulted.current) {
      signingDefaulted.current = true;
      setSignedAutomatically(storedSigned ?? true);
    }
    if (signing && !signing.ready && signed) setSignedAutomatically(false);
  }, [signing, signed, storedSigned, setSignedAutomatically]);

  const recheckAccess = useCallback(
    () => run('Checking GitHub access', () => api('auth', { method: 'POST', body: JSON.stringify({ action: 'recheck' }) })),
    [run],
  );

  const connectToken = useCallback(
    (token: string) => run('Connecting token', () => api('auth', { method: 'POST', body: JSON.stringify({ action: 'pat', token }) })),
    [run],
  );

  const startGithubTokenInBrowser = useCallback(
    () => run('Opening GitHub', () => onStartGithubPatSetup()),
    [run, onStartGithubPatSetup],
  );

  // Cortex Browser captured the token the user just generated on GitHub: save
  // it, then bring this overlay back so the result (or the error) is visible.
  useEffect(() => window.claudeSessions?.internalBrowser?.onGithubPatCreated?.((payload) => {
    const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
    if (!token) return;
    void connectToken(token).finally(onShowBuilder);
  }), [connectToken, onShowBuilder]);

  const requestSourceReset = useCallback(async () => {
    const result = await run('Preparing source reset', () => api<{ confirmation: BuilderSourceCleanConfirmation }>('source-clean', {
      method: 'POST',
      body: JSON.stringify({ action: 'request' }),
    }));
    return result?.confirmation ?? null;
  }, [run]);

  const decideSourceReset = useCallback(
    (id: string, decision: 'confirm' | 'deny') => run(
      decision === 'confirm' ? 'Resetting source' : 'Cancelling',
      () => api('source-clean', { method: 'POST', body: JSON.stringify({ action: decision, id }) }),
    ),
    [run],
  );

  const ghAction = useCallback(
    (label: string, action: GhAction) => run(label, () => api('auth', { method: 'POST', body: JSON.stringify({ action }) })),
    [run],
  );

  const switchTarget = useCallback(async (id: string, displayName: string) => {
    if (id === status?.activeTargetId) return;
    setSwitchingTarget(displayName);
    try {
      await run(`Switching to ${displayName}`, () => api('targets', {
        method: 'POST',
        body: JSON.stringify({ id }),
      }));
      // Each target has its own workspace/repository/candidate — land on the
      // first unfinished step for whichever one is now active, rather than
      // keeping the previous target's step position. The repository list itself
      // is account-wide but excludes the active target's own distribution repo,
      // so it must be refetched too.
      stepTouched.current = false;
      computedForRef.current = null;
      setPreflightResult(null);
      setRepositories([]);
      setRepositoriesLoaded(false);
      justCreatedRepository.current = null;
      // The new target's own remembered choices load in useReleaseSetup;
      // its signing readiness is decided afresh.
      signingDefaulted.current = false;
    } finally {
      setSwitchingTarget(null);
    }
  }, [run, status?.activeTargetId]);

  // Builder builds only Cortex for now: the target picker is hidden, and a
  // workspace left on another target (CallBot) is moved back to Cortex once.
  const pinnedTargetRef = useRef(false);
  useEffect(() => {
    if (!status || pinnedTargetRef.current || busy !== null) return;
    const cortex = status.targets.find((target) => target.id === BUILDER_TARGET_ID);
    if (!cortex) return;
    pinnedTargetRef.current = true;
    if (status.activeTargetId !== BUILDER_TARGET_ID) void switchTarget(cortex.id, cortex.displayName);
  }, [busy, status, switchTarget]);

  const goToStep = (id: number) => {
    stepTouched.current = true;
    setStep(id);
  };

  // A sync whose workflows are not usable on GitHub stays on step 3 so the
  // notice explaining the missing Windows build is seen before releasing.
  const runSafetyCheck = () => {
    void run('Running the safety check', () => api<BuilderPreflight>('release', {
      method: 'POST',
      body: JSON.stringify(preflightBody()),
    })).then((result) => { if (result) setPreflightResult(result); });
  };

  const preflightBody = () => ({ action: 'preflight', kind: bump, signed, buildDmg, buildWindows: supportsCloudWindows && buildWindows, buildMacos: cloudMacos, macArch });

  /** Ask for the checked release and confirm it: the click is the confirmation. */
  const publishCandidate = async (checked: BuilderCandidate) => {
    const requested = await api<{ confirmation: { id: string } }>('release', {
      method: 'POST',
      body: JSON.stringify({
        action: 'publish',
        kind: bump,
        signed,
        buildDmg,
        buildWindows: supportsCloudWindows && buildWindows,
        buildMacos: cloudMacos,
        macArch,
        expectedTarget: status?.activeTargetId,
        expectedRepo: checked.repo,
        expectedTag: checked.tag,
        expectedCommit: checked.commit,
      }),
    });
    await api('confirmation', {
      method: 'POST',
      body: JSON.stringify({ id: requested.confirmation.id, decision: 'confirm' }),
    });
    // The check is spent: the build's progress replaces it, and the next
    // release runs a fresh one.
    setPreflightResult(null);
  };

  const publishChecked = () => {
    const checked = preflightResult?.candidate;
    if (!checked) return;
    void run('Publishing', () => publishCandidate(checked));
  };

  // A failed job whose commit the source has moved past cannot be retried:
  // check and publish a new release from the current source in one click. A
  // failing check stays on screen in the next-release panel below.
  const startNewRelease = () => {
    void run('Starting a new release', async () => {
      const checked = await api<BuilderPreflight>('release', { method: 'POST', body: JSON.stringify(preflightBody()) });
      setPreflightResult(checked);
      if (checked.ok && checked.candidate) await publishCandidate(checked.candidate);
    });
  };

  const retryJob = () => {
    if (!job) return;
    void run('Retrying', async () => {
      const requested = await api<{ confirmation: { id: string } }>('release', {
        method: 'POST',
        // A retry rebuilds what the failed job was asked for, not whatever the
        // (possibly reset) checkboxes show now.
        body: JSON.stringify({ action: 'retry', signed: job.signed ?? signed, buildDmg: job.buildDmg, buildWindows: Boolean(job.buildWindows), buildMacos: Boolean(job.buildMacos), macArch: job.macArch || 'both' }),
      });
      await api('confirmation', {
        method: 'POST',
        body: JSON.stringify({ id: requested.confirmation.id, decision: 'confirm' }),
      });
    });
  };

  const stopJob = () => { void run('Stopping build', () => api('release', { method: 'POST', body: JSON.stringify({ action: 'stop' }) })); };
  const cancelWindows = () => { void run('Cancelling the Windows build', () => api('job', { method: 'POST', body: JSON.stringify({ action: 'cancel-windows' }) })); };
  const cancelMacos = () => { void run('Cancelling the macOS build', () => api('job', { method: 'POST', body: JSON.stringify({ action: 'cancel-macos' }) })); };
  const retryMacos = () => { void run('Starting the macOS build', () => api('job', { method: 'POST', body: JSON.stringify({ action: 'retry-macos' }) })); };
  const revealJobLog = () => { void api('job', { method: 'POST', body: JSON.stringify({ action: 'reveal-log' }) }).catch(() => {}); };

  /** What the next release builds, as the publish step summarises it. */
  const releaseOptions = [
    windowsHost
      ? (supportsCloudWindows && buildWindows ? 'Windows x64 on GitHub Actions' : 'Windows x64 on this PC')
      : activeTarget?.id === 'callbot' ? 'macOS · Apple Silicon' : `macOS · ${macArchSummary(macArch, t)}`,
    ...(!windowsHost && supportsDmg && buildDmg ? ['DMG installer'] : []),
    ...(!windowsHost && supportsCloudWindows && buildWindows ? ['Windows x64 on GitHub Actions'] : []),
    ...(cloudMacos ? ['macOS · Apple Silicon + Intel on GitHub Actions'] : []),
    ...(supportsSigning && signed ? ['Signed'] : []),
  ];

  const syncSource = (label: string, overwriteRemote: boolean) => run(label, () => api<{ workflows: BuilderSyncWorkflows | null; backupBranch?: string | null }>('source-sync', {
    method: 'POST',
    body: JSON.stringify(overwriteRemote ? { overwriteRemote: true } : {}),
  })).then((result) => {
    if (!result) return;
    setSyncWorkflows(result.workflows ?? null);
    if (activeTarget?.id !== 'cortex' || !syncWorkflowProblems(result.workflows ?? null).length) goToStep(4);
    if (result.backupBranch) setNotice(t('syncBackupSaved', { repo: status?.selectedRepository?.fullName || 'GitHub', branch: result.backupBranch }));
  });

  const replaceRemoteHistory = () => syncSource('Replacing GitHub history', true);

  const stepDone = useMemo(() => ({
    // Signing in only authorizes the App; repository access comes from installing
    // it, proven by the distribution repository being reachable.
    1: Boolean(status?.auth.connected) && !accessPending,
    2: Boolean(status?.selectedRepository),
    3: Boolean(status?.sourceSync),
    4: Boolean(status?.releaseCandidate),
    5: job?.state === 'completed',
  } as Record<number, boolean>), [status, job, accessPending]);

  const stepUnlocked = (id: number) => {
    if (id === 1) return true;
    if (id === 2) return stepDone[1];
    return stepDone[1] && stepDone[2];
  };

  const loadRepositories = useCallback(async (forceRefresh: boolean) => {
    const result = await run('Loading repositories', () => api<{ repositories: BuilderRepository[] }>(
      `repositories${forceRefresh ? '?refresh=1' : ''}`,
    ));
    if (result) {
      const created = justCreatedRepository.current;
      setRepositories(created && !result.repositories.some((repo) => repo.fullName === created.fullName)
        ? [...result.repositories, created]
        : result.repositories);
      setRepositoriesLoaded(true);
    }
  }, [run]);

  // Creates the source repository, then shows it in the list straight away.
  const forkMode = status?.sourceMode === 'fork';
  const createSourceRepo = useCallback(async () => {
    const result = await run(forkMode ? 'Forking repository' : 'Creating repository', () => api<{ repository: BuilderRepository }>('repositories', {
      method: 'POST',
      body: JSON.stringify(forkMode ? { action: 'create-source', star: starOfficial } : { action: 'create-source' }),
    }));
    if (!result?.repository) return;
    justCreatedRepository.current = result.repository;
    await loadRepositories(true);
  }, [run, loadRepositories, forkMode, starOfficial]);

  useEffect(() => {
    if (open && step === 2 && !repositoriesLoaded && status?.auth.connected) void loadRepositories(false);
  }, [open, step, repositoriesLoaded, status?.auth.connected, loadRepositories]);

  useEffect(() => {
    if (!status?.auth.connected) setRepositoriesLoaded(false);
  }, [status?.auth.connected]);

  // Step 4 is a read: land on it (or change the release size) and it should
  // already say which version is next, rather than showing an empty panel
  // behind a button the user has to discover.
  const computedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open || step !== 4 || busy || !status?.selectedRepository) return;
    const key = `${status.selectedRepository.fullName}:${bump}`;
    if (computedForRef.current === key) return;
    computedForRef.current = key;
    void run('Computing candidate', () => api('release', {
      method: 'POST',
      body: JSON.stringify({ action: 'candidate', kind: bump }),
    }));
  }, [open, step, bump, busy, status?.selectedRepository, run]);

  // The last step offers the next version as soon as a release finishes: the
  // candidate otherwise still names the tag that was just published.
  const nextForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open || step !== 5 || busy || jobRunning || !status?.selectedRepository) return;
    if (candidate && !(job?.state === 'completed' && candidate.tag === job.tag)) return;
    const key = `${job?.id || 'none'}:${bump}`;
    if (nextForRef.current === key) return;
    nextForRef.current = key;
    void run('Computing candidate', () => api('release', {
      method: 'POST',
      body: JSON.stringify({ action: 'candidate', kind: bump }),
    }));
  }, [open, step, bump, busy, jobRunning, job?.id, job?.state, job?.tag, candidate, status?.selectedRepository, run]);

  // Signing files are picked with Cortex's native file dialog and copied by
  // the server; the readiness is re-read afterwards either way.
  const chooseSigningFile = async (kind: 'notaryEnv' | 'authKey') => {
    const picked = await window.claudeSessions?.showOpenFileDialog?.(kind === 'notaryEnv'
      ? { title: 'Choose notary.env', filters: [{ name: 'notary.env', extensions: ['env'] }, { name: 'All files', extensions: ['*'] }] }
      : { title: 'Choose your App Store Connect API key (.p8)', filters: [{ name: 'API key', extensions: ['p8'] }, { name: 'All files', extensions: ['*'] }] });
    if (!picked) return;
    await run(kind === 'notaryEnv' ? 'Saving notary.env' : 'Saving API key', () => api('signing', {
      method: 'POST',
      body: JSON.stringify({ action: 'select', [kind]: picked }),
    }));
    void loadSigning();
  };

  const clearSigningFile = async (kind: 'notaryEnv' | 'authKey') => {
    await run(kind === 'notaryEnv' ? 'Removing notary.env' : 'Removing API key', () => api('signing', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear', kind }),
    }));
    void loadSigning();
  };


  const stepHead = (title: string, info: string) => (
    <div className={studio.stepHead}>
      <h2 className={studio.stepHeadTitle}>{title}</h2>
      <InfoTip label={t('infoAboutStep')}>{info}</InfoTip>
    </div>
  );

  const selectedRepoName = status?.selectedRepository?.fullName || '';

  // What a sync would do now: nothing (GitHub has this exact commit and the
  // checkout is clean), commit local changes, push commits made since, or a
  // first push to a repository that was never synced.
  const lastSync = status?.sourceSync && status.sourceSync.repository === selectedRepoName ? status.sourceSync : null;
  // Builder never pushed from this machine, but GitHub may already hold the
  // source (pushed elsewhere, before a reinstall, or a fork): compare with
  // GitHub's branch head instead of calling it a first sync.
  const remoteBranch = !lastSync && status?.remoteBranch?.repository === selectedRepoName ? status.remoteBranch : null;
  const syncedCommit = lastSync?.commit ?? remoteBranch?.commit ?? null;
  // Only a confirmed-empty GitHub branch makes the first push mandatory; when
  // GitHub could not be asked, the release step's own check still catches it.
  const firstSyncRequired = !lastSync && remoteBranch !== null && remoteBranch.commit === null;
  // While the replace runs, its error code is cleared; keep showing the
  // diverged state (with its actions locked) until the replace has finished.
  const replacing = busy === 'Replacing GitHub history';
  const syncDiverged = step === 3 && (errorCode === 'REMOTE_HAS_OTHER_COMMITS' || replacing) && Boolean(status?.selectedRepository);
  const syncState: SyncState = syncDiverged
    ? 'diverged'
    : !syncedCommit
    ? 'never'
    : workspace?.dirtyFiles
      ? 'changes'
      : workspace?.commit && workspace.commit !== syncedCommit ? 'commits' : 'synced';
  const distributionRepoName = status?.auth.distributionRepository || status?.distributionRepoName || '';

  if (!open) return null;

  return (
    <AppOverlay className={styles.overlay} role="presentation">
      <section className={styles.panel} role="dialog" aria-modal="true" aria-label="Cortex Builder">
        <header className={styles.titlebar}>
          <div className={styles.titlebarProduct}>
            <span className={styles.titlebarMark}>
              <img className={styles.titlebarLogo} src="/cortex-builder-icon.png" alt="" width={25} height={25} aria-hidden />
            </span>
            <span>Cortex Builder</span>
          </div>
          {kind === 'miniapp' ? <div className={styles.account} /> : status?.auth.user ? (
            <div className={styles.account}>
              {t('signedInAs')} <span className={styles.accountName}>{status.auth.user.login}</span>
            </div>
          ) : <div className={styles.account} />}
          {busy && kind === 'cortex' ? (
            <div className={styles.busyStatus} role="status">
              <Loader2 className={styles.spinner} size={13} aria-hidden />
              <span>{busy}</span>
            </div>
          ) : null}
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => { void refresh(); }}
            aria-label="Refresh Builder state"
            title={t('refreshTitle')}
          >
            <RefreshCw size={15} aria-hidden />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            onClick={onClose}
            aria-label="Close Cortex Builder"
            title={t('closeTitle')}
          >
            <X size={15} aria-hidden />
          </button>
        </header>

        {kind === 'miniapp' ? (
          <MiniAppStudio
            hostPlatform={status?.hostPlatform ?? null}
            account={status?.auth.connected ? status.auth.user?.login ?? null : null}
            onConnectAccount={() => { setKind('cortex'); goToStep(1); }}
            onSwitchAccount={() => { void run('Disconnecting', () => api('auth', { method: 'POST', body: JSON.stringify({ action: 'logout' }) })); }}
            onOpenUrl={onOpenUrl}
            onOpenChat={onOpenWorkspaceProject}
            onResumeChat={(chat) => {
              // The workspace's shared open-session event opens the exact chat.
              window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: chat }));
              onClose();
            }}
            miniApps={miniApps}
            targetPicker={<BuilderTargetPicker value={targetValue} apps={miniApps.apps} disabled={miniApps.busy} onChange={selectTarget} />}
          />
        ) : (
        <div className={styles.body}>
          <aside className={styles.rail}>
            <div className={styles.brand}>
              <img className={styles.brandMark} src="/cortex-builder-icon.png" alt="" width={44} height={44} aria-hidden />
              <div>
                <div className={styles.brandName}>Cortex Builder</div>
                <div className={styles.brandSub}>{t('developAndRelease')}</div>
              </div>
            </div>

            <BuilderTargetPicker
              value={targetValue}
              apps={miniApps.apps}
              disabled={busy !== null}
              busyLabel={switchingTarget ? t('switchingTarget', { switchingTarget }) : null}
              onChange={selectTarget}
            />


            <BuilderStepNav
              steps={STEPS}
              current={step}
              done={stepDone}
              // Leaving a step mid-action would act on a source that is still changing.
              isDisabled={(id) => !stepUnlocked(id) || (busy !== null && id !== step)}
              onSelect={goToStep}
            />

            <div className={styles.railFoot}>
              <div className={`${styles.workspace}${switchingTarget ? ` ${styles.workspaceLoading}` : ''}`} aria-busy={switchingTarget !== null}>
                <div className={styles.workspaceHead}>
                  <span><FolderGit2 size={12} aria-hidden /> {activeTargetName} source</span>
                  {workspace?.ready && !switchingTarget ? (
                    <span className={styles.workspaceReady}><Check size={10} strokeWidth={3} aria-hidden /> {t('workspaceReady')}</span>
                  ) : null}
                </div>
                <div className={styles.path} title={workspace?.path || undefined}>
                  {switchingTarget ? t('loadingWorkspace') : (workspace?.path ? displayWorkspacePath(workspace.path) : t('workspaceNotDownloaded'))}
                </div>
                {workspace?.ready && !switchingTarget ? (
                  <div className={styles.meta}>
                    <span className={styles.chip}>{workspace.branch || t('metaDetached')}</span>
                    <span className={workspace.dirtyFiles ? styles.chipWarn : styles.chipOk}>
                      {workspace.dirtyFiles ? t('metaUncommitted', { count: workspace.dirtyFiles }) : t('metaClean')}
                    </span>
                    {workspace.commit ? <span className={styles.chip}>{workspace.commit.slice(0, 7)}</span> : null}
                  </div>
                ) : null}
                {workspace?.error && !switchingTarget ? <div className={styles.error}>{workspace.error}</div> : null}
                <div className={styles.workspaceActions}>
                  {switchingTarget ? null : workspace?.ready ? (
                    <button
                      type="button"
                      className={`${styles.button} ${styles.workspacePrimary}`}
                      onClick={() => onOpenWorkspaceProject(workspace.path, `${activeTargetName} source`)}
                      title={`Start a conversation in the ${activeTargetName} checkout`}
                    >
                      <MessageSquarePlus size={15} aria-hidden /> {t('btnOpenProject')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${styles.button} ${styles.workspacePrimary}`}
                      disabled={busy !== null}
                      onClick={() => {
                        const label = workspace?.error ? `Repairing ${activeTargetName} source` : `Downloading ${activeTargetName} source`;
                        void run(label, () => api('workspace', { method: 'POST', body: JSON.stringify({ action: 'repair' }) }));
                      }}
                    >
                      <FolderGit2 size={15} aria-hidden /> {workspace?.error ? t('btnRepairSource') : t('btnDownloadSource')}
                    </button>
                  )}
                </div>
              </div>

              <div className={styles.assurance}>
                <Lock size={14} aria-hidden />
                <div>
                  <div className={styles.assuranceTitle}>{t('assuranceTitle')}</div>
                  <div className={styles.assuranceCopy}>
                    {t('assuranceCopy')}
                  </div>
                </div>
              </div>
            </div>
          </aside>

          <main className={styles.main}>
            {/* A diverged sync is explained inside step 3 with its own actions;
                the server's message for it is written for the agent. */}
            {error && errorCode === 'SOURCE_NOT_SYNCED' ? (
              <SyncRequiredNotice
                repository={selectedRepoName || 'GitHub'}
                onGoToSync={step === 3 ? undefined : () => { setError(null); setErrorCode(null); goToStep(3); }}
              />
            ) : error && !syncDiverged ? <div className={styles.error}>{error}</div> : null}
            {notice ? (
              <div className={styles.notice} role="status">
                <Check size={15} aria-hidden />
                <span>{notice}</span>
                <button type="button" className={styles.iconButton} onClick={() => setNotice(null)} aria-label={t('dismiss')} title={t('dismiss')}>
                  <X size={13} aria-hidden />
                </button>
              </div>
            ) : null}

            <div key={step} className={styles.card} aria-live="polite">
              {step === 1 ? stepHead(t('s1Title'), t('s1Copy')) : null}
              {step === 2 ? stepHead(t('s2Title'), t('s2Copy', { activeTargetName })) : null}
              {step === 3 ? stepHead(t('s3Title'), t('s3Copy', { activeTargetName, repo: selectedRepoName })) : null}
              {step === 4 ? stepHead(t('s4Title'), t('s4Copy', { repo: distributionRepoName })) : null}
              {step === 5 ? stepHead(t('s5Title'), t('s5Copy')) : null}

              {/* ── Step 1 ── */}
              {step === 1 ? (
                <section className={styles.section}>
                  {status?.auth.connected ? (
                    <>
                      <div className={studio.chips}>
                        <span
                          className={`${studio.chip} ${studio.chipOk}`}
                          title={`${t('ghAccountTitle')} · ${status.auth.kind === 'pat' ? 'personal access token' : 'GitHub CLI'}`}
                        >
                          <UserCheck size={13} aria-hidden /> {status.auth.user?.login}
                        </span>
                        {status.auth.distributionRepository ? (
                          <span
                            className={`${studio.chip} ${studio.chipOk}`}
                            title={`${t('ghReleaseRepoTitle')}${status.auth.distributionPrivate ? ' (private: installing needs a read-only GitHub token)' : ''}`}
                          >
                            <Warehouse size={13} aria-hidden /> {status.auth.distributionRepository}
                            {status.auth.distributionPrivate ? <Lock size={11} aria-hidden /> : null}
                          </span>
                        ) : null}
                      </div>
                      {status.auth.kind === 'pat' && status.auth.missingScopes.length > 0 ? (
                        <PatSignIn
                          busy={busy}
                          missingScopes={status.auth.missingScopes}
                          onStartBrowserFlow={startGithubTokenInBrowser}
                          onConnectToken={connectToken}
                        />
                      ) : status.auth.missingScopes.length > 0 || status.auth.ghSession?.kind === 'refresh' ? (
                        <GhSignIn
                          status={status}
                          mode="scopes"
                          busy={busy}
                          copied={copiedCode}
                          onAction={ghAction}
                          onOpenUrl={onOpenUrl}
                          onCopy={copyDeviceCode}
                        />
                      ) : null}
                      {accessPending ? (
                        <>
                          {status.auth.distributionError ? (
                            <div className={styles.error}>{status.auth.distributionError}</div>
                          ) : (
                            <div className={styles.notice}>
                              <Loader2 className={styles.spinner} size={15} aria-hidden />
                              <span>Checking your GitHub access…</span>
                            </div>
                          )}
                          <div className={studio.footer}>
                            <span className={studio.spacer} />
                            <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy !== null} onClick={() => { void recheckAccess(); }}>
                              <RefreshCw size={14} aria-hidden /> Check again
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className={studio.footer}>
                          <button
                            type="button"
                            className={`${styles.button} ${styles.ghost}`}
                            onClick={() => { void run('Disconnecting', () => api('auth', { method: 'POST', body: JSON.stringify({ action: 'logout' }) })); }}
                          >
                            <LogOut size={14} aria-hidden /> {t('btnSwitchAccount')}
                          </button>
                          <span className={studio.spacer} />
                          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => goToStep(2)}>
                            {t('stepRepo')} <ArrowRight size={14} aria-hidden />
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {status ? (
                        <>
                          <PatSignIn
                            busy={busy}
                            onStartBrowserFlow={startGithubTokenInBrowser}
                            onConnectToken={connectToken}
                          />
                          <details className={styles.section} open={Boolean(status.auth.ghSession)}>
                            <summary className={styles.fallbackSummary}>Use the GitHub CLI instead</summary>
                            <GhSignIn
                              status={status}
                              mode="connect"
                              busy={busy}
                              copied={copiedCode}
                              onAction={ghAction}
                              onOpenUrl={onOpenUrl}
                              onCopy={copyDeviceCode}
                            />
                          </details>
                        </>
                      ) : null}
                    </>
                  )}
                </section>
              ) : null}

              {/* ── Step 2 ── */}
              {step === 2 ? (
                <section className={styles.section}>
                  <RepoPicker
                    repositories={repositories}
                    loaded={repositoriesLoaded}
                    failed={busy === null && error !== null}
                    selected={status?.selectedRepository?.fullName ?? null}
                    busy={busy !== null}
                    recommended={isSourceRepo}
                    onRefresh={() => { void loadRepositories(true); }}
                    onSelect={(repo) => { void run('Selecting repository', () => api('repositories', { method: 'POST', body: JSON.stringify({ action: 'select', fullName: repo.fullName }) })).then(() => goToStep(3)); }}
                    toolbar={(
                      <button
                        type="button"
                        className={styles.linkAction}
                        disabled={!status?.setupLinks.createSourceRepo}
                        onClick={() => { void onOpenUrl(status!.setupLinks.createSourceRepo!); }}
                      >
                        {forkMode ? 'Fork on GitHub ↗' : 'Create on GitHub ↗'}
                      </button>
                    )}
                    empty={(
                      <div className={styles.guideStep}>
                        <span className={styles.guideNum}><FolderGit2 size={14} aria-hidden /></span>
                        <div className={styles.guideBody}>
                          <div className={styles.guideTitle}>
                            {forkMode
                              ? `No fork of ${status?.officialRepo} yet`
                              : `No ${activeTargetName} repository yet: ${status?.auth.user?.login}/${status?.sourceRepoName}`}
                          </div>
                          <div className={styles.guideHint}>
                            {forkMode
                              ? `Builder forks ${status?.officialRepo} into your account. Forks of a public repository are public.`
                              : 'Builder creates it for you as a private repository.'}
                          </div>
                          {forkMode ? (
                            <label className={styles.guideHint}>
                              <input
                                type="checkbox"
                                checked={starOfficial}
                                disabled={busy !== null}
                                onChange={(event) => setStarOfficial(event.target.checked)}
                              />{' '}
                              <Star size={12} aria-hidden /> Star {status?.officialRepo} on GitHub
                            </label>
                          ) : null}
                          <div className={styles.guideActions}>
                            <button
                              type="button"
                              className={`${styles.button} ${styles.primary}`}
                              disabled={busy !== null}
                              onClick={() => { void createSourceRepo(); }}
                            >
                              <FolderGit2 size={14} aria-hidden /> {forkMode ? `Fork ${status?.officialRepo} for me` : `Create ${status?.sourceRepoName} for me`}
                            </button>
                            <button
                              type="button"
                              className={styles.linkAction}
                              disabled={!status?.setupLinks.createSourceRepo}
                              onClick={() => { void onOpenUrl(status!.setupLinks.createSourceRepo!); }}
                            >
                              {forkMode ? 'or fork it on GitHub yourself ↗' : 'or create it on GitHub yourself ↗'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  />
                </section>
              ) : null}

              {/* ── Step 3 ── */}
              {step === 3 ? (
                <section className={styles.section}>
                  {activeTarget ? (
                    <AppBrandingCard
                      targetId={activeTarget.id}
                      sourceCommit={workspace?.commit ?? null}
                      disabled={!workspace?.ready || jobRunning || busy !== null}
                      onSaved={() => { void refresh(); }}
                    />
                  ) : null}
                  {workspace?.ready && activeTarget ? (
                    <UpstreamUpdateCard
                      key={activeTarget.id}
                      targetName={activeTargetName}
                      sourceCommit={workspace.commit ?? null}
                      dirtyFiles={workspace.dirtyFiles ?? 0}
                      busy={busy}
                      disabled={jobRunning}
                      run={run}
                      onChanged={() => { void refresh(); }}
                    />
                  ) : null}
                  <SyncFlow
                    sourceName={`${activeTargetName} source`}
                    branch={workspace?.branch ?? null}
                    commit={workspace?.commit ?? null}
                    dirtyFiles={workspace?.dirtyFiles ?? 0}
                    repository={selectedRepoName || 'GitHub'}
                    lastSynced={syncedCommit}
                    state={syncState}
                    firstSyncRequired={firstSyncRequired}
                  />
                  {syncWorkflows !== undefined && activeTarget?.id === 'cortex' ? (
                    <SyncWorkflowsNotice workflows={syncWorkflows} repository={status?.selectedRepository?.fullName || null} onOpenUrl={onOpenUrl} />
                  ) : null}
                  {/* The footer's primary action is the one this state calls for:
                      replace when GitHub's history diverged, push when GitHub is
                      behind, continue when it already has this commit. */}
                  {syncDiverged && status?.selectedRepository ? (
                    <SyncDivergedNotice
                      repository={status.selectedRepository.fullName}
                      busy={busy}
                      onReplace={replaceRemoteHistory}
                      onSkip={() => goToStep(4)}
                    />
                  ) : (
                    <div className={studio.footer}>
                      <span className={studio.spacer} />
                      {syncState === 'synced' ? (
                        <>
                          <button
                            type="button"
                            className={`${styles.button} ${styles.ghost}`}
                            disabled={busy !== null || !workspace?.ready || jobRunning}
                            onClick={() => { void syncSource('Syncing source', false); }}
                          >
                            <UploadCloud size={15} aria-hidden /> {t('syncPushAgain')}
                          </button>
                          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy !== null} onClick={() => goToStep(4)}>
                            {t('syncContinue')} <ArrowRight size={14} aria-hidden />
                          </button>
                        </>
                      ) : (
                        <>
                          {/* The first sync cannot be skipped when GitHub has no
                              branch yet: SyncFlow's status line explains why. */}
                          {!firstSyncRequired ? (
                            <button
                              type="button"
                              className={`${styles.button} ${styles.ghost}`}
                              title={t('syncSkipTitle')}
                              disabled={busy !== null}
                              onClick={() => goToStep(4)}
                            >
                              {t('syncSkip')}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`${styles.button} ${styles.primary}`}
                            disabled={busy !== null || !workspace?.ready || jobRunning}
                            onClick={() => { void syncSource('Syncing source', false); }}
                          >
                            <UploadCloud size={15} aria-hidden /> {selectedRepoName ? t('syncPushTo', { repo: selectedRepoName }) : 'Sync source'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  <div className={studio.resetRow}>
                    <SourceResetLink busy={busy} request={requestSourceReset} decide={decideSourceReset} />
                  </div>
                </section>
              ) : null}

              {/* ── Step 4 ── */}
              {step === 4 ? (
                <>
                  {syncWorkflows !== undefined && activeTarget?.id === 'cortex' && !syncWorkflowProblems(syncWorkflows).length ? (
                    <SyncWorkflowsNotice workflows={syncWorkflows} repository={status?.selectedRepository?.fullName || null} onOpenUrl={onOpenUrl} />
                  ) : null}
                  <ReleaseSetupStep
                    sizes={RELEASE_SIZES}
                    bump={bump}
                    onBump={setBump}
                    candidate={candidate || null}
                    windowsHost={windowsHost}
                    macArchs={activeTarget?.id === 'callbot' ? 'Apple Silicon' : macArchSummary(macArch, t)}
                    arch={{ supported: supportsSingleMacArch, value: macArch, set: setMacArch }}
                    dmg={{ supported: supportsDmg, on: buildDmg, set: setBuildDmg }}
                    windows={{ supported: supportsCloudWindows, on: buildWindows, set: setBuildWindows, repo: status?.selectedRepository?.fullName || null }}
                    macos={{ supported: windowsHost && supportsCloudWindows, on: buildMacos, set: setBuildMacos }}
                    signing={{
                      supported: supportsSigning,
                      state: signing,
                      on: signed,
                      choose: chooseSigned,
                      onChooseNotaryEnv: () => { void chooseSigningFile('notaryEnv'); },
                      onChooseAuthKey: () => { void chooseSigningFile('authKey'); },
                      onClear: (kind) => { void clearSigningFile(kind); },
                      onRecheck: () => { void loadSigning(); },
                      onOpenUrl: (url) => { void onOpenUrl(url); },
                    }}
                    onContinue={() => goToStep(5)}
                  />
                </>
              ) : null}

              {/* ── Step 5 ── */}
              {step === 5 ? (
                <section className={styles.section}>
                  {confirmation ? (
                    <div className={styles.section}>
                      <div className={styles.notice}>
                        <MessageSquarePlus size={15} aria-hidden />
                        <span>
                          A release is waiting for your decision: <strong>{confirmation.summary}</strong>{' '}
                          Confirm it here, or say or type “confirm publish” in the Builder conversation.
                        </span>
                      </div>
                      <div className={styles.row}>
                        <button
                          type="button"
                          className={`${styles.button} ${styles.primary}`}
                          disabled={busy !== null}
                          onClick={() => {
                            void run('Publishing', () => api('confirmation', {
                              method: 'POST',
                              body: JSON.stringify({ id: confirmation.id, decision: 'confirm' }),
                            }));
                          }}
                        >
                          <Rocket size={15} aria-hidden /> Confirm and publish
                        </button>
                        <button
                          type="button"
                          className={styles.button}
                          disabled={busy !== null}
                          onClick={() => {
                            void run('Cancelling', () => api('confirmation', {
                              method: 'POST',
                              body: JSON.stringify({ id: confirmation.id, decision: 'deny' }),
                            }));
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {job && job.state !== 'completed' ? (
                    <BuilderReleaseProgress
                      job={job}
                      windowsHost={windowsHost}
                      busy={busy !== null}
                      logRef={logRef}
                      onOpenUrl={onOpenUrl}
                      onStop={stopJob}
                      onRetry={retryJob}
                      retryBlock={status?.retryBlock ?? null}
                      onNewRelease={startNewRelease}
                      onUpdateSource={() => goToStep(3)}
                      onRevealLog={revealJobLog}
                      onCancelWindows={cancelWindows}
                      onCancelMacos={cancelMacos}
                    />
                  ) : null}

                  {!jobRunning ? (
                    <NextReleasePanel
                      candidate={candidate || null}
                      publishedTag={job?.state === 'completed' ? job.tag : null}
                      preflight={preflightResult}
                      options={releaseOptions}
                      checking={busy === 'Running the safety check'}
                      publishing={busy === 'Publishing'}
                      disabled={busy !== null}
                      onRunCheck={runSafetyCheck}
                      onPublish={publishChecked}
                      onChange={() => goToStep(4)}
                    />
                  ) : null}

                  {job?.state === 'completed' ? (
                    <>
                      <div className={styles.sectionLabel}>Latest release</div>
                      <BuilderReleaseResult
                        job={job}
                        busy={busy !== null}
                        logRef={logRef}
                        onOpenUrl={onOpenUrl}
                        onRevealLog={revealJobLog}
                        onRetryWindows={() => { void run('Starting the Windows build', () => api('job', { method: 'POST', body: JSON.stringify({ action: 'retry-windows' }) })); }}
                        onCancelWindows={cancelWindows}
                        onRetryMacos={retryMacos}
                        onCancelMacos={cancelMacos}
                      />
                    </>
                  ) : null}

                  {status?.lastPublished && activeTarget && !jobRunning ? (
                    <SubmitToStorePanel
                      key={activeTarget.id}
                      targetId={activeTarget.id}
                      targetName={activeTargetName}
                      published={status.lastPublished}
                      job={job?.state === 'completed' && job.tag === status.lastPublished.tag ? job : null}
                      releasePrivate={status.auth.distributionPrivate}
                      disabled={busy !== null}
                    />
                  ) : null}

                  {status?.lastPublished && activeTarget?.productId === 'callbot' ? (
                    <label className={styles.toggleRow}>
                      <input
                        type="checkbox"
                        checked={status.useOwnBuild}
                        disabled={busy !== null}
                        onChange={(event) => {
                          const useOwnBuild = event.target.checked;
                          void run('Updating CallBot install source', () => api('publish-channel', {
                            method: 'POST',
                            body: JSON.stringify({ targetId: activeTarget.id, useOwnBuild }),
                          }));
                        }}
                      />
                      <span>
                        <span className={styles.toggleTitle}>Install CallBot from my own build</span>
                        <span className={styles.toggleHint}>
                          {status.lastPublished.repo}@{status.lastPublished.tag}. Turn this off to use the official installer.
                        </span>
                      </span>
                    </label>
                  ) : null}
                </section>
              ) : null}
            </div>
          </main>

        </div>
        )}
      </section>
    </AppOverlay>
  );
}
