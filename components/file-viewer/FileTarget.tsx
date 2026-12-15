'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode, MouseEvent, KeyboardEvent } from 'react';
import type { FileTargetLocation } from '@/lib/file-viewer/types';
import { openLocalFile, showFileContextMenu } from '@/lib/file-viewer/client';

/** Shared file affordance; media can retain playback with openOnClick=false. */
export function FileTarget({ target, children, className, title, as = 'button', openOnClick = true }: {
  target: FileTargetLocation;
  children: ReactNode;
  className?: string;
  title?: string;
  as?: 'button' | 'span';
  openOnClick?: boolean;
}) {
  const ui = useTranslations('interfaceLabels');
  const context = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault(); event.stopPropagation();
    showFileContextMenu(target, { x: event.clientX, y: event.clientY });
  };
  const key = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      showFileContextMenu(target, { x: rect.left, y: rect.bottom });
    } else if (as === 'span' && openOnClick && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault(); event.stopPropagation(); openLocalFile(target);
    }
  };
  const shared = { className, title: title || ui('openValue', { value: target.path }), onContextMenu: context, onKeyDown: key,
    onClick: openOnClick ? (event: MouseEvent<HTMLElement>) => { event.preventDefault(); event.stopPropagation(); openLocalFile(target); } : undefined };
  return as === 'button'
    ? <button {...shared} type="button">{children}</button>
    : <span {...shared} tabIndex={0} role={openOnClick ? 'button' : undefined}>{children}</span>;
}

export default FileTarget;
