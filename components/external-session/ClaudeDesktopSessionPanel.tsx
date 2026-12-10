'use client';
import { useTranslations } from 'next-intl';
import { ApprovalInline } from '../chat/composites/ApprovalBanner';
import type { DesktopRuntime } from '@/lib/external-session/types';
import styles from './external-session.module.css';

export default function ClaudeDesktopSessionPanel({ runtime, busy, error, onAction }: {
  runtime: DesktopRuntime | null; busy: boolean; error: string | null; onAction: (action: string, controlId?: string) => Promise<void>;
}) {
  const t = useTranslations('externalSession');
  if (!runtime?.permission && !error) return null;
  const permission = runtime?.permission;
  const hook = permission?.source === 'hook';
  const lines = permission?.body.split('\n') ?? [];
  const questionEnd = lines.findIndex(line => line.trim() === '?');
  const title = questionEnd >= 0 ? lines.slice(0, questionEnd + 1).join(' ').replace(/\s+/g, ' ').trim() : permission?.title ?? t('permission');
  const reason = questionEnd >= 0 ? lines.slice(questionEnd + 1).join('\n') : permission?.body;
  const commandIndex = lines.findIndex(line => line.trim() === 'This command requires approval');
  const command = permission?.title === 'Permission request: run' && commandIndex >= 0 ? lines.slice(commandIndex + 1).join('\n') : undefined;
  return (
    <>
      {permission && (
        <ApprovalInline approval={hook ? { kind: permission.kind ?? 'tool', command: permission.command, reason: permission.reason,
          title: permission.kind === 'command' ? t('wantsCommand') : t('wantsTool', { tool: [permission.toolName, permission.target].filter(Boolean).join(': ') }) }
          : { kind: command ? 'command' : 'tool', title, command, reason }}
          availableDecisions={permission.decisions} disabled={busy}
          onDecision={decision => void onAction(decision, permission.requestId)} />
      )}
      {permission && !permission.decisions.length && <p className={styles.notice}>{t('reviewInDesktop')}
        <button type="button" onClick={() => void onAction('open_desktop')}>{t('openDesktop')}</button></p>}
      {error && <p className={styles.notice} role="alert">{error}</p>}
    </>
  );
}
