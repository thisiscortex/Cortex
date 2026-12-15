'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Fingerprint, KeyRound, LockKeyhole, ShieldCheck, TimerReset, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import { clearForkLineageCache } from '@/components/session-fork/forkLineageOpen';
import type { ChatLockStatus, ChatLockTarget } from './types';
import styles from './chat-lock.module.css';

type Mode = 'create' | 'unlock' | 'remove';

export function ChatLockDialog({ mode, target, lock, onClose, onSuccess }: {
  mode: Mode;
  target?: ChatLockTarget;
  lock?: ChatLockStatus;
  onClose: () => void;
  onSuccess: (lock?: ChatLockStatus) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chatLock');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [touchId, setTouchId] = useState(true);
  const [touchIdAvailable, setTouchIdAvailable] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); void window.claudeSessions?.chatLock?.capabilities().then((value) => setTouchIdAvailable(value.touchId)); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [busy, onClose]);
  const title = mode === 'create' ? t(target?.scope === 'project' ? 'lockProject' : 'lockConversation') : mode === 'remove' ? t('removeLock') : t('unlock');
  const subtitle = mode === 'create' ? target?.label : t(lock?.scope === 'project' ? 'lockedProject' : 'lockedConversation');
  const valid = /^\d{4}(?:\d{2})?$/.test(pin) && (mode !== 'create' || pin === confirmPin);
  const disclosure = useMemo(() => mode === 'create' ? [
    t('canonicalDisclosure'),
    ...(target?.scope === 'project' ? [t('projectScopeDisclosure')] : []),
    t(`vendorDisclosure_${target?.provider || 'claude'}`),
    t('recoveryDisclosure'),
  ] : [], [mode, t, target?.provider]);
  const submit = async () => {
    const api = window.claudeSessions?.chatLock;
    if (!api || !valid || busy) return;
    setBusy(true); setError(null);
    try {
      if (mode === 'create' && target) {
        const created = await api.create({
          scope: target.scope,
          provider: target.provider,
          slug: target.slug,
          ...(target.sessionId ? { sessionId: target.sessionId } : {}),
          pin,
          confirmPin,
          touchId: touchId && touchIdAvailable,
          autoLockMinutes,
        });
        clearForkLineageCache();
        onSuccess(created);
      } else if (mode === 'unlock' && lock) onSuccess(await api.unlockWithPin({ lockId: lock.id, pin }));
      else if (mode === 'remove' && lock) { await api.remove({ lockId: lock.id, pin }); onSuccess(); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('genericError')); setBusy(false); }
  };
  const touchUnlock = async () => {
    const api = window.claudeSessions?.chatLock;
    if (!api || !lock || busy) return;
    setBusy(true); setError(null);
    try { onSuccess(await api.unlockWithTouchId({ lockId: lock.id })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('genericError')); setBusy(false); }
  };
  return (
    <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="chat-lock-title">
        <div className={styles.glow} aria-hidden="true" />
        <header className={styles.header}>
          <div className={styles.icon}><LockKeyhole size={22} /></div>
          <div className={styles.heading}><h2 id="chat-lock-title">{title}</h2><p>{subtitle}</p></div>
          <button className={styles.close} type="button" onClick={onClose} disabled={busy} aria-label={t('close')}><X size={18} /></button>
        </header>
        {mode === 'create' ? <div className={styles.protectionBadge}><ShieldCheck size={15} />{t('canonicalProtection')}</div> : null}
        <div className={styles.pinFields}>
          <label><span>{mode === 'create' ? t('choosePin') : t('enterPin')}</span><input ref={inputRef} inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••" /></label>
          {mode === 'create' ? <label><span>{t('confirmPin')}</span><input inputMode="numeric" autoComplete="off" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••" /></label> : null}
        </div>
        {mode === 'create' ? <>
          <div className={styles.options}>
            <label className={styles.option}><TimerReset size={17} /><span><strong>{t('autoLock')}</strong><small>{t('autoLockHint')}</small></span><select value={autoLockMinutes} onChange={(event) => setAutoLockMinutes(Number(event.target.value))}><option value={5}>{ui('5Min')}</option><option value={15}>{ui('15Min')}</option><option value={30}>{ui('30Min')}</option><option value={60}>{ui('60Min')}</option></select></label>
            {touchIdAvailable ? <label className={styles.option}><Fingerprint size={18} /><span><strong>{t('touchId')}</strong><small>{t('touchIdHint')}</small></span><input type="checkbox" checked={touchId} onChange={(event) => setTouchId(event.target.checked)} /></label> : null}
          </div>
          <ul className={styles.disclosures}>{disclosure.map((item) => <li key={item}>{item}</li>)}</ul>
        </> : null}
        {mode === 'unlock' && lock?.touchIdEnabled && touchIdAvailable ? <button className={styles.touchButton} type="button" onClick={touchUnlock} disabled={busy}><Fingerprint size={18} />{t('unlockWithTouchId')}</button> : null}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <footer className={styles.footer}><button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>{t('cancel')}</button><button type="button" className={mode === 'remove' ? styles.danger : styles.primary} onClick={submit} disabled={!valid || busy}><KeyRound size={15} />{busy ? t('working') : mode === 'create' ? t('lockNow') : mode === 'remove' ? t('removeLock') : t('unlock')}</button></footer>
      </section>
    </AppOverlay>
  );
}
