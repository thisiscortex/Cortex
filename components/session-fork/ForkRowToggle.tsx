'use client';

import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './session-fork.module.css';

/** Shows or hides a session's forks without opening the session itself. */
export function ForkRowToggle({ collapsed, holdsActive = false, onToggle }: {
  readonly collapsed: boolean;
  /** The open session is a fork hidden under this collapsed row. */
  readonly holdsActive?: boolean;
  readonly onToggle: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  const Icon = collapsed ? ChevronRight : ChevronDown;
  const label = t(holdsActive ? 'showForksSelectedInside' : collapsed ? 'showForks' : 'hideForks');
  return (
    <button
      type="button"
      className={`${styles.forkRowToggle}${holdsActive ? ` ${styles.forkRowToggleHoldsActive}` : ''}`}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon size={12} strokeWidth={2.2} aria-hidden />
    </button>
  );
}
