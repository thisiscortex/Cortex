'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEvent,
} from 'react';
import { useTranslations } from 'next-intl';
import { EyeOff } from 'lucide-react';
import type { DotSummary } from '@/lib/dots/types';
import DotAvatar from './DotAvatar';
import styles from './dots.module.css';

interface DotsBubbleProps {
  dot: DotSummary;
  unread: number;
  working: boolean;
  fanIndex: number;
  tabIndex: number;
  onOpen: () => void;
  onHide: () => void;
  onFocus: FocusEventHandler<HTMLButtonElement>;
  onKeyDown: KeyboardEventHandler<HTMLButtonElement>;
}

function DotsBubbleMenu({ x, y, onHide, onClose }: {
  x: number;
  y: number;
  onHide: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('dots');
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Tab') onClose(); };
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', outside);
      window.addEventListener('contextmenu', outside);
    }, 0);
    window.addEventListener('keydown', key);
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('contextmenu', outside);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);

  return (
    <div
      ref={menu}
      className="session-context-menu"
      role="menu"
      aria-label={t('bubbleMenu')}
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 188)),
        top: Math.max(8, Math.min(y, window.innerHeight - 52)),
      }}
    >
      <button type="button" role="menuitem" className="session-context-menu-item" onClick={onHide}>
        <EyeOff size={13} strokeWidth={2.2} aria-hidden="true" />
        {t('hideBubble')}
      </button>
    </div>
  );
}

/** ChatGPT Dot as one item in the existing side-chat provider fan. */
const DotsBubble = forwardRef<HTMLButtonElement, DotsBubbleProps>(function DotsBubble({
  dot,
  unread,
  working,
  fanIndex,
  tabIndex,
  onOpen,
  onHide,
  onFocus,
  onKeyDown,
}, ref) {
  const t = useTranslations('dots');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const label = unread > 0
    ? `${t('bubbleLabel', { name: dot.name })}. ${t('unread', { count: unread })}`
    : t('bubbleLabel', { name: dot.name });

  const openMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ x: event.clientX || rect.right, y: event.clientY || rect.bottom });
  };

  return <>
    <button
      ref={ref}
      type="button"
      role="menuitem"
      tabIndex={tabIndex}
      className="side-chat-fan-item"
      style={{ '--fan-index': fanIndex } as CSSProperties}
      aria-label={label}
      title={dot.name}
      aria-haspopup="menu"
      aria-expanded={menu !== null}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={onOpen}
      onContextMenu={openMenu}
    >
      <span className="side-chat-fan-icon" aria-hidden="true">
        <DotAvatar dot={dot} size={24} working={working} />
      </span>
      {unread > 0 && <span className={styles.fanBadge} aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      {working && unread === 0 && <span className={styles.fanWorkingDot} aria-hidden="true" />}
    </button>
    {menu ? <DotsBubbleMenu x={menu.x} y={menu.y} onClose={closeMenu} onHide={onHide} /> : null}
  </>;
});

export default DotsBubble;
