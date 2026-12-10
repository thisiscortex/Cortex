'use client';

// What the last source sync did with Builder's GitHub Actions release workflows.
// The Windows installer of every release is built by those workflows, so a sync
// that could not push them, or that GitHub has not accepted as runnable, is
// shown here rather than surfacing later as a Windows build that never starts.

import { Check, TriangleAlert } from 'lucide-react';
import styles from './builder.module.css';
import type { BuilderSyncWorkflows } from './types';

interface SyncWorkflowsNoticeProps {
  workflows: BuilderSyncWorkflows | null;
  repository: string | null;
  onOpenUrl: (url: string) => void;
}

/** null when the sync never tried (the login has no "workflow" permission). */
export function syncWorkflowProblems(workflows: BuilderSyncWorkflows | null): string[] {
  if (!workflows) {
    return ['Your GitHub login has no "workflow" permission, so Builder did not add its release workflows. Releases will only include the macOS installer. Reconnect GitHub with the workflow permission, then sync again.'];
  }
  if (!workflows.pushed) return [workflows.reason || 'GitHub refused the release workflows. The rest of the source was synced.'];
  return workflows.github?.problems || [];
}

export function SyncWorkflowsNotice({ workflows, repository, onOpenUrl }: SyncWorkflowsNoticeProps) {
  const problems = syncWorkflowProblems(workflows);
  if (!problems.length) {
    return (
      <div className={styles.notice}>
        <Check size={15} aria-hidden />
        <span>
          GitHub Actions is ready: {(workflows?.included || []).join(' and ')} are active, so each release also gets a Windows app and installer.
        </span>
      </div>
    );
  }
  return (
    <div className={styles.guide} role="status">
      <p className={styles.guideLead}>
        <TriangleAlert size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 6 }} />
        Windows builds are not set up yet
      </p>
      {problems.map((problem) => <div key={problem} className={styles.guideHint}>{problem}</div>)}
      {repository ? (
        <div className={styles.guideActions}>
          <button type="button" className={styles.button} onClick={() => onOpenUrl(`https://github.com/${repository}/actions`)}>
            Open Actions on GitHub
          </button>
        </div>
      ) : null}
    </div>
  );
}
