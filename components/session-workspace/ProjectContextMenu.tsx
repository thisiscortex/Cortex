'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FolderLock, Palette, Pencil, Pin, PinOff, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { ProjectOpenWithMenu, type ProjectOpenWithTarget } from './ProjectOpenWithMenu';

export interface ProjectContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  onNewSession: () => void;
  onRename?: () => void;
  onResetName?: () => void;
  onLock?: () => void;
  onRemove?: () => void;
  onForget?: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  onEditAppearance?: () => void;
  project?: ProjectOpenWithTarget;
}

export function ProjectContextMenu({ x, y, onClose, onNewSession, onRename, onResetName, onLock, onRemove, onForget, pinned = false, onTogglePin, onEditAppearance, project }: ProjectContextMenuProps) {
  const t = useTranslations('sessionWorkspace');

  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const bounds = menuRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const zoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1;
    setPosition({ left: Math.max(8, Math.min(x, innerWidth - bounds.width - 8)) / zoom,
      top: Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) / zoom });
  }, [x, y]);
  useEffect(() => {
    const closeOutside = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) onClose(); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const id = window.setTimeout(() => { window.addEventListener('pointerdown', closeOutside); window.addEventListener('contextmenu', closeOutside); }, 0);
    window.addEventListener('keydown', closeEscape);
    return () => { window.clearTimeout(id); window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('contextmenu', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [onClose]);
  return (
    <div ref={menuRef} className="session-context-menu" style={position}>
      <button type="button" className="session-context-menu-item" onClick={onNewSession}>
        <Plus size={13} strokeWidth={2.2} aria-hidden="true" />{t('newSessionInThis')}
      </button>
      {project && <ProjectOpenWithMenu target={project} onClose={onClose} />}
      {onTogglePin ? <button type="button" className="session-context-menu-item" onClick={onTogglePin}>
        {pinned ? <PinOff size={13} strokeWidth={2.2} aria-hidden="true" /> : <Pin size={13} strokeWidth={2.2} aria-hidden="true" />}
        {t(pinned ? 'unpinProject' : 'pinProject')}
      </button> : null}
      {onEditAppearance ? <button type="button" className="session-context-menu-item" onClick={onEditAppearance}>
        <Palette size={13} strokeWidth={2.2} aria-hidden="true" />{t('folderColorAndTag')}
      </button> : null}
      {onRename ? <button type="button" className="session-context-menu-item" onClick={onRename}>
        <Pencil size={13} strokeWidth={2.2} aria-hidden="true" />{t('renameFolder')}
      </button> : null}
      {onResetName ? <button type="button" className="session-context-menu-item" onClick={onResetName}>
        <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />{t('resetFolderName')}
      </button> : null}
      {onLock ? <button type="button" className="session-context-menu-item" onClick={onLock}>
        <FolderLock size={13} strokeWidth={2.2} aria-hidden="true" />{t('lockProject')}
      </button> : null}
      {onForget ? <button type="button" className="session-context-menu-item" onClick={onForget}>
        <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t('removeSidebarFolder')}
      </button> : null}
      {onRemove ? <button type="button" className="session-context-menu-item danger" onClick={onRemove}>
        <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t('deleteAllConversations')}
      </button> : null}
    </div>
  );
}
