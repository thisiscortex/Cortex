'use client';

import { useTranslations } from 'next-intl';
import { MessagesSquare } from 'lucide-react';
import { useAppStore } from '@/lib/stores/app-store';
import { openSessionWorkbenchTab } from '@/lib/session-workbench';

/** Session tools entry that opens or focuses the session side chat. */
export function SessionSideChatHeaderButton({ shortcut, ownerKey }: { shortcut?: string; ownerKey?: string }) {
  const t = useTranslations('sessionSideChat');
  const available = useAppStore((state) => state.sessionSideChatTarget !== null);
  const open = useAppStore((state) => state.sessionSideChatOpen);
  const show = useAppStore((state) => state.openSessionSideChat);
  if (!available) return null;
  const label = shortcut ? `${t('title')} (${shortcut})` : t('title');
  const openSideChat = () => {
    if (ownerKey) openSessionWorkbenchTab(ownerKey, { kind: 'side-chat', title: t('title') });
    show();
  };
  return (
    <button
      type="button"
      className={`browser-quick-btn${open ? ' active' : ''}`}
      onClick={openSideChat}
      aria-label={t('title')}
      title={label}
    >
      <MessagesSquare className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
    </button>
  );
}

export default SessionSideChatHeaderButton;
