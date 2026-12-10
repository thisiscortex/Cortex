'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FolderPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useNativeViewOcclusion } from '../NativeViewOcclusion';
import styles from './new-session-context-menu.module.css';

export function NewSessionContextMenu({ x, y, onClose, onNewFolder }: {
  x: number; y: number;
  onClose: (restoreFocus?: boolean) => void;
  onNewFolder: () => void;
}) {
  useNativeViewOcclusion(true);
  const t = useTranslations('sessionWorkspace');
  const tChat = useTranslations('chat');
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const rect = menu.current?.getBoundingClientRect();
    if (!rect) return;
    const zoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1;
    setPosition({ left: Math.max(8, Math.min(x, innerWidth - rect.width - 8)) / zoom,
      top: Math.max(8, Math.min(y, innerHeight - rect.height - 8)) / zoom });
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [x, y]);
  useEffect(() => {
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(true); }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      }
      if (event.key === 'Tab') onClose(true);
    };
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', outside);
      window.addEventListener('contextmenu', outside);
    }, 0);
    window.addEventListener('keydown', key);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('contextmenu', outside);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);
  return createPortal(<div ref={menu} className={`session-context-menu ${styles.menu}`}
    role="menu" aria-label={t('newSession')} style={position}>
    <button type="button" role="menuitem" className="session-context-menu-item" onClick={() => { onClose(true); onNewFolder(); }}>
      <FolderPlus size={14} strokeWidth={2.2} aria-hidden="true" />{tChat('workingFolderCreate')}
    </button>
  </div>, document.body);
}
