'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { ClipboardPaste, Copy } from 'lucide-react';
import { readClipboard, writeClipboard } from '@/lib/clipboard';

const MENU_WIDTH = 180;
const MENU_ITEM_HEIGHT = 40;

interface OpenMenu {
  x: number;
  y: number;
  selection: string;
  onPaste: (text: string) => void;
}

export function useTerminalContextMenu(): {
  onTerminalContextMenu: (event: MouseEvent, selection: string, onPaste: (text: string) => void) => void;
  terminalContextMenu: ReactNode;
} {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const onTerminalContextMenu = useCallback((
    event: MouseEvent,
    selection: string,
    onPaste: (text: string) => void,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const menuHeight = MENU_ITEM_HEIGHT * (selection ? 2 : 1) + 8;
    setOpen({
      x: Math.max(4, Math.min(event.clientX, window.innerWidth - MENU_WIDTH - 4)),
      y: Math.max(4, Math.min(event.clientY, window.innerHeight - menuHeight - 4)),
      selection,
      onPaste,
    });
  }, []);

  return {
    onTerminalContextMenu,
    terminalContextMenu: open
      ? createPortal(<TerminalContextMenu {...open} onClose={close} />, document.body)
      : null,
  };
}

function TerminalContextMenu({ x, y, selection, onPaste, onClose }: OpenMenu & { onClose: () => void }) {
  const t = useTranslations('terminal');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOutside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const id = window.setTimeout(() => {
      window.addEventListener('pointerdown', closeOutside);
      window.addEventListener('contextmenu', closeOutside);
      window.addEventListener('scroll', onClose, true);
    }, 0);
    window.addEventListener('keydown', closeEscape);
    menuRef.current?.querySelector('button')?.focus();
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('contextmenu', closeOutside);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('keydown', closeEscape);
    };
  }, [onClose]);

  const copy = () => {
    onClose();
    void writeClipboard(selection).catch((error: unknown) => {
      console.warn('[terminal] copy selection failed', error);
    });
  };
  const paste = () => {
    onClose();
    void readClipboard()
      .then((text) => {
        if (text) onPaste(text);
      })
      .catch((error: unknown) => {
        console.warn('[terminal] paste from clipboard failed', error);
      });
  };

  return (
    <div ref={menuRef} className="session-context-menu" role="menu" style={{ left: x, top: y, minWidth: MENU_WIDTH }}>
      {selection && (
        <button type="button" role="menuitem" className="session-context-menu-item" onClick={copy}>
          <Copy size={13} strokeWidth={2.2} aria-hidden="true" />
          {t('copySelection')}
        </button>
      )}
      <button type="button" role="menuitem" className="session-context-menu-item" onClick={paste}>
        <ClipboardPaste size={13} strokeWidth={2.2} aria-hidden="true" />
        {t('pasteClipboard')}
      </button>
    </div>
  );
}
