'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { GitFork } from 'lucide-react';
import type { ChatMessage } from '@/lib/types';
import { createSessionForkMessageCutoff, type SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';

export function ForkFromHereButton({
  message, onFork }: {
  readonly message: ChatMessage;
  readonly onFork: (cutoff: SessionForkMessageCutoff) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionFork');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const select = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { onFork(await createSessionForkMessageCutoff(message)); }
    catch { setError('Could not select this turn. Try again.'); }
    finally { setBusy(false); }
  };
  return <button type="button" className="msg-export-btn" title={error ?? ui('forkFromHere')}
    aria-label={t("forkFromHere")} disabled={busy} onClick={() => void select()}>
    <GitFork size={15} strokeWidth={2.2} aria-hidden="true" />
  </button>;
}
