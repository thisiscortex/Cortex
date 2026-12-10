'use client';

import { useEffect, useRef, useState } from 'react';
import { Fingerprint, FolderLock, KeyRound, LockKeyhole, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { OpenChat, Provider } from '@/components/session-workspace/types';
import { ChatLockDialog } from './ChatLockDialog';
import { useChatLocks } from './useChatLocks';
import type { ChatLockStatus } from './types';
import styles from './chat-lock.module.css';

export function LockedChatsPanel({ provider, activeKey, openChat, onChanged, onActiveLockRevoked }: { provider: Provider; activeKey: string | null; openChat: OpenChat; onChanged?: () => void; onActiveLockRevoked?: (target: { provider: Provider; slug: string; sessionId: string }, scope: 'session' | 'project') => void }) {
  const t = useTranslations('chatLock');
  const { locks, loading, error, refresh } = useChatLocks(true);
  const visible = locks.filter((lock) => lock.provider === provider);
  const [dialog, setDialog] = useState<{ mode: 'unlock' | 'remove'; lock: ChatLockStatus } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const focusedRef = useRef<string | null>(null);
  const targetHistoryRef = useRef(new Map<string, NonNullable<ChatLockStatus['unlockedTargets']>>());
  useEffect(() => {
    for (const lock of visible) if (lock.unlockedTargets?.length) targetHistoryRef.current.set(lock.id, lock.unlockedTargets);
    const matched = visible.find((lock) => lock.unlockedTargets?.some((target) => activeKey === `${target.provider}:local:${target.slug}:${target.sessionId}`));
    const next = matched?.id ?? null; const previous = focusedRef.current;
    if (previous && previous !== next) void window.claudeSessions?.chatLock?.setFocused({ lockId: previous, focused: false });
    if (previous && !next && activeKey) {
      const target = targetHistoryRef.current.get(previous)?.find((item) => activeKey === `${item.provider}:local:${item.slug}:${item.sessionId}`);
      const lock = visible.find((item) => item.id === previous);
      if (target && lock && lock.state !== 'unlocked' && lock.state !== 'materialized') onActiveLockRevoked?.(target, lock.scope);
    }
    if (next) void window.claudeSessions?.chatLock?.setFocused({ lockId: next, focused: document.hasFocus() });
    focusedRef.current = next;
  }, [activeKey, onActiveLockRevoked, visible]);
  useEffect(() => {
    const update = (focused: boolean) => { const id = focusedRef.current; if (id) void window.claudeSessions?.chatLock?.setFocused({ lockId: id, focused }); };
    const focus = () => update(true), blur = () => update(false);
    window.addEventListener('focus', focus); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); const id = focusedRef.current; if (id) void window.claudeSessions?.chatLock?.setFocused({ lockId: id, focused: false }); };
  }, []);
  if (!visible.length && !loading && !error) return null;
  const run = (work: Promise<unknown>, after?: () => void) => { setActionError(null); void work.then(() => { after?.(); }).catch((reason) => setActionError(reason instanceof Error ? reason.message : t('genericError'))); };
  const openUnlocked = (lock: ChatLockStatus, selected = 0) => {
    const target = lock.unlockedTargets?.[selected]; if (!target) return;
    const url = `/api/session/${target.slug}/${target.sessionId}?provider=${target.provider}&chatLock=1`;
    openChat(`${target.provider}:local:${target.slug}:${target.sessionId}`, { title: target.title || t(lock.scope === 'project' ? 'lockedProject' : 'lockedConversation'), meta: `${target.provider} · ${target.sessionId}`, source: 'local', url, reload: true, sendUrl: url });
  };
  return <section className={styles.lockedPanel} aria-label={t('protectedChats')}>
    <div className={styles.panelHeader}><span className={styles.panelIcon}><LockKeyhole size={13} /></span><strong>{t('protectedChats')}</strong><span>{visible.length}</span></div>
    {loading ? <div className={styles.panelMessage}>{t('loading')}</div> : null}
    {error || actionError ? <div className={styles.panelError}>{error || actionError}<button type="button" onClick={() => { setActionError(null); void refresh(); }}>{t('retry')}</button></div> : null}
    <div className={styles.lockList}>{visible.map((lock) => {
      const unlocked = lock.state === 'unlocked' || lock.state === 'materialized';
      return <article key={lock.id} className={`${styles.lockCard} ${unlocked ? styles.unlocked : ''}`}>
        <div className={styles.lockGlyph}>{lock.scope === 'project' ? <FolderLock size={17} /> : <LockKeyhole size={17} />}</div>
        <button type="button" className={styles.lockMain} onClick={() => unlocked ? openUnlocked(lock) : setDialog({ mode: 'unlock', lock })}>
          <strong>{t(lock.scope === 'project' ? 'lockedProject' : 'lockedConversation')}</strong>
          <small><ShieldCheck size={11} />{t(lock.protectionLevel === 'strict' ? 'strictProtection' : 'canonicalProtection')} · {lock.targetCount}</small>
        </button>
        <div className={styles.cardActions}>{unlocked ? <button type="button" title={t('lockNow')} onClick={() => { const action = window.claudeSessions?.chatLock?.lockNow({ lockId: lock.id }); if (action) run(action); }}><LockKeyhole size={14} /></button> : lock.touchIdEnabled ? <button type="button" title={t('unlockWithTouchId')} onClick={() => { const action = window.claudeSessions?.chatLock?.unlockWithTouchId({ lockId: lock.id }); if (action) run(action); }}><Fingerprint size={15} /></button> : null}<button type="button" title={t('removeLock')} onClick={() => setDialog({ mode: 'remove', lock })}><KeyRound size={14} /></button><button type="button" title={t('deleteEncrypted')} onClick={() => { const action = window.claudeSessions?.chatLock; if (action && window.confirm(t('deleteConfirm'))) run(action.deleteEncrypted({ lockId: lock.id })); }}><Trash2 size={14} /></button></div>
        {unlocked && (lock.unlockedTargets?.length ?? 0) > 1 ? <div className={styles.unlockedSessions}>{lock.unlockedTargets!.map((target, index) => <button key={target.sessionId} type="button" onClick={() => openUnlocked(lock, index)}><span>{target.title}</span><small>{target.sessionId.slice(0, 8)}</small></button>)}</div> : null}
      </article>;
    })}</div>
    {dialog ? <ChatLockDialog mode={dialog.mode} lock={dialog.lock} onClose={() => setDialog(null)} onSuccess={() => { const removed = dialog.mode === 'remove'; setDialog(null); if (removed) onChanged?.(); }} /> : null}
  </section>;
}
