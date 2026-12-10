'use client';

// The bar below a session's composer that names the project the session builds
// and holds its run/inspect actions. One shell for every kind of project
// session: a Mini app (installed-apps/MiniAppSessionBar) and a Cortex Builder
// session (cortex-builder/BuilderSessionBar) fill it with their own actions.

import type { MouseEvent, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import styles from './projectSessionBar.module.css';
import { useProjectBarFit } from './useProjectBarFit';

export type ProjectBarTone = 'idle' | 'busy' | 'live' | 'error' | 'accent';

interface ProjectSessionBarProps {
  /** Accessible name of the bar, e.g. "Mini app project actions". */
  label: string;
  /** Small uppercase kind, e.g. "Mini app" or "Cortex Builder". */
  kicker: string;
  /** Small chip pinned on the bar's top-left border, e.g. the Builder Pass state; it takes no width. */
  kickerBadge?: ReactNode;
  name: string;
  /** Hover text for the name, such as the entry path. */
  title?: string;
  /** State badge; `dotOnly` shows just the coloured dot, with the text as its name. */
  badge?: { text: string; tone: ProjectBarTone; dot?: boolean; dotOnly?: boolean };
  actionsLabel: string;
  /** Short trailing note, such as a refusal or a pending capability. */
  note?: { text: string; title?: string; error?: boolean } | null;
  children: ReactNode;
}

export function ProjectSessionBar({ label, kicker, kickerBadge, name, title, badge, actionsLabel, note, children }: ProjectSessionBarProps) {
  const { ref, compact } = useProjectBarFit();
  return (
    <section ref={ref} className={styles.bar} aria-label={label} data-project-session-bar data-compact={compact || undefined}>
      {kickerBadge ? <span className={styles.cornerBadge}>{kickerBadge}</span> : null}
      <div className={styles.identity} title={title}>
        <span className={styles.kicker}>{kicker}</span>
        <strong>{name}</strong>
        {badge?.dotOnly ? (
          <span className={styles.stateDot} data-tone={badge.tone} role="img" aria-label={badge.text} title={badge.text} />
        ) : badge ? (
          <span className={styles.badge} data-tone={badge.tone} title={badge.text}>
            {badge.dot ? <span className={styles.dot} aria-hidden="true" /> : null}
            {badge.text}
          </span>
        ) : null}
      </div>
      <div className={styles.actions} role="group" aria-label={actionsLabel}>
        {children}
      </div>
      {note ? (
        <span className={note.error ? styles.error : styles.note} title={note.title ?? note.text} role={note.error ? 'alert' : undefined}>
          {note.text}
        </span>
      ) : null}
    </section>
  );
}

interface ProjectBarButtonProps {
  label: string;
  icon: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  /** The highlighted main action; it also shows its label. */
  primary?: boolean;
  /** Shows a spinner in place of the icon while the click is in flight. */
  busy?: boolean;
  /** Shows the label beside the icon even when not primary. */
  showLabel?: boolean;
  /** Hover text when it should say more than the label. */
  title?: string;
  /** An extra class for a one-off look, such as the Builder Pass call to action. */
  className?: string;
}

export function ProjectBarButton({ label, icon, onClick, disabled = false, primary = false, busy = false, showLabel = false, title, className }: ProjectBarButtonProps) {
  return (
    <button
      type="button"
      data-pass-cta={className?.includes('passCta') || undefined}
      className={[primary ? styles.primary : '', className ?? ''].filter(Boolean).join(' ') || undefined}
      disabled={disabled}
      onClick={onClick}
      title={title ?? label}
      aria-label={primary || showLabel ? undefined : label}
    >
      {busy ? <Loader2 size={13} className={styles.spin} aria-hidden="true" /> : icon}
      {primary || showLabel ? <span>{label}</span> : null}
    </button>
  );
}
