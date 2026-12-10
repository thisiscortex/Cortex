'use client';

import type { ChatMessage, SubagentRef } from '@/lib/types';
import { useTranslations } from 'next-intl';
import MarkdownMessage from '../markdown/MarkdownMessage';
import styles from './subagents.module.css';

export function SubagentCard({ event, agent, agents, onView }: { event: NonNullable<ChatMessage['subagentEvent']>; agent?: SubagentRef; agents?: readonly SubagentRef[]; onView?: (agent: SubagentRef) => void }) {
  const t = useTranslations('chat');
  const elapsed = event.kind === 'completed' && agent?.startedAt
    ? Math.max(0, Math.round(((agent.completedAt ? Date.parse(agent.completedAt) : Date.now()) - Date.parse(agent.startedAt)) / 1000))
    : null;
  const status = event.kind === 'spawned' ? 'running' : event.kind === 'completed' || event.kind === 'failed' ? event.kind : null;
  const running = event.kind === 'waiting' ? agents?.filter((item) => item.status === 'running' || item.status === 'waiting') || [] : [];
  const waitingText = running.length ? `Waiting for ${running.map((item) => item.label).join(', ')}…` : event.text;
  return (
    <div className={styles.card} role="status" data-subagent-event={event.kind}>
      <span className={styles.icon} aria-hidden="true">↳</span>
      <div className={styles.cardContent}>
        <span>{waitingText}</span>
        {status && <span className={styles.status}> · {status}{elapsed !== null && Number.isFinite(elapsed) ? ` · ${elapsed}s` : ''}</span>}
        {event.kind === 'completed' && agent?.resultPreview && <details><summary>{t('subagentResult')}</summary><MarkdownMessage identity={`subagent:${agent.id}:${agent.startedAt || ''}`} text={agent.resultPreview} variant="compact" /></details>}
      </div>
      {agent && onView && <button className={styles.link} type="button" onClick={() => onView(agent)}>{t('viewSubagentConversation')}</button>}
    </div>
  );
}
