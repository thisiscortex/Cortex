'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { AppOverlay } from '../NativeViewOcclusion';
import { providerLabel } from '../session-workspace/providerInfo';
import styles from '../session-fork/session-fork.module.css';
import { prepareContinuation } from './prepareContinuation';

// Names the attachment explicitly: "this conversation" alone reads as the new,
// empty session, and the model answers without opening the file.
export const CONTINUE_CONVERSATION_PROMPT = 'Read the attached JSONL file — it is the full transcript of a previous conversation — then continue that conversation here from where it left off.';

export interface ContinueSessionSource {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
  readonly title: string;
}

export interface PreparedContinuation {
  readonly provider: EngineKind;
  readonly cwd: string | undefined;
  readonly transcript: File;
  readonly sourceTitle: string;
  readonly handoffPrompt?: string;
  readonly handoffAutoStart?: boolean;
}

/**
 * Picks a provider for a fresh session that picks up where another left off.
 * The source transcript is attached to the new draft as JSONL; nothing is sent
 * until the user presses Send.
 */
export function ContinueSessionDialog({ source, onClose, onPrepared }: {
  readonly source: ContinueSessionSource;
  readonly onClose: () => void;
  readonly onPrepared: (continuation: PreparedContinuation) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionContinue');
  const [targetProvider, setTargetProvider] = useState<EngineKind>(source.provider);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const prepare = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onPrepared(await prepareContinuation(source, targetProvider));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not prepare the conversation.');
      setBusy(false);
    }
  };

  return <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="continue-session-title">
      <header>
        <div>
          <h2 id="continue-session-title">{t('continueConversation')}</h2>
          <p>{source.title}</p>
        </div>
        <button ref={closeRef} type="button" onClick={onClose} disabled={busy} aria-label={t('closeContinueDialog')}>×</button>
      </header>
      <label>
        {ui('provider')}
        <select value={targetProvider} onChange={(event) => setTargetProvider(event.target.value as EngineKind)} disabled={busy}>
          {ENGINE_KINDS.map((provider) => <option key={provider} value={provider}>{providerLabel(provider)}</option>)}
        </select>
      </label>
      <p className={styles.note}>Opens a new session with this conversation attached as a JSONL file and a prompt ready in the composer. Nothing is sent until you press Send.</p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <footer>
        <button type="button" onClick={onClose} disabled={busy}>{t('cancel')}</button>
        <button type="button" className={styles.primary} onClick={() => void prepare()} disabled={busy}>
          {busy ? ui('preparing') : ui('openNewSession')}
        </button>
      </footer>
    </section>
  </AppOverlay>;
}
