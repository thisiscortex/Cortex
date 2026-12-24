'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { SendHorizontal } from 'lucide-react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';
import JarvisBar from './JarvisBar';
import JarvisDot from './JarvisDot';
import JarvisPermissionCard from './JarvisPermissionCard';
import JarvisSetupCard from './JarvisSetupCard';
import { useChatHudClickThrough } from './useChatHudClickThrough';
import { useJarvisChat } from './useJarvisChat';
import { useJarvisCollapsed } from './useJarvisCollapsed';
import { useJarvisLive } from './useJarvisLive';
import { useJarvisVoiceCommands } from './useJarvisVoiceCommands';
import { useJarvisWindowDrag } from './useJarvisWindowDrag';
import styles from './JarvisHud.module.css';

/**
 * The Jarvis HUD window: voice with screen and typed messages in one ChatGPT
 * conversation. It is a feature of its own, opened by a global shortcut from
 * any app; it has no session, provider or chat view behind it. It is one bar:
 * what is spoken is read in the chat view, and only a typed reply shows here.
 */

export default function JarvisHud() {
  const t = useTranslations('chatHud');
  const live = useJarvisLive();
  const chat = useJarvisChat();
  useJarvisWindowDrag();
  const shell = useRef<HTMLDivElement>(null);
  // The window is taller than the bar: what is empty lets clicks through to the app underneath.
  // Not marked data-chat-hud-shell: that global rule turns pointer events off for
  // everything inside, which would let every click fall through the bar.
  useChatHudClickThrough(shell);
  const [draft, setDraft] = useState('');
  const [closing, setClosing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inCall = live.phase === 'live' || live.phase === 'connecting';
  const { collapsed, expand, anchor } = useJarvisCollapsed(inCall);
  const signedIn = live.account?.signedIn !== false;
  const canType = signedIn && live.phase !== 'hidden' && !inCall && !chat.sending;
  const { refreshStatus, stop } = live;
  const { clear } = chat;
  // A new call must not open on the last typed answer.
  useEffect(() => { if (live.phase === 'connecting') clear(); }, [live.phase, clear]);

  // Transparent window: the same attribute the chat HUD sets for its styles.
  useEffect(() => {
    document.documentElement.setAttribute('data-cortex-window', 'chat-hud');
    void getChatHudWindowBridge()?.ready({ jarvis: true });
    return () => document.documentElement.removeAttribute('data-cortex-window');
  }, []);

  // Back to the field once a reply or a call is done.
  const wasBusy = useRef(false);
  useEffect(() => {
    const busy = inCall || chat.sending;
    if (wasBusy.current && !busy) input.current?.focus();
    wasBusy.current = busy;
  }, [inCall, chat.sending]);

  const submit = async () => {
    if (!canType || !draft.trim()) return;
    const text = draft;
    setDraft('');
    if (!(await chat.send(text))) setDraft(text);
  };

  const close = async () => {
    if (closing) return;
    setClosing(true);
    if (inCall) await stop();
    const conversation = await chat.conversation();
    await getChatHudWindowBridge()?.close(conversation ? { openConversation: conversation } : undefined);
  };
  useJarvisVoiceCommands(live, close);

  const accountProblem = live.account && !live.account.signedIn ? live.account.reason : null;
  const { user, assistant } = chat.exchange;

  const showReply = !!(user || assistant || chat.sending || chat.error);
  const needsSetup = live.phase === 'off' || live.phase === 'settingUp';
  const notice = live.notice && !needsSetup
    ? live.notice.kind === 'error' ? live.notice.message
      : live.notice.kind === 'approval' ? t('liveApproval', { tool: (live.notice.tool ?? '').replace(/_/g, ' ') })
        : live.notice.kind === 'controlLost' ? t('liveControlLost') : t('liveControlStopped')
    : null;
  // Voice or typing, never both: the field is only in the bar between calls.
  const composer = accountProblem || needsSetup || inCall || live.phase === 'turningOff' || live.phase === 'permission' ? null : (
    <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <input
        ref={input}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={t('liveTypePlaceholder')}
        disabled={!canType}
        aria-label={t('liveTypePlaceholder')}
        autoFocus
      />
      {draft.trim() && (
        <button type="submit" disabled={!canType} aria-label={t('liveSend')}>
          <SendHorizontal size={15} aria-hidden="true" />
        </button>
      )}
    </form>
  );

  if (collapsed) return <JarvisDot onOpen={expand} />;

  return (
    <div ref={shell} className={styles.shell} data-jarvis-hud="true" data-anchor={anchor}>
      {accountProblem ? (
        <div className={styles.gate} role="alert" data-jarvis-drag>
          <strong>{t('liveAccountTitle')}</strong>
          <p>{t(accountProblem === 'apiKey' ? 'liveAccountApiKey' : 'liveAccountMissing')}</p>
          <button type="button" onClick={() => void refreshStatus()}>{t('liveRecheck')}</button>
        </div>
      ) : needsSetup ? <JarvisSetupCard live={live} />
        : live.phase === 'permission' ? <JarvisPermissionCard live={live} />
          : !inCall && showReply && (
            <div className={styles.reply} aria-live="polite" data-jarvis-drag>
              {user && <p className={styles.said}><span>{user}</span></p>}
              {assistant && <p className={styles.answer}>{assistant}</p>}
              {chat.sending && !assistant && <p className={styles.thinking}>…</p>}
              {chat.error && <p className={styles.error}>{chat.error}</p>}
            </div>
          )}
      {notice && (
        <div className={styles.notice} role="alert" data-jarvis-drag>
          <p>{notice}</p>
          {live.notice?.kind === 'approval' && <button type="button" onClick={() => void live.allowControl()}>{t('liveAllowControl')}</button>}
        </div>
      )}
      <JarvisBar live={live} composer={composer} onClose={() => void close()} closing={closing} />
    </div>
  );
}
