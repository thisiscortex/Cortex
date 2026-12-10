'use client';

import { Check, LoaderCircle, RefreshCw, Rocket, Square, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { CANCELLABLE_ACTIONS, type InstallAsAppAction, type InstallAsAppState } from './useInstallAsAppState';
import type { InstalledAppInspection } from './types';
import NativeSourcePreflight, { shortHash } from './NativeSourcePreflight';
import NativeStepProgressView from './NativeStepProgressView';
import styles from './install-as-app-dialog.module.css';
import extra from './native-step-progress.module.css';

type StepState = 'done' | 'current' | 'blocked' | 'pending' | 'checking';

interface Step {
  id: string;
  label: string;
  done: boolean;
  /** What the step did, shown once it is done. */
  doneDetail: string;
  /** Why the step matters, or why it cannot run yet. */
  pendingDetail: string;
  blocked?: string;
  checking?: string;
  action?: { label: string; run: () => void; kind: InstallAsAppAction; disabled?: boolean };
}

const subscribePlatform = () => () => {};
const windowsLabel = () => /win/i.test(navigator.platform || navigator.userAgent);

/**
 * The native install path as one ordered list: a step is done, the one to do
 * now, or waiting on the step above it. One button runs every step left; each
 * current step still has its own button, and a running step shows its output.
 */
export default function NativeSetupSteps({ inspection, state }: { inspection: InstalledAppInspection; state: InstallAsAppState }) {
  const t = useTranslations('installApp');
  const tauri = inspection.runtimeDecision.targetRuntime === 'tauri';
  const clientWindows = useSyncExternalStore(subscribePlatform, windowsLabel, () => false);
  const name = tauri ? 'Tauri' : 'Electron';
  const source = inspection.nativeSource ?? null;
  const { runtimePreparation: prep, runtimeDependencies: deps, localArtifact: artifact, nativeRuntime, spotlightIndexed, nativeStatusLoading } = state.native;
  const windows = !tauri && (artifact ? artifact.platform === 'win32' : clientWindows);
  const tauriAdapter = (id: string | undefined) => !tauri || id === 'cortex-tauri-v1';
  const prepared = !!prep?.prepared && !prep.stale;
  const depsReady = !!deps?.ready && tauriAdapter(deps.adapterId);
  const artifactReady = !!artifact?.ready && tauriAdapter(artifact.adapterId);
  const nativeInstalled = artifactReady && !!nativeRuntime
    && (!tauri || nativeRuntime.kind === 'tauri')
    && nativeRuntime.sourceHash === artifact!.sourceHash && nativeRuntime.artifactHash === artifact!.artifactHash;
  const unsupportedDeps = !tauri && !!source?.nativeDependencies.length;
  const hostBlocked = !!source?.checks.some((check) => check.id.startsWith('host-') && check.state === 'fail');

  const steps: Step[] = [
    {
      id: 'hosted',
      label: t('steps.hosted.label'),
      done: !!inspection.installedAppId,
      doneDetail: t('steps.hosted.done'),
      pendingDetail: t('steps.hosted.pending'),
    },
    {
      id: 'prepare',
      label: t('steps.prepare.label', { name }),
      done: prepared,
      doneDetail: t('steps.prepare.done', { hash: shortHash(prep?.sourceHash) }),
      pendingDetail: t(tauri ? 'steps.prepare.pendingTauri' : 'steps.prepare.pending'),
      blocked: source && !source.buildEligible
        ? t(hostBlocked ? 'steps.prepare.blockedHost' : 'steps.prepare.blockedSource')
        : !source ? t('steps.prepare.unavailable', { name }) : undefined,
      action: { label: t('steps.prepare.action', { name }), run: state.prepareRuntime, kind: 'prepare' },
    },
    {
      id: 'dependencies',
      label: t(tauri ? 'steps.dependencies.labelTauri' : 'steps.dependencies.label'),
      done: depsReady,
      doneDetail: deps
        ? `Bun ${deps.bunVersion ?? '—'}${'cargoVersion' in deps && deps.cargoVersion ? ` · cargo/rustc ${deps.cargoVersion}` : ''} · lock ${shortHash(deps.lockHash)}${tauri ? '' : ` · ${t('steps.dependencies.noScripts')}`}.`
        : '',
      pendingDetail: t('steps.dependencies.pending'),
      action: { label: t(tauri ? 'steps.dependencies.actionTauri' : 'steps.dependencies.action'), run: state.prepareDependencies, kind: 'dependencies' },
    },
    {
      id: 'build',
      label: t(tauri ? 'steps.build.labelTauri' : 'steps.build.label'),
      done: artifactReady && !state.identityChanged,
      doneDetail: artifact ? `${artifact.productName} · ${artifact.architecture} · ${t(windows ? 'steps.build.unsigned' : 'steps.build.adhoc')} · ${shortHash(artifact.artifactHash)}` : '',
      pendingDetail: t(windows ? 'steps.build.pendingWindows' : 'steps.build.pending'),
      checking: depsReady && nativeStatusLoading ? t('steps.build.checking') : undefined,
      blocked: unsupportedDeps ? t('steps.build.unsupported', { list: source!.nativeDependencies.join(', ') }) : undefined,
      action: { label: t(tauri ? 'steps.build.actionTauri' : windows ? 'steps.build.actionWindows' : 'steps.build.action'), run: state.buildLocalArtifact, kind: 'build' },
    },
    {
      id: 'native',
      label: t(tauri ? 'steps.native.labelTauri' : 'steps.native.label'),
      done: nativeInstalled && !state.identityChanged,
      doneDetail: nativeRuntime
        ? t('steps.native.done', { bundle: nativeRuntime.bundleId, time: new Date(nativeRuntime.installedAt).toLocaleString() })
        : '',
      pendingDetail: t('steps.native.pending'),
      action: {
        label: t(nativeRuntime ? 'steps.native.actionUpdate' : 'steps.native.action'),
        run: state.installNative,
        kind: 'native',
      },
    },
  ];

  let reachedOpen = false;
  const states: StepState[] = steps.map((step) => {
    if (reachedOpen) return 'pending';
    if (step.checking) { reachedOpen = true; return 'checking'; }
    if (step.done) return 'done';
    reachedOpen = true;
    return step.blocked ? 'blocked' : 'current';
  });
  const doneCount = states.filter((value) => value === 'done').length;
  const blocked = states.includes('blocked');
  const remaining = doneCount < steps.length && !blocked && !states.includes('checking');

  return <section className={styles.nativeSetup} aria-label={t('nativeSection', { name })}>
    <header className={styles.sectionHeader}>
      <div>
        <h3>{t('nativeTitle', { name })}</h3>
        <p>{t('nativeIntro')}</p>
      </div>
      <span className={styles.progress} aria-label={t('stepsDone', { done: doneCount, total: steps.length })}>{doneCount}/{steps.length}</span>
    </header>
    {source ? <NativeSourcePreflight source={source} /> : null}
    {blocked && source && !source.buildEligible ? <button type="button" className={styles.stepButton} disabled={state.busy} onClick={state.reinspect}>
      {state.action === 'inspect' ? <LoaderCircle className={styles.spinner} size={13} aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}{t('checkAgain')}
    </button> : null}
    {prep?.stale ? <p className={styles.inlineWarning} role="status">
      <TriangleAlert size={14} aria-hidden="true" />
      <span><strong>{t('staleTitle')}</strong> {t('staleBody', { trusted: shortHash(prep.sourceHash), current: shortHash(source?.sourceHash) })}</span>
    </p> : null}
    {nativeInstalled && spotlightIndexed === false ? <p className={styles.inlineWarning} role="status">
      <TriangleAlert size={14} aria-hidden="true" />
      <span><strong>{t('spotlightTitle')}</strong> {t('spotlightBody')}</span>
    </p> : null}
    {remaining ? <div className={extra.runAll}>
      <button type="button" className={extra.runAllButton} disabled={state.busy} onClick={() => { void state.runRemaining(); }}>
        {state.chaining ? <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" /> : <Rocket size={14} aria-hidden="true" />}
        {state.chaining ? t('settingUp') : t(doneCount === 0 ? 'runAll' : 'runRemaining', { count: steps.length - doneCount })}
      </button>
      <small>{t('runAllHint')}</small>
    </div> : null}
    <ol className={styles.steps}>
      {steps.map((step, index) => {
        const stepState = states[index];
        const running = !!step.action && state.action === step.action.kind && stepState !== 'done';
        const detail = stepState === 'done' ? step.doneDetail
          : stepState === 'blocked' ? step.blocked
            : stepState === 'checking' ? t('steps.build.verifying')
              : step.pendingDetail;
        return <li key={step.id} className={styles.step} data-state={stepState} aria-current={stepState === 'current' ? 'step' : undefined}>
          <span className={styles.stepMarker} aria-hidden="true">
            {stepState === 'done' ? <Check size={12} strokeWidth={3} />
              : stepState === 'checking' || running ? <LoaderCircle className={styles.spinner} size={12} />
                : stepState === 'blocked' ? <TriangleAlert size={11} /> : index + 1}
          </span>
          <div className={styles.stepBody}>
            <strong>{stepState === 'checking' ? step.checking : step.label}</strong>
            {detail ? <span>{detail}</span> : null}
            {running ? <NativeStepProgressView kind={step.action!.kind} progress={state.progress} tauri={tauri} /> : null}
            {running && CANCELLABLE_ACTIONS.has(step.action!.kind) ? <button type="button" className={extra.stepCancel} onClick={state.cancelStep}>
              <Square size={11} aria-hidden="true" />{t('cancelStep')}
            </button> : null}
            {stepState === 'current' && step.action && !running ? <button
              type="button"
              className={styles.stepButton}
              disabled={state.busy || step.action.disabled}
              onClick={step.action.run}
            >{step.action.label}</button> : null}
          </div>
        </li>;
      })}
    </ol>
  </section>;
}
