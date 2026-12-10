'use client';

// Step 5, Publish: the same view as Cortex's. A release
// in progress shows one lane per platform, the next release offers the safety
// check and the publish action, and a published release lists its installers.
// The macOS DMG is built on this Mac; the Windows installer (.exe) is built on
// GitHub Actions and joins the same release. The Builder Pass link opens the
// Cortex site in the external browser.

import { useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { miniAppCheckFixable } from '@/lib/builder/miniapps/fix-request';
import { BuilderReleaseProgress } from '../BuilderReleaseProgress';
import { BuilderReleaseResult } from '../BuilderReleaseResult';
import { NextReleasePanel } from '../NextReleasePanel';
import builder from '../builder.module.css';
import { MiniAppAskFix } from './MiniAppAskFix';
import { StoreSubmitSection } from './StoreSubmitSection';
import styles from './miniApp.module.css';
import type { MiniAppSummary } from './useMiniApps';
import type { MiniAppReleaseHook, MiniAppReleaseOptions } from './useMiniAppRelease';

interface MiniAppPublishStepProps {
  selected: MiniAppSummary | null;
  release: MiniAppReleaseHook;
  options: MiniAppReleaseOptions;
  onChange: () => void;
  onOpenUrl: (url: string) => Promise<void>;
  /** Hands a failed check of the built app to the agent. */
  onAskFix: (problem: string) => void;
}

export function MiniAppPublishStep({ selected, release, options, onChange, onOpenUrl, onAskFix }: MiniAppPublishStepProps) {
  const t = useTranslations('cortexBuilderMiniApp');
  const logRef = useRef<HTMLDivElement | null>(null);
  const { job, busy, active } = release;
  const windowsHost = release.platform === 'win32';
  const running = job?.state === 'running';
  const open = (url: string) => { void onOpenUrl(url); };
  const builds = windowsHost ? ['Windows x64 · .exe'] : [
    `macOS DMG · ${options.macArch === 'both' ? 'Apple Silicon + Intel' : options.macArch === 'arm64' ? 'Apple Silicon' : 'Intel'}`,
    ...(options.signed ? ['Signed'] : []),
    ...(options.buildWindows ? ['Windows installer'] : []),
    ...(options.storePackage ? ['App Store package'] : []),
  ];
  const publish = () => { void release.publish(options); };

  return (
    <section className={builder.section}>
      {release.error ? <div className={styles.generateError} role="alert">{release.error}</div> : null}

      {job && job.state !== 'completed' ? (
        <BuilderReleaseProgress
          job={job}
          windowsHost={job.buildDmg === false}
          busy={busy !== null}
          logRef={logRef}
          onOpenUrl={open}
          onStop={() => { void release.stop(); }}
          onRetry={publish}
          onCancelWindows={() => { void release.stop(); }}
        />
      ) : null}

      {job?.state === 'error' && selected && miniAppCheckFixable(job.error) ? <MiniAppAskFix onAsk={() => onAskFix(job.error!)} /> : null}

      {!running ? (
        <NextReleasePanel
          candidate={release.candidate}
          publishedTag={job?.state === 'completed' ? job.tag : null}
          preflight={release.preflight}
          options={builds}
          checking={busy === 'preflight'}
          publishing={busy === 'publish'}
          disabled={!release.platform || !selected?.entry || busy !== null || active}
          onRunCheck={() => { void release.check(options); }}
          onPublish={publish}
          onChange={onChange}
        />
      ) : null}

      {job?.state === 'completed' ? (
        <>
          <div className={builder.sectionLabel}>{t('latestRelease')}</div>
          <BuilderReleaseResult
            job={job}
            busy={busy !== null}
            logRef={logRef}
            macLabel={`${job.macArch === 'x64' ? 'Intel' : job.macArch === 'arm64' ? 'Apple Silicon' : 'Apple Silicon + Intel'} · built on this Mac`}
            onOpenUrl={open}
            onRetryWindows={() => { void release.retryWindows(); }}
            onCancelWindows={() => { void release.stop(); }}
          />
        </>
      ) : null}

      {selected && !running && !windowsHost ? (
        <StoreSubmitSection
          sourceKey={selected.key}
          releaseTag={job?.state === 'completed' ? job.tag : null}
          disabled={busy !== null || active}
          onOpenOptions={onChange}
          onAskFix={onAskFix}
        />
      ) : null}
    </section>
  );
}
