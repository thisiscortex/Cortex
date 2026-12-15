'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { EngineKind } from '@/lib/engines/types';
import type { ChatMessage } from '@/lib/types';
import type { SessionForkOmissionSummary } from '@/lib/session-fork/types';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './session-fork.module.css';
import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import { prepareForkDraft } from './prepareForkDraft';

const PROVIDERS: EngineKind[] = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];

export interface ForkSessionSource {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
  readonly title: string;
  readonly cutoff?: SessionForkMessageCutoff;
}

export interface PreparedForkDraft {
  readonly forkId: string;
  readonly forkRequestId: string;
  readonly capability: string;
  readonly provider: EngineKind;
  readonly cwd: string;
  readonly inheritedMessages: readonly ChatMessage[];
  readonly inheritedMessageCount: number;
  readonly earlierCursor: number | null;
  readonly omissions?: SessionForkOmissionSummary;
  readonly sourceTitle: string;
  readonly source: ForkSessionSource;
  readonly handoffPrompt?: string;
  readonly handoffAutoStart?: boolean;
}

export function ForkSessionDialog({
  source, onClose, onPrepared }: {
  readonly source: ForkSessionSource;
  readonly onClose: () => void;
  readonly onPrepared: (draft: PreparedForkDraft) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionFork');
  const [targetProvider, setTargetProvider] = useState<EngineKind>(source.provider);
  const [folderFork, setFolderFork] = useState(false);
  const [destination, setDestination] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'copying'>('idle');
  const busy = phase !== 'idle';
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
    if (folderFork && !destination) return;
    setPhase('preparing');
    setError(null);
    try {
      onPrepared(await prepareForkDraft({ source, targetProvider,
        destination: folderFork ? destination : null,
        onCopy: () => setPhase('copying'),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not prepare the fork.');
      setPhase('idle');
    }
  };

  const chooseDestination = async () => {
    try {
      const picked = await window.claudeSessions?.pickDirectory?.();
      if (picked) setDestination(picked);
    } catch {
      // The native picker failed; leave the destination unchanged.
    }
  };

  return <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="fork-session-title">
      <header>
        <div>
          <h2 id="fork-session-title">{t("forkConversation")}</h2>
          <p>{source.title}</p>
        </div>
        <button ref={closeRef} type="button" onClick={onClose} disabled={busy} aria-label={t("closeForkDialog")}>×</button>
      </header>
      <label>
        {ui('childProvider')}
        <select value={targetProvider} onChange={(event) => setTargetProvider(event.target.value as EngineKind)} disabled={busy}>
          {PROVIDERS.map((provider) => <option key={provider} value={provider}>{provider}</option>)}
        </select>
      </label>
      <p className={styles.note}>{source.cutoff ? 'The child inherits history through the selected turn only. Later turns stay in the parent. ' : 'The child inherits completed visible history. '}Your next message becomes a new turn; old tools, approvals and goals do not run again.</p>
      <label className={styles.checkboxRow}>
        <input
          type="checkbox"
          checked={folderFork}
          onChange={(event) => setFolderFork(event.target.checked)}
          disabled={busy}
        />
        {ui('forkTheWholeProjectFolder')}
      </label>
      {folderFork && (
        <div className={styles.destinationRow}>
          <span className={styles.destinationPath}>{destination || 'No folder chosen'}</span>
          <button type="button" onClick={() => void chooseDestination()} disabled={busy}>{ui('chooseFolder')}</button>
        </div>
      )}
      {folderFork && (
        <p className={styles.note}>The fork gets its own copy of the project files, independent of the original. There is no merge back to the source folder.</p>
      )}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <footer>
        <button type="button" onClick={onClose} disabled={busy}>{t("cancel")}</button>
        <button type="button" className={styles.primary} onClick={() => void prepare()} disabled={busy || (folderFork && !destination)}>
          {phase === 'copying' ? ui('copyingProjectFolder') : phase === 'preparing' ? ui('preparing') : ui('createForkDraft')}
        </button>
      </footer>
    </section>
  </AppOverlay>;
}
