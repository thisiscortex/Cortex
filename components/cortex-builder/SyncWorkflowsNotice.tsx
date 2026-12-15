'use client';

// What the last source sync did with Builder's GitHub Actions release workflows.
// The Windows installer of every release is built by those workflows, so a sync
// that could not push them, or that GitHub has not accepted as runnable, is
// shown here rather than surfacing later as a Windows build that never starts.

import { Check, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './builder.module.css';
import type { BuilderSyncWorkflows } from './types';

interface SyncWorkflowsNoticeProps {
  workflows: BuilderSyncWorkflows | null;
  repository: string | null;
  onOpenUrl: (url: string) => void;
}

/** null when the sync never tried (the login has no "workflow" permission). */
export function syncWorkflowProblems(
  workflows: BuilderSyncWorkflows | null,
  t: (key: 'syncNoWorkflowPerm' | 'syncWorkflowsRefused') => string,
): string[] {
  if (!workflows) {
    return [t('syncNoWorkflowPerm')];
  }
  if (!workflows.pushed) return [workflows.reason || t('syncWorkflowsRefused')];
  return workflows.github?.problems || [];
}

export function SyncWorkflowsNotice({ workflows, repository, onOpenUrl }: SyncWorkflowsNoticeProps) {
  const t = useTranslations('cortexBuilder');
  const tr = (key: 'syncNoWorkflowPerm' | 'syncWorkflowsRefused') => t(key);
  const problems = syncWorkflowProblems(workflows, tr);
  if (!problems.length) {
    return (
      <div className={styles.notice}>
        <Check size={15} aria-hidden />
        <span>
          {t('syncActionsReady', { list: (workflows?.included || []).join(t('syncListAnd')) })}
        </span>
      </div>
    );
  }
  return (
    <div className={styles.guide} role="status">
      <p className={styles.guideLead}>
        <TriangleAlert size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 6 }} />
        {t('syncWinNotSetup')}
      </p>
      {problems.map((problem) => <div key={problem} className={styles.guideHint}>{problem}</div>)}
      {repository ? (
        <div className={styles.guideActions}>
          <button type="button" className={styles.button} onClick={() => onOpenUrl(`https://github.com/${repository}/actions`)}>
            {t('syncOpenActions')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
