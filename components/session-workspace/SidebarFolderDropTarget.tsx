'use client';

import { useTranslations } from 'next-intl';
import { useState, type DragEvent, type ReactNode } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { pinnedProjectMoveBefore, type PinDropSide } from '@/lib/project-pin-order';
import { PROJECT_PIN_DRAG_TYPE, readProjectPinDrag, readSessionDrag, SESSION_DRAG_TYPE } from './sidebarFolders';
import styles from './sidebar-folders.module.css';

const dropSide = (event: DragEvent<HTMLElement>): PinDropSide => {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
};

export function SidebarFolderDropTarget({ provider, folderId, pinSlug, enabled, onMove, pinOrder, onMovePin, children }: {
  provider: EngineKind; folderId: string; pinSlug: string; enabled: boolean;
  onMove: (provider: EngineKind, slug: string, sessionId: string, folderId: string) => void;
  /** Set only on a pinned project: the visible pin order this one can reorder within. */
  pinOrder?: readonly string[];
  onMovePin?: (slug: string, before: string | null) => void;
  children: ReactNode;
}) {
  const ui = useTranslations('interfaceLabels');
  const [over, setOver] = useState(false);
  const [pinSide, setPinSide] = useState<PinDropSide | null>(null);
  const className = [styles.dropTarget, over ? styles.over : '', pinSide ? styles.pinDrop : '', pinSide === 'before' ? styles.pinDropBefore : pinSide === 'after' ? styles.pinDropAfter : ''].filter(Boolean).join(' ');
  return <div className={className} data-sidebar-folder={folderId}
    onDragOver={event => {
      if (pinOrder && event.dataTransfer.types.includes(PROJECT_PIN_DRAG_TYPE)) {
        event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setPinSide(dropSide(event));
        return;
      }
      if (!enabled || !event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true);
    }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) { setOver(false); setPinSide(null); } }}
    onDragEnd={() => { setOver(false); setPinSide(null); }}
    onDrop={event => {
      setOver(false); setPinSide(null);
      if (pinOrder && event.dataTransfer.types.includes(PROJECT_PIN_DRAG_TYPE)) {
        const moving = readProjectPinDrag(event.dataTransfer.getData(PROJECT_PIN_DRAG_TYPE));
        event.preventDefault(); event.stopPropagation();
        if (moving?.provider !== provider) return;
        const before = pinnedProjectMoveBefore(pinOrder, moving.slug, pinSlug, dropSide(event));
        if (before !== undefined) onMovePin?.(moving.slug, before);
        return;
      }
      if (!enabled) return;
      const moving = readSessionDrag(event.dataTransfer.getData(SESSION_DRAG_TYPE));
      if (!moving || moving.provider !== provider) return;
      event.preventDefault(); event.stopPropagation();
      try { onMove(provider, moving.slug, moving.sessionId, folderId); }
      catch (error) { window.alert(error instanceof Error ? error.message : ui('couldNotMoveTheSession')); }
    }}>{children}</div>;
}
