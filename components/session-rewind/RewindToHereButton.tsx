'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { LoaderCircle, Undo2 } from 'lucide-react';
import type { ChatMessage } from '@/lib/types';
import { createSessionForkMessageCutoff, sessionForkMessageIdentity } from '@/lib/session-fork/message-cutoff';
import type { SessionRewindTarget } from '@/lib/session-rewind/types';
import styles from './session-rewind.module.css';

/** Icon action on a user row: rewind the session to before it. */
export function RewindToHereButton({
  message, kind, prompt, onRewind }: {
  readonly message: ChatMessage;
  readonly kind: SessionRewindTarget['kind'];
  readonly prompt: string;
  readonly onRewind: (target: SessionRewindTarget) => Promise<void> | void;
}) {
  const t = useTranslations('sessionRewind');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const select = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onRewind({ kind, selection: await createSessionForkMessageCutoff(message), identity: sessionForkMessageIdentity(message), prompt });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className={busy ? `msg-export-btn ${styles.busy}` : 'msg-export-btn'}
    title={error ?? (busy ? t('busy') : t('hint'))}
    aria-label={busy ? t('busy') : t('label')} aria-busy={busy || undefined} disabled={busy} onClick={() => void select()}>
    {busy
      ? <><LoaderCircle className={styles.spinner} size={14} strokeWidth={2.2} aria-hidden="true" /><span>{t('busy')}</span></>
      : <Undo2 size={15} strokeWidth={2.2} aria-hidden="true" />}
  </button>;
}
