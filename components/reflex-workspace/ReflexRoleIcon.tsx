'use client';

import { Settings, SquareActivity, Zap } from 'lucide-react';
import type { ReflexRole } from '@/lib/reflex-workspace/roles';
import { REFLEX_ROLE_TITLES } from '@/lib/reflex-workspace/roles';
import styles from './reflex-workspace.module.css';

const ICONS: Record<ReflexRole, typeof Settings> = {
  settings: Settings,
  stimulus: Zap,
  action: SquareActivity,
};

/** Marks a sidebar session as one of the three sessions of a Cortex Reflex workspace. */
export function ReflexRoleIcon({ role, workspaceName }: { role: ReflexRole; workspaceName: string }) {
  const Icon = ICONS[role];
  const label = `Cortex Reflex ${workspaceName}: ${REFLEX_ROLE_TITLES[role]}`;
  return (
    <span className={styles.roleBadge} title={label}>
      <Icon size={15} strokeWidth={2.2} aria-label={label} />
    </span>
  );
}
