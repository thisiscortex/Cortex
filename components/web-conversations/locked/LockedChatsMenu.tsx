'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import type { LockedChatsMenuState } from './useLockedChats';

const MENU_WIDTH = 188;
const MENU_HEIGHT = 44;

/** Right-click menu for one chat row. Reuses the shared context-menu tokens. */
export default function LockedChatsMenu({
  menu,
  onChoose,
  onClose,
}: {
  menu: LockedChatsMenuState;
  onChoose: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('webConversations');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOutside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const id = window.setTimeout(() => {
      window.addEventListener('pointerdown', closeOutside);
      window.addEventListener('contextmenu', closeOutside);
    }, 0);
    window.addEventListener('keydown', closeEscape);
    ref.current?.querySelector('button')?.focus();
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('contextmenu', closeOutside);
      window.removeEventListener('keydown', closeEscape);
    };
  }, [onClose]);

  const left = Math.max(4, Math.min(menu.x, window.innerWidth - MENU_WIDTH - 4));
  const top = Math.max(4, Math.min(menu.y, window.innerHeight - MENU_HEIGHT - 4));
  const Icon = menu.kind === 'lock' ? LockKeyhole : LockKeyholeOpen;

  return (
    <div ref={ref} className="session-context-menu" role="menu" style={{ left, top }}>
      <button type="button" role="menuitem" className="session-context-menu-item" onClick={onChoose}>
        <Icon size={13} strokeWidth={2.2} aria-hidden="true" />
        {t(menu.kind === 'lock' ? 'lock.menuLock' : 'lock.menuUnlock')}
      </button>
    </div>
  );
}
