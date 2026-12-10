'use client';

import type { CSSProperties } from 'react';
import { BotIcon, ChevronDown, LoaderCircle, Pin, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { InlineRename } from './InlineRename';
import { TagGlyph } from '../project-tags/TagGlyph';
import { PROJECT_PIN_DRAG_TYPE } from './sidebarFolders';
import pagerStyles from './ProjectSessionPager.module.css';
import tagStyles from '../project-tags/project-tags.module.css';
import styles from './ProjectHeader.module.css';

export function ProjectHeader({
  collapsed,
  isOpenProject,
  derivedLabel,
  displayLabel,
  editing,
  pinned,
  hiddenWorking = false,
  folderColor,
  folderTagName,
  folderTagColor,
  pinDragPayload,
  builderWorkspace,
  openbotWorkspace,
  onToggle,
  onOpenContextMenu,
  onNewSession,
  onRename,
  onCancelRename,
  onOpenBuilder,
  onOpenOpenbot,
}: {
  collapsed: boolean;
  isOpenProject: boolean;
  derivedLabel: string;
  displayLabel: string;
  editing: boolean;
  pinned: boolean;
  /** A session inside the collapsed folder is working, so its own row cannot show it. */
  hiddenWorking?: boolean;
  /** The chevron and name's color; absent keeps the normal text color. */
  folderColor?: string;
  /** Named in the row while it is hovered or focused. */
  folderTagName?: string;
  folderTagColor?: string;
  pinDragPayload?: string;
  builderWorkspace: boolean;
  openbotWorkspace: boolean;
  onToggle: () => void;
  onOpenContextMenu: (x: number, y: number) => void;
  onNewSession: () => void;
  onRename: (name: string) => Promise<void>;
  onCancelRename: () => void;
  onOpenBuilder?: () => void;
  onOpenOpenbot?: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  return (
    <div
      className={`project-label${collapsed ? ' collapsed' : ''}${isOpenProject ? ' active-project' : ''}`}
      title={derivedLabel}
      draggable={!!pinDragPayload && !editing}
      onDragStart={(event) => {
        if (!pinDragPayload || editing) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(PROJECT_PIN_DRAG_TYPE, pinDragPayload);
      }}
      onClick={(event) => { if (event.target === event.currentTarget && !editing) onToggle(); }}
      onContextMenu={(event) => {
        event.preventDefault();
        onOpenContextMenu(event.clientX, event.clientY);
      }}
    >
      <span
        className={`${styles.toggle}${folderColor ? ` ${tagStyles.folderTint}` : ''}`}
        style={folderColor ? { '--folder-color': folderColor } as CSSProperties : undefined}
        role={editing ? undefined : 'button'}
        tabIndex={editing ? -1 : 0}
        aria-expanded={editing ? undefined : !collapsed}
        onClick={(event) => {
          if (editing) return;
          event.stopPropagation();
          onToggle();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || editing) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onToggle();
            return;
          }
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            onOpenContextMenu(bounds.left + 16, bounds.bottom);
          }
        }}
      >
        <ChevronDown className="arrow" size={13} strokeWidth={2.3} aria-hidden="true" />
        {editing ? (
          <InlineRename
            value={displayLabel}
            label={t('renameFolder')}
            onSave={onRename}
            onCancel={onCancelRename}
          />
        ) : <span className="project-label-text">{displayLabel}</span>}
        {pinned ? <Pin className={pagerStyles.projectPin} size={12} strokeWidth={2.4} aria-label={t('pinnedProject')} /> : null}
        {hiddenWorking && !editing ? (
          <span className={styles.working} data-project-working="true" role="img" aria-label={t('projectSessionWorking')} title={t('projectSessionWorking')}>
            <LoaderCircle size={12} strokeWidth={2.25} aria-hidden="true" />
          </span>
        ) : null}
      </span>
      {folderTagName && !editing ? (
        <span className={tagStyles.folderTagHint}>
          <TagGlyph color={folderTagColor ?? null} />
          <span className={tagStyles.rowName}>{folderTagName}</span>
        </span>
      ) : null}
      {!editing || builderWorkspace || openbotWorkspace ? (
        <span className={styles.actions}>
          {!editing ? (
            <button
              type="button"
              className={styles.newSession}
              title={t('newSession')}
              aria-label={t('newSession')}
              draggable={false}
              onClick={(event) => { event.stopPropagation(); onNewSession(); }}
              onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}
            >
              <Plus size={13} strokeWidth={2.4} aria-hidden="true" />
            </button>
          ) : null}
          {builderWorkspace ? (
            <button
              type="button"
              className="cortex-builder-project-badge"
              title={t('openCortexBuilder')}
              aria-label={t('openCortexBuilder')}
              onClick={(event) => { event.stopPropagation(); onOpenBuilder?.(); }}
            >
              <img src="/cortex-builder-icon.png" alt="" width={13} height={13} aria-hidden />
            </button>
          ) : null}
          {openbotWorkspace ? (
            <button
              type="button"
              className="openbot-project-badge"
              title={t('openOpenbot')}
              aria-label={t('openOpenbot')}
              onClick={(event) => { event.stopPropagation(); onOpenOpenbot?.(); }}
            >
              <BotIcon size={13} strokeWidth={2.2} aria-hidden />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

export default ProjectHeader;
