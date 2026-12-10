'use client';

import { useRef } from 'react';
import { Plus, X } from 'lucide-react';
import type { SessionWorkbenchTab } from '@/lib/session-workbench';
import styles from './session-workbench.module.css';

export function SessionWorkbenchTabStrip({
  tabs,
  activeTabId,
  labels,
  onActivate,
  onClose,
  onAdd,
}: {
  tabs: readonly SessionWorkbenchTab[];
  activeTabId: string | null;
  labels: { tabs: string; add: string; close: (title: string) => string };
  onActivate: (tabId: string) => void;
  onClose: (tab: SessionWorkbenchTab) => void;
  onAdd: () => void;
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const focusAt = (index: number) => {
    const tab = tabs[(index + tabs.length) % tabs.length];
    if (tab) refs.current.get(tab.id)?.focus();
  };
  return (
    <header className={styles.tabBar}>
      <div className={styles.tabList} role="tablist" aria-label={labels.tabs}>
        {tabs.map((tab, index) => {
          const selected = activeTabId === tab.id;
          return (
            <div key={tab.id} className={`${styles.tab}${selected ? ` ${styles.tabActive}` : ''}`}>
              <button
                ref={(node) => { if (node) refs.current.set(tab.id, node); else refs.current.delete(tab.id); }}
                type="button"
                role="tab"
                id={`session-workbench-tab-${tab.id}`}
                aria-controls={`session-workbench-panel-${tab.id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className={styles.tabSelect}
                onClick={() => onActivate(tab.id)}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  if (event.key === 'Home') focusAt(0);
                  else if (event.key === 'End') focusAt(tabs.length - 1);
                  else focusAt(index + (event.key === 'ArrowRight' ? 1 : -1));
                }}
              >
                <span className={styles.tabTitle}>{tab.title}</span>
              </button>
              <button type="button" className={styles.tabClose} aria-label={labels.close(tab.title)} onClick={() => onClose(tab)}>
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className={styles.addTab} aria-label={labels.add} title={labels.add} onClick={onAdd}>
        <Plus size={17} aria-hidden="true" />
      </button>
    </header>
  );
}
