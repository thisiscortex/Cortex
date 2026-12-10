'use client';

import { useEffect, useRef } from 'react';
import type { SubagentRef } from '@/lib/types';
import { ChevronDown, ChevronRight, LoaderCircle, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './subagents.module.css';

export function SubagentTree({ agents, onView }: { agents: SubagentRef[]; onView: (agent: SubagentRef) => void }) {
  const t = useTranslations('chat');
  const rootRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current?.open && !rootRef.current.contains(event.target as Node)) rootRef.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && rootRef.current?.open) rootRef.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
  if (!agents.length) return null;
  const running = agents.filter((agent) => agent.status === 'running' || agent.status === 'waiting').length;
  return <details ref={rootRef} className={styles.tree}>
    <summary className={styles.treeSummary} aria-label={`${t('subagents')}: ${agents.length}`} title={t('subagents')}>
      {running
        ? <LoaderCircle size={14} className={styles.spin} aria-hidden="true" />
        : <UsersRound size={14} aria-hidden="true" />}
      <span className={styles.treeLabel}>{running ? t('subagentsRunning', { count: running }) : t('subagents')}</span>
      <span className={running ? styles.treeRunningCount : styles.treeCount}>{running || agents.length}</span>
      <ChevronDown className={styles.treeToggleChevron} size={13} aria-hidden="true" />
    </summary>
    <div className={styles.treeRows}>
      {agents.map((agent) => {
        const status = t(`subagentStatus_${agent.status}`);
        return <button
          type="button"
          key={agent.id}
          className={styles.treeButton}
          onClick={() => { if (rootRef.current) rootRef.current.open = false; onView(agent); }}
          aria-label={`${agent.label}: ${status}. ${t('viewSubagentConversation')}`}
          title={t('viewSubagentConversation')}
        >
          <span className={styles.treeIdentity}>
            <span className={styles.treeName}>{agent.label}</span>
            {agent.task && !agent.taskEncrypted ? <span className={styles.treeTask}>{agent.task}</span> : null}
          </span>
          <span className={styles.treeStatus} data-status={agent.status}>
            {status}
          </span>
          <ChevronRight className={styles.treeChevron} size={14} aria-hidden="true" />
        </button>;
      })}
    </div>
  </details>;
}
