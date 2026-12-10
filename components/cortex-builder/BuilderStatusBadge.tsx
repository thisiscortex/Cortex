'use client';

// The Builder session's status line, under the session name in the chat
// header (SessionHeader's subline). One short line, in this order of priority:
//   1. a release in progress: spinner, phase and elapsed time;
//   2. the development app starting, restarting or stopping: its named steps
//      and the time, or "failed" until the user dismisses it;
//   3. the release status (unsynced changes, v0.0.17 ready to release, …).
// The hammer and the chevron say "Cortex Builder, open it"; the longer story
// (the full tag, the URL, the error log) is in the hover text. Clicking the
// line opens Cortex Builder.

import { useEffect, useState } from 'react';
import { Check, CircleAlert, Hammer, LoaderCircle, Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { BuilderStatus } from './types';
import { useDevelopRun } from './useDevelopRun';
import { useDevelopRunView, type DevelopRunTone } from './useDevelopRunView';
import { DevelopRunSteps } from './DevelopRunSteps';
import { ProjectStatusLine, projectStatusMark as motion, type ProjectStatusTone } from '../session-workspace/project-bar/ProjectStatusLine';

type SummaryTone = ProjectStatusTone;

export function formatBuilderPhase(phase: string, t: any): string {
  return phase
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || t('phasePreparing');
}

/** `cortex-v0.0.17` → `v0.0.17`: the product prefix is the target the user
 *  already knows; the full tag stays in the hover text. */
export function shortReleaseTag(tag: string): string {
  return tag.match(/(?:^|-)(v\d[\w.-]*)$/)?.[1] ?? tag;
}

export function builderStatusSummary(status: BuilderStatus | null, t: any): {
  tone: SummaryTone;
  detail: string;
} {
  if (!status) return { tone: 'loading', detail: t('statusChecking') };
  const { confirmation, job } = status;
  if (job?.state === 'running') {
    return { tone: 'running', detail: t('statusRunning', { phase: formatBuilderPhase(job.phase, t) }) };
  }
  if (confirmation?.status === 'pending' || confirmation?.status === 'confirming') {
    return { tone: 'warning', detail: t('statusConfirming', { tag: shortReleaseTag(confirmation.tag) }) };
  }
  if (job?.state === 'error') return { tone: 'error', detail: t('statusError', { phase: formatBuilderPhase(job.phase, t) }) };
  if (job?.state === 'stopped') return { tone: 'warning', detail: t('statusStopped') };
  if (!status.workspace.ready) return { tone: 'error', detail: t('statusWorkspaceReady') };
  if (!status.auth.connected) return { tone: 'ready', detail: t('statusAuth') };
  if (!status.selectedRepository) return { tone: 'ready', detail: t('statusSelectRepo') };
  if (!status.sourceSync) return { tone: 'ready', detail: t('statusSourceSync') };
  // A preflight always proposes the next tag, even if its source SHA is already
  // published. Only advertise a new release when the candidate contains new
  // code; otherwise a completed job is the current state, not a stale stage.
  const completedJob = job?.state === 'completed' ? job : null;
  if (status.releaseCandidate && (!completedJob || status.releaseCandidate.commit !== completedJob.commit)) {
    return { tone: 'ready', detail: t('statusReadyRelease', { tag: shortReleaseTag(status.releaseCandidate.tag) }) };
  }
  if (status.workspace.dirtyFiles > 0) return { tone: 'warning', detail: t('statusDirty') };
  if (completedJob) return { tone: 'success', detail: t('statusSuccess') };
  return { tone: 'ready', detail: t('statusDefaultReady') };
}

function seconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function minutes(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const DEV_TONE: Record<DevelopRunTone, SummaryTone> = {
  running: 'running',
  success: 'success',
  error: 'error',
  stopped: 'ready',
};

/** The current time, ticking once a second while `active`. */
function useSecondClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(clock);
  }, [active]);
  return now;
}

export function BuilderStatusBadge({
  status,
  onOpen,
}: {
  status: BuilderStatus | null;
  onOpen: () => void;
}) {
  const t = useTranslations('cortexBuilder');
  const summary = builderStatusSummary(status, t);
  const hasDev = !!status?.targets.find((target) => target.id === status.activeTargetId)?.hasDev;
  const { run } = useDevelopRun(hasDev ? status?.developRun : null, hasDev);
  const devView = useDevelopRunView(hasDev ? run : null);
  const releasing = status?.job?.state === 'running' ? status.job : null;
  const now = useSecondClock(!!releasing);

  const fullTag = status?.confirmation?.tag ?? status?.releaseCandidate?.tag ?? null;
  let tone: SummaryTone = summary.tone;
  let detail = summary.detail;
  let hover = fullTag && summary.detail.includes(shortReleaseTag(fullTag)) ? `${summary.detail} (${fullTag})` : summary.detail;
  let trailing: string | null = null;
  let mark = summary.tone === 'running' || summary.tone === 'loading'
    ? <LoaderCircle size={12} strokeWidth={2.4} className={motion.spin} />
    : summary.tone === 'error' ? <CircleAlert size={12} strokeWidth={2.4} /> : <Hammer size={12} strokeWidth={2.4} />;
  let steps = null;

  if (releasing) {
    trailing = minutes(now - releasing.startedAt);
  } else if (devView) {
    tone = DEV_TONE[devView.tone];
    const time = seconds(devView.elapsedMs);
    const current = devView.steps.find((step) => step.state === 'active');
    if (devView.live && current) {
      // In flight: the named steps are the story (✓ Pick port ◌ Launch ○ Ready),
      // so no separate detail text.
      detail = '';
      hover = `${t(devView.title === 'restarting' ? 'devRunRestarting' : 'devRunStarting')} · ${devView.detail}`;
      trailing = time;
      steps = <DevelopRunSteps steps={devView.steps} fill={devView.fill} live={devView.live} />;
    } else if (devView.title === 'started' || devView.title === 'restarted') {
      detail = t('devRunReady');
      hover = `${t(devView.title === 'started' ? 'devRunStarted' : 'devRunRestarted', { time })} · ${devView.detail}`;
      trailing = time;
    } else {
      detail = t(devView.title === 'failed' ? 'devRunFailed' : devView.title === 'stopped' ? 'devRunStopped' : 'devRunStopping');
      hover = devView.error ? `${detail}\n${devView.error}\n${t('devRunHint')}` : detail;
      trailing = devView.live ? time : null;
    }
    // The rocket lifts while the app starts (the active step has the spinner)
    // and pops once when it is up.
    mark = devView.tone === 'error' ? <CircleAlert size={12} strokeWidth={2.4} />
      : devView.tone === 'success' ? <Check size={12} strokeWidth={3} className={motion.pop} />
        : <Rocket size={12} strokeWidth={2.4} className={devView.live ? motion.lift : undefined} />;
  }

  return (
    <ProjectStatusLine
      kind="cortex"
      tone={tone}
      mark={mark}
      detail={detail}
      steps={steps}
      trailing={trailing}
      title={`${t('cortexBuilderTitle')} · ${hover}`}
      ariaLabel={t('openCortexBuilderAria', { detail: detail || hover })}
      onOpen={onOpen}
      dismiss={devView?.dismiss ? { label: t('devRunDismiss'), onClick: devView.dismiss } : null}
    />
  );
}

export default BuilderStatusBadge;
