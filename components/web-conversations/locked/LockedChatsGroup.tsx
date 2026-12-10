'use client';

import { useTranslations } from 'next-intl';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { timeAgo } from '../../format';
import type { LockedChatsController } from './useLockedChats';
import styles from './locked.module.css';

/** "Locked chats" group under a chat list. ChatGPT never returns locked chats
 *  from its recent list or search, so titles appear only after the user enters
 *  the PIN, and `query` (the list's search text) is matched against them here. */
export default function LockedChatsGroup({
  controller,
  query = '',
  onOpen,
  activeId = null,
}: {
  controller: LockedChatsController;
  query?: string;
  /** Opens a locked chat in place; it stays locked (the PIN is attached to its requests). */
  onOpen: (chat: { id: string; name: string; updatedAt?: string }) => void;
  activeId?: string | null;
}) {
  const t = useTranslations('webConversations');
  if (!controller.enabled || !controller.available) return null;

  const { locked, pending } = controller;
  const needle = query.trim().toLowerCase();
  const visible = locked && needle ? locked.filter((chat) => chat.name.toLowerCase().includes(needle)) : locked;

  return (
    <section className={styles.group} aria-label={t('lock.groupTitle')}>
      <div className={styles.groupHeader}>
        <LockKeyhole size={13} strokeWidth={2.2} aria-hidden="true" />
        <span className={styles.groupTitle}>{t('lock.groupTitle')}</span>
        {locked && (
          <button type="button" className={styles.linkButton} onClick={controller.hideLocked}>
            {t('lock.hide')}
          </button>
        )}
      </div>
      {locked === null ? (
        <>
          <button type="button" className={styles.showButton} onClick={controller.revealLocked} disabled={pending}>
            <LockKeyhole size={13} strokeWidth={2.2} aria-hidden="true" />
            {pending ? t('lock.loading') : t('lock.show')}
          </button>
          {needle && <div className={styles.hint}>{t('lock.searchHint')}</div>}
        </>
      ) : !visible?.length ? (
        <div className={styles.message}>{t(needle ? 'lock.noMatches' : 'lock.empty')}</div>
      ) : (
        visible.map((chat) => (
          <div
            key={chat.id}
            className={`conv-item ${styles.lockedRow}${activeId === chat.id ? ' active' : ''}`}
            onContextMenu={(event) => controller.openLockedRowMenu(event, chat)}
          >
            <button type="button" className={styles.lockedOpen} onClick={() => onOpen(chat)}>
              <LockKeyhole size={13} strokeWidth={2.2} aria-hidden="true" />
              <span className={styles.lockedText}>
                <span className={`conv-title ${styles.block}`}>{chat.name}</span>
                {chat.updatedAt && <span className={`conv-preview ${styles.block}`}>{timeAgo(chat.updatedAt)}</span>}
              </span>
            </button>
            <button
              type="button"
              className={styles.unlockButton}
              aria-label={`${t('lock.menuUnlock')}: ${chat.name}`}
              title={t('lock.menuUnlock')}
              onClick={(event) => controller.openLockedRowMenu(event, chat)}
            >
              <LockKeyholeOpen size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        ))
      )}
    </section>
  );
}
