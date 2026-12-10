'use client';

import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import {
  combosForPlatform,
  detectShortcutPlatform,
  formatCombo,
  visibleShortcutGroups,
} from './shortcutCatalog';
import styles from './keyboard-shortcuts.module.css';

/** Read-only list of every shortcut, grouped, in the viewer's OS notation. */
export function KeyboardShortcutsDialog({ chatHud, onClose }: { chatHud: boolean; onClose: () => void }) {
  const t = useTranslations('keyboardShortcuts');
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const platform = useMemo(detectShortcutPlatform, []);
  const groups = useMemo(() => visibleShortcutGroups({ platform, chatHud }), [platform, chatHud]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === 'Tab') {
        // Focus alternates between the close button and the scrollable list.
        event.preventDefault();
        (document.activeElement === closeRef.current ? listRef.current : closeRef.current)?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  return createPortal(
    <AppOverlay className="mcp-overlay" onClick={onClose} role="presentation">
      <div
        className={`mcp-card ${styles.card}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-shortcuts-title"
      >
        <div className="mcp-head">
          <div className="mcp-title" id="keyboard-shortcuts-title">{t('title')}</div>
          <button ref={closeRef} type="button" className="mcp-icon-btn" onClick={onClose} aria-label={t('close')}>
            <X size={16} />
          </button>
        </div>
        <div ref={listRef} className={styles.groups} tabIndex={0} role="group" aria-labelledby="keyboard-shortcuts-title">
          {groups.map((group) => (
            <section key={group.id} className={styles.group}>
              <h3 className={styles.groupTitle}>{t(group.id)}</h3>
              <dl className={styles.list}>
                {group.entries.map((entry) => (
                  <div key={entry.id} className={styles.row}>
                    <dt className={styles.label}>{t(entry.id)}</dt>
                    <dd className={styles.combos}>
                      {combosForPlatform(entry, platform).map((combo) => (
                        <span key={combo.join('+')} className={styles.combo}>
                          {formatCombo(combo, platform).map((key) => <kbd key={key} className={styles.key}>{key}</kbd>)}
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </AppOverlay>,
    document.body,
  );
}
