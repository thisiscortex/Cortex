'use client';

// A project session's line under the session name in the chat header (the
// SessionHeader subline): a mark in the state's colour, a short detail, the
// run's steps while it starts, a timer, and a chevron. Clicking it opens Cortex
// Builder on the project; without Builder the line is plain text and has no
// chevron. Presentational only; BuilderStatusBadge and MiniAppStatusLine
// decide what it says.

import type { ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import styles from './projectStatusLine.module.css';

export type ProjectStatusTone = 'loading' | 'running' | 'ready' | 'success' | 'warning' | 'error';

/** Motion for the mark: spin (working), lift (starting), pop (just came up). */
export const projectStatusMark = { spin: styles.spin, lift: styles.lift, pop: styles.pop };

export function ProjectStatusLine({ kind, tone, mark, detail, steps, trailing, title, ariaLabel, onOpen, dismiss }: {
  /** Which project kind, for tests and styling hooks. */
  kind: 'cortex' | 'mini-app';
  tone: ProjectStatusTone;
  mark: ReactNode;
  detail?: string;
  steps?: ReactNode;
  trailing?: string | null;
  title: string;
  ariaLabel: string;
  onOpen?: (() => void) | null;
  dismiss?: { label: string; onClick: () => void } | null;
}) {
  const body = <>
    {/* Keyed by tone so a change replays the mark's entrance. */}
    <span key={tone} className={styles.mark} aria-hidden="true">{mark}</span>
    {detail ? <span className={styles.detail}>{detail}</span> : null}
    {steps}
    {trailing ? <span className={styles.timer}>{trailing}</span> : null}
  </>;
  return (
    <div className={styles.line} data-tone={tone} data-project-status-line={kind}>
      {onOpen ? (
        <button type="button" className={styles.main} onClick={onOpen} aria-label={ariaLabel} title={title}>
          {body}
          <ChevronRight className={styles.open} size={12} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : (
        <span className={styles.main} data-static role="status" aria-label={ariaLabel} title={title}>{body}</span>
      )}
      {dismiss ? (
        <button type="button" className={styles.dismiss} onClick={dismiss.onClick} aria-label={dismiss.label} title={dismiss.label}>
          <X size={12} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
