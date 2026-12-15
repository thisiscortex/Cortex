'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRight, Settings, Square } from 'lucide-react';
import type { MessageChangeSummary, ToolUse } from '@/lib/types';

interface VoiceWorkChipProps {
  toolUses?: readonly ToolUse[];
  changeSummary?: MessageChangeSummary | null;
  /** Existing ToolUseView rows supplied by ChatView, kept unchanged. */
  children: ReactNode;
  startedAt?: number;
  completedAt?: number;
  latestStep?: string;
  state?: 'running' | 'queued' | 'stopping';
  onStop?: () => void;
}

/** A turn-level disclosure that leaves the caller's tool rendering untouched. */
function formatElapsed(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1_000));
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

export default function VoiceWorkChip({
  toolUses, changeSummary, children, startedAt, completedAt, latestStep, state, onStop }: VoiceWorkChipProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('voice');
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const bodyId = useId();
  const stepCount = toolUses?.length ?? 0;
  const rawFileCount = changeSummary?.summary.files ?? 0;
  const fileCount = Number.isFinite(rawFileCount) ? Math.max(0, Math.trunc(rawFileCount)) : 0;
  useEffect(() => {
    if (!startedAt || completedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [completedAt, startedAt]);
  const elapsed = startedAt ? formatElapsed((completedAt || now) - startedAt) : '';
  const stateLabel = state === 'queued' ? t('queued') : state === 'stopping' ? t('stopping') : '';
  const workLabel = stepCount === 0 && fileCount === 0
    ? t('working')
    : [t('steps', { count: stepCount }), fileCount > 0 ? t('filesChanged', { count: fileCount }) : '']
      .filter(Boolean).join(' · ');
  const summary = [elapsed, stateLabel || latestStep || workLabel].filter(Boolean).join(' · ');

  return (
    <div className={`turn-activity voice-work-chip${open ? ' open' : ''}`}>
      <button
        type="button"
        className="turn-activity-toggle voice-work-chip-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <Settings className="voice-work-chip-icon" size={18} strokeWidth={2.1} aria-hidden="true" />
        <span className="turn-activity-copy">
          <span className="turn-activity-title">{summary}</span>
        </span>
        <ChevronRight className="turn-activity-chevron" size={15} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {onStop && state !== 'stopping' && completedAt === undefined ? (
        <button type="button" className="voice-work-chip-stop" onClick={onStop} aria-label={t("stopVoiceTask")}>
          <Square size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          {ui('stop')}
        </button>
      ) : null}
      {open ? (
        <div id={bodyId} className="turn-activity-body voice-work-chip-body">
          <div className="turn-activity-timeline">{children}</div>
        </div>
      ) : null}
    </div>
  );
}
