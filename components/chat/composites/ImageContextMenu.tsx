'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Download, ExternalLink } from 'lucide-react';
import type { MessageImage } from '@/lib/types';
import { downloadImage } from '../primitives/downloadImage';

const MENU_WIDTH = 190;
const MENU_HEIGHT = 84;

interface OpenMenu {
  x: number;
  y: number;
  image: MessageImage;
  href: string;
}

/**
 * Right-click menu for chat images. Returns the handler to attach to an image
 * and the menu element to render next to it.
 */
export function useImageContextMenu(): {
  onImageContextMenu: (event: MouseEvent, image: MessageImage, href?: string) => void;
  menu: ReactNode;
} {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const onImageContextMenu = useCallback((event: MouseEvent, image: MessageImage, href?: string) => {
    event.preventDefault();
    event.stopPropagation();
    setOpen({
      x: Math.max(4, Math.min(event.clientX, window.innerWidth - MENU_WIDTH - 4)),
      y: Math.max(4, Math.min(event.clientY, window.innerHeight - MENU_HEIGHT - 4)),
      image,
      href: href || image.url,
    });
  }, []);
  return {
    onImageContextMenu,
    menu: open ? createPortal(<ImageContextMenu {...open} onClose={close} />, document.body) : null,
  };
}

export function ImageContextMenu({ x, y, image, href, onClose }: OpenMenu & { onClose: () => void }) {
  const t = useTranslations('chat');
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

  const onDownload = () => {
    onClose();
    downloadImage(image.url, image.name).catch((error: unknown) => {
      console.warn('[chat] image download failed; opening it instead', error);
      window.open(href, '_blank', 'noopener,noreferrer');
    });
  };
  const onOpen = () => {
    onClose();
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  return (
    <div ref={menuRef} className="session-context-menu" role="menu" style={{ left: x, top: y, minWidth: MENU_WIDTH }}>
      <button type="button" role="menuitem" className="session-context-menu-item" onClick={onDownload}>
        <Download size={13} strokeWidth={2.2} aria-hidden="true" />
        {t('downloadImage')}
      </button>
      <button type="button" role="menuitem" className="session-context-menu-item" onClick={onOpen}>
        <ExternalLink size={13} strokeWidth={2.2} aria-hidden="true" />
        {t('openImageInNewTab')}
      </button>
    </div>
  );
}
