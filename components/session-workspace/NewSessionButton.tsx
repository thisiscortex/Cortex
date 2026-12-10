'use client';

import type { MouseEventHandler, KeyboardEventHandler, RefObject } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface NewSessionButtonProps {
  onClick: () => void;
  onContextMenu?: MouseEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  contextMenuOpen?: boolean;
}

export function NewSessionButton({ onClick, onContextMenu, onKeyDown, buttonRef, contextMenuOpen }: NewSessionButtonProps) {
  const t = useTranslations('sessionWorkspace');

  return (
    <button ref={buttonRef} type="button" className="new-session-btn" onClick={onClick}
      onContextMenu={onContextMenu} onKeyDown={onKeyDown}
      aria-haspopup={onContextMenu ? 'menu' : undefined} aria-expanded={onContextMenu ? !!contextMenuOpen : undefined}>
      <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
      {t('newSession')}
    </button>
  );
}
