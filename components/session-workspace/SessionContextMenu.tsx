'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AppWindow, Copy, Download, FolderOpen, Forward, GitFork, LockKeyhole, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';

export interface SessionContextMenuProps { x: number; y: number; onClose: () => void; onCopyId: () => void; onReveal: () => void; onExport: () => void; onRename?: () => void; onOpenPopup?: () => void; onFork?: () => void; onContinue?: () => void; onLock?: () => void; onDelete?: () => void; pinned?: boolean; onTogglePin?: () => void; }

export function SessionContextMenu({ x, y, onClose, onCopyId, onReveal, onExport, onRename, onOpenPopup, onFork, onContinue, onLock, onDelete, pinned = false, onTogglePin }: SessionContextMenuProps) {
  const t = useTranslations('sessionWorkspace');

  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) onClose(); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const id = window.setTimeout(() => { window.addEventListener('pointerdown', closeOutside); window.addEventListener('contextmenu', closeOutside); }, 0);
    window.addEventListener('keydown', closeEscape);
    return () => { window.clearTimeout(id); window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('contextmenu', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [onClose]);
  return <div ref={menuRef} className="session-context-menu" style={{ left: x, top: y }}>{onTogglePin && <button type="button" className="session-context-menu-item" onClick={onTogglePin}>{pinned ? <PinOff size={13} strokeWidth={2.2} aria-hidden="true" /> : <Pin size={13} strokeWidth={2.2} aria-hidden="true" />}{t(pinned ? 'unpinSession' : 'pinSession')}</button>}<button type="button" className="session-context-menu-item" onClick={onCopyId}><Copy size={13} strokeWidth={2.2} aria-hidden="true" />{t('copySessionId')}</button>{onRename && <button type="button" className="session-context-menu-item" onClick={onRename}><Pencil size={13} strokeWidth={2.2} aria-hidden="true" />{t('renameSession')}</button>}{onOpenPopup && <button type="button" className="session-context-menu-item" onClick={onOpenPopup}><AppWindow size={13} strokeWidth={2.2} aria-hidden="true" />{t('openInPopup')}</button>}<button type="button" className="session-context-menu-item" onClick={onReveal}><FolderOpen size={13} strokeWidth={2.2} aria-hidden="true" />{t('revealInFinder')}</button><button type="button" className="session-context-menu-item" onClick={onExport}><Download size={13} strokeWidth={2.2} aria-hidden="true" />{t('exportTranscript')}</button>{onFork && <button type="button" className="session-context-menu-item" onClick={onFork}><GitFork size={13} strokeWidth={2.2} aria-hidden="true" />{t('forkConversation')}</button>}{onContinue && <button type="button" className="session-context-menu-item" onClick={onContinue}><Forward size={13} strokeWidth={2.2} aria-hidden="true" />{t('continueConversation')}</button>}{onLock && <button type="button" className="session-context-menu-item" onClick={onLock}><LockKeyhole size={13} strokeWidth={2.2} aria-hidden="true" />{t('lockConversation')}</button>}{onDelete && <button type="button" className="session-context-menu-item danger" onClick={onDelete}><Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t('deleteSession')}</button>}</div>;
}
