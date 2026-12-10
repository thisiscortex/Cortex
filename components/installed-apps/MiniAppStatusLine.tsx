'use client';

// A mini app session's line under the session name, the counterpart of
// Cortex Builder's (BuilderStatusBadge), from the same useMiniAppSession run as
// the project bar:
//   1. the app failing to start or to answer: the error, red;
//   2. starting or reloading: the steps (◌ Launch ○ Ready) and a filling bar;
//   3. stopping;
//   4. otherwise Running (amber "Older build" when the native process runs an
//      earlier source) or Not running.
// Clicking it opens Cortex Builder on this mini app, like the bar's Release,
// or the run's log when it failed.

import { CircleAlert, LoaderCircle, Play, Rocket, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DevelopRunSteps } from '../cortex-builder/DevelopRunSteps';
import type { DevelopRunView } from '../cortex-builder/useDevelopRunView';
import { ProjectStatusLine, projectStatusMark as motion, type ProjectStatusTone } from '../session-workspace/project-bar/ProjectStatusLine';
import type { MiniAppSession } from './useMiniAppSession';

const LAUNCH_STEPS: DevelopRunView['steps'] = [{ id: 'launching', state: 'active' }, { id: 'ready', state: 'idle' }];

export function MiniAppStatusLine({ session, onOpenBuilder }: { session: MiniAppSession; onOpenBuilder?: (() => void) | null }) {
  const t = useTranslations('projectBar');
  const { run } = session;
  const starting = run.pending === 'start' || run.pending === 'restart' || run.state === 'starting';
  const stopping = run.pending === 'stop' || run.state === 'stopping';

  let tone: ProjectStatusTone = 'ready';
  let mark = <Square size={10} strokeWidth={2.4} />;
  let detail = t('state.idle');
  let hover = detail;
  let steps = null;

  if (run.error) {
    tone = 'error';
    mark = <CircleAlert size={12} strokeWidth={2.4} />;
    detail = t('state.failed');
    hover = `${detail}\n${run.error}`;
  } else if (starting) {
    tone = 'running';
    mark = <Rocket size={12} strokeWidth={2.4} className={motion.lift} />;
    detail = '';
    hover = t(run.pending === 'restart' ? 'state.reloading' : 'state.starting');
    steps = <DevelopRunSteps steps={LAUNCH_STEPS} fill={0.5} live />;
  } else if (stopping) {
    tone = 'loading';
    mark = <LoaderCircle size={12} strokeWidth={2.4} className={motion.spin} />;
    detail = t('state.stopping');
    hover = detail;
  } else if (run.state === 'running') {
    tone = run.stale ? 'warning' : 'success';
    mark = <Play size={11} strokeWidth={2.4} fill="currentColor" className={motion.pop} />;
    detail = t(run.stale ? 'state.stale' : 'state.running');
    hover = run.target ? `${detail} · ${run.target}` : detail;
  }

  const failedOpensLog = !!run.error && !!run.debug;
  return (
    <ProjectStatusLine
      kind="mini-app"
      tone={tone}
      mark={mark}
      detail={detail}
      steps={steps}
      // A failed run opens its log; otherwise the line opens Builder.
      title={failedOpensLog ? `${t('openLog')} · ${session.appName} · ${hover}` : onOpenBuilder ? `${t('openInBuilder')} · ${session.appName} · ${hover}` : `${session.appName} · ${hover}`}
      ariaLabel={failedOpensLog ? `${t('openLog')} · ${session.appName} · ${detail || hover}` : onOpenBuilder ? `${t('openInBuilder')} · ${session.appName} · ${detail || hover}` : `${session.appName} · ${detail || hover}`}
      onOpen={failedOpensLog ? run.debug : onOpenBuilder}
    />
  );
}
