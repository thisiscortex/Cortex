'use client';
import { SESSION_DRAG_TYPE } from './sidebarFolders';

import { useCallback, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, PinOff } from 'lucide-react';
import type { Project } from '@/lib/types';
import type { Source } from '../ChatView';
import { copyTextToClipboard } from '@/lib/browser-actions';
import { sessionActivityKey } from '@/lib/session-activity';
import { timeAgo } from '../format';
import { HoverScrollTitle } from './HoverScrollTitle';
import { SessionActivityIndicator } from './SessionActivityIndicator';
import { SessionFinishedIndicator } from './SessionFinishedIndicator';
import { SessionAttentionIndicator } from './SessionAttentionIndicator';
import type { SessionAttention } from './hooks/useSessionAttention';
import { SessionContextMenu } from './SessionContextMenu';
import { downloadSessionTranscript } from './downloadSessionTranscript';
import { revealSessionFile, sessionRowChatBase, sessionRowKey } from './sessionRowActions';
import type { SessionPinRef, SessionPinsState } from './hooks/useSessionPins';
import type { OpenChat, Provider } from './types';
import styles from './PinnedSessionsGroup.module.css';

interface PinnedRow {
  pin: SessionPinRef;
  session: Project['sessions'][number];
  projectLabel: string;
}

interface MenuState { x: number; y: number; pin: SessionPinRef }

/**
 * The Codex-style "Pinned" section above the project groups. Rows are looked
 * up in the loaded page, with the bounded catalog resolver supplying older
 * pinned metadata. Missing/locked rows do not render. Rows remain draggable.
 */
export function PinnedSessionsGroup({
  projects,
  pinsState,
  provider,
  source,
  activeKey,
  openChat,
  readOnly,
  workingSessionKeys,
  unseenFinishedSessionKeys,
  sessionAttention,
}: {
  projects: readonly Project[];
  pinsState: SessionPinsState;
  provider: Provider;
  source: Source;
  activeKey: string | null;
  openChat: OpenChat;
  readOnly: boolean | ((session: Project['sessions'][number]) => boolean);
  workingSessionKeys?: ReadonlySet<string>;
  unseenFinishedSessionKeys?: ReadonlySet<string>;
  sessionAttention?: ReadonlyMap<string, SessionAttention>;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const [collapsed, setCollapsed] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dragging, setDragging] = useState<SessionPinRef | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const { pins, resolvedSessions, setPinned, movePin } = pinsState;

  const rows = useMemo(() => {
    const bySlug = new Map(projects.map((project) => [project.slug, project]));
    return pins.flatMap((pin): PinnedRow[] => {
      const project = bySlug.get(pin.slug);
      const loaded = project?.sessions.find((candidate) => candidate.sessionId === pin.sessionId);
      const resolved = resolvedSessions.get(`${pin.slug}\0${pin.sessionId}`);
      const session = loaded ?? resolved?.session;
      const projectLabel = project?.label ?? resolved?.projectLabel;
      return session && projectLabel ? [{ pin, session, projectLabel }] : [];
    });
  }, [pins, projects, resolvedSessions]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const endDrag = useCallback(() => { setDragging(null); setDropTarget(null); }, []);

  if (!rows.length) return null;

  return (
    <div className="project-group">
      <div className={`project-label${collapsed ? ' collapsed' : ''}`} onClick={() => setCollapsed((value) => !value)}>
        <ChevronDown className="arrow" size={13} strokeWidth={2.3} aria-hidden="true" />
        <span className="project-label-text">{t('pinnedSessions')}</span>
      </div>
      {!collapsed && rows.map(({ pin, session, projectLabel }) => {
        const key = sessionRowKey(provider, source, pin.slug, pin.sessionId);
        const title = session.contactName || session.title;
        const sessionReadOnly = typeof readOnly === 'function' ? readOnly(session) : readOnly;
        const working = workingSessionKeys?.has(sessionActivityKey(provider, pin.sessionId)) === true;
        const unseenFinished = unseenFinishedSessionKeys?.has(sessionActivityKey(provider, pin.sessionId)) === true;
        const attention = sessionAttention?.get(key);
        return (
          <div
            key={key}
            className={`session-item${activeKey === key ? ' active' : ''} ${styles.row}${dropTarget === key ? ` ${styles.dropTarget}` : ''}`}
            title={t('pinnedSessionsHint')}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData(SESSION_DRAG_TYPE, JSON.stringify({ provider, slug: pin.slug, sessionId: pin.sessionId }));
              setDragging(pin);
            }}
            onDragOver={(event) => {
              if (!dragging) return;
              event.preventDefault();
              setDropTarget(key);
            }}
            onDragLeave={() => setDropTarget((current) => (current === key ? null : current))}
            onDrop={(event) => {
              event.preventDefault();
              // Dropping on a row places the dragged pin before it.
              if (dragging) movePin(dragging, pin);
              endDrag();
            }}
            onDragEnd={endDrag}
            onClick={() => openChat(key, sessionRowChatBase({ provider, source, slug: pin.slug, sessionId: pin.sessionId, title, readOnly: sessionReadOnly }))}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, pin });
            }}
          >
            <HoverScrollTitle className="session-title" text={title} />
            <div className={`session-meta ${styles.meta}`}>
              {attention ? <SessionAttentionIndicator attention={attention} /> : <>
                {working ? <SessionActivityIndicator /> : unseenFinished ? <SessionFinishedIndicator /> : null}
                <span className={styles.project}>{projectLabel}</span>
                <span>· {timeAgo(session.mtime)}</span>
              </>}
            </div>
            <button
              type="button"
              className={styles.unpin}
              title={t('unpinSession')}
              aria-label={t('unpinSession')}
              onClick={(event) => { event.stopPropagation(); setPinned(pin.slug, pin.sessionId, false); }}
            >
              <PinOff size={12} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {!collapsed && dragging ? (
        <div
          className={`${styles.endDrop}${dropTarget === 'end' ? ` ${styles.dropTarget}` : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDropTarget('end'); }}
          onDrop={(event) => { event.preventDefault(); movePin(dragging, null); endDrag(); }}
        />
      ) : null}
      {menu && (
        <SessionContextMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          pinned
          onTogglePin={() => { setPinned(menu.pin.slug, menu.pin.sessionId, false); closeMenu(); }}
          onCopyId={() => { copyTextToClipboard(menu.pin.sessionId); closeMenu(); }}
          onReveal={() => { closeMenu(); void revealSessionFile(provider, menu.pin.slug, menu.pin.sessionId); }}
          onExport={() => {
            closeMenu();
            void downloadSessionTranscript({ slug: menu.pin.slug, sessionId: menu.pin.sessionId, provider })
              .catch((error) => window.alert(error instanceof Error ? error.message : ui('couldNotExportTheTranscript')));
          }}
        />
      )}
    </div>
  );
}

export default PinnedSessionsGroup;
