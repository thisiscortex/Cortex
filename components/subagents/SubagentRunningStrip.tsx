'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SubagentRef } from '@/lib/types';
import styles from './subagents.module.css';

export function isSubagentActive(agent: SubagentRef): boolean {
  return agent.status === 'running' || agent.status === 'waiting';
}

function elapsedLabel(startedAt: string | undefined, now: number): string | null {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (!Number.isFinite(started)) return null;
  const seconds = Math.max(0, Math.round((now - started) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/**
 * Ephemeral live status for sub-agents that are still working. Lifecycle
 * events stay out of the parent transcript, so without this the parent turn
 * looks idle while it waits on its children.
 */
export function SubagentRunningStrip({ agents, onView }: { agents: readonly SubagentRef[]; onView: (agent: SubagentRef) => void }) {
  const t = useTranslations('chat');
  const active = agents.filter(isSubagentActive);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active.length]);
  if (!active.length) return null;
  return (
    <div className={styles.runningStrip} role="status" aria-live="polite">
      <span className={styles.runningHeading}>
        <LoaderCircle size={14} strokeWidth={2.2} className={styles.spin} aria-hidden="true" />
        <span>{t('subagentsRunning', { count: active.length })}</span>
      </span>
      <div className={styles.runningChips}>
        {active.map((agent) => {
          const elapsed = elapsedLabel(agent.startedAt, now);
          const status = t(`subagentStatus_${agent.status}`);
          return (
            <button
              type="button"
              key={agent.id}
              className={styles.runningChip}
              onClick={() => onView(agent)}
              title={t('viewSubagentConversation')}
              aria-label={`${agent.label}: ${status}. ${t('viewSubagentConversation')}`}
            >
              <span className={styles.runningDot} aria-hidden="true" />
              <span className={styles.runningIdentity}>
                <span className={styles.runningName}>{agent.label}</span>
                {agent.task && !agent.taskEncrypted ? <span className={styles.runningTask}>{agent.task}</span> : null}
              </span>
              {elapsed && <span className={styles.runningElapsed}>{elapsed}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
