'use client';

// The project bar every project session shows, with one button set in one
// order whatever it builds: name + state dot, Run (Reload once it runs), Stop,
// Code, Debug, then the project's ship action (Release for Cortex, Install /
// Open app / Update for a mini app). The run itself comes from a
// ProjectRunController (projectRun.ts).

import type { ReactNode } from 'react';
import { Bug, Code2, Play, RefreshCw, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ProjectBarButton, ProjectSessionBar } from './ProjectSessionBar';
import { projectRunShowsStart, projectRunStateKey, projectRunTone, type ProjectRunController } from './projectRun';

interface ProjectRunBarProps {
  /** Accessible name of the bar. */
  label: string;
  /** Small uppercase kind: "Cortex" or "Mini app". */
  kicker: string;
  /** Chip after the kicker. */
  kickerBadge?: ReactNode;
  name: string;
  /** Hover text for the name; the run's target is added to it. */
  title?: string;
  run: ProjectRunController;
  /** Hover text for Code. */
  codeLabel: string;
  /** Hover text for Debug when it is not DevTools (a native app's process logs). */
  debugLabel?: string;
  onCode: () => void;
  /** The ship action, last in the row. */
  ship?: ReactNode;
  /** Blocks every action, e.g. while the agent answers. */
  disabled?: boolean;
  /** A note shown when nothing failed, such as a pending capability. */
  note?: { text: string; title?: string } | null;
}

export function ProjectRunBar({ label, kicker, kickerBadge, name, title, run, codeLabel, debugLabel, onCode, ship, disabled = false, note }: ProjectRunBarProps) {
  const t = useTranslations('projectBar');
  const stateText = t(`state.${projectRunStateKey(run)}`);
  const showStart = projectRunShowsStart(run);
  const inFlight = run.pending !== null || run.state === 'starting' || run.state === 'stopping';
  const blocked = disabled || !run.available;
  const canStop = !run.pending && (run.state === 'running' || run.state === 'failed' || run.state === 'starting');
  const hover = (run.target && !title?.includes(run.target) ? [title, run.target] : [title]).filter(Boolean).join(' · ') || undefined;

  return (
    <ProjectSessionBar
      label={label}
      kicker={kicker}
      kickerBadge={kickerBadge}
      name={name}
      title={hover}
      badge={{ text: stateText, tone: projectRunTone(run), dotOnly: true }}
      actionsLabel={t('actions')}
      note={run.error ? { text: run.error, error: true } : note ?? null}
    >
      {showStart
        ? <ProjectBarButton primary label={t('run')} icon={<Play size={14} fill="currentColor" aria-hidden="true" />} busy={run.pending === 'start'} disabled={blocked || inFlight} onClick={() => run.act('start')} />
        : <ProjectBarButton primary label={t('reload')} icon={<RefreshCw size={14} aria-hidden="true" />} busy={run.pending === 'restart' || inFlight} disabled={blocked || inFlight} onClick={() => run.act('restart')} />}
      <ProjectBarButton label={t('stop')} icon={<Square size={13} fill="currentColor" aria-hidden="true" />} busy={run.pending === 'stop'} disabled={blocked || !canStop} onClick={() => run.act('stop')} />
      <ProjectBarButton label={codeLabel} icon={<Code2 size={14} aria-hidden="true" />} disabled={disabled} onClick={onCode} />
      <ProjectBarButton label={debugLabel ?? t('debug')} icon={<Bug size={14} aria-hidden="true" />} disabled={blocked || !run.debug} onClick={() => run.debug?.()} />
      {ship}
    </ProjectSessionBar>
  );
}
