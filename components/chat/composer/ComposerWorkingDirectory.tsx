'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, FolderOpen, FolderPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useNativeViewOcclusion } from '@/components/NativeViewOcclusion';
import styles from './composer-working-directory.module.css';

export function ComposerWorkingDirectory({ path, input, onPick, onChange }: {
  path: string;
  input: RefObject<HTMLInputElement | null>;
  onPick: (create?: boolean) => Promise<void>;
  onChange: (path: string) => void;
}) {
  const t = useTranslations('chat');
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useNativeViewOcclusion(open);
  const label = path.split(/[\\/]/).filter(Boolean).pop() || path || t('workingFolderDefault');
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const pick = (create = false) => {
    setOpen(false);
    trigger.current?.focus();
    void onPick(create);
  };
  return <div className={styles.root} ref={root} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      const items = [...root.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
    if (event.key === 'Tab') setOpen(false);
  }}>
    <input ref={input} type="file" hidden
      {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      onChange={event => {
        const file = event.currentTarget.files?.[0] as (File & { path?: string }) | undefined;
        if (file?.path) {
          const parent = file.path.slice(0, -(file.name.length + 1));
          onChange(parent || file.path);
        }
        event.currentTarget.value = '';
      }} />
    <button ref={trigger} type="button" className={styles.trigger} aria-label={`${t('chooseWorkingDirectory')}: ${label}`}
      aria-haspopup="menu" aria-expanded={open} title={path || t('workingFolderDefaultHint')}
      onClick={() => setOpen(value => !value)} onKeyDown={event => {
        if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); }
      }}>
      <FolderOpen size={15} aria-hidden="true" /><span>{label}</span><ChevronDown size={12} aria-hidden="true" />
    </button>
    {open && <div className={styles.menu} role="menu" aria-label={t('chooseWorkingDirectory')}>
      {path && <div className={styles.path} title={path}>{path}</div>}
      <button type="button" role="menuitem" onClick={() => pick()}><FolderOpen size={16} aria-hidden="true" />{t('workingFolderChoose')}</button>
      <button type="button" role="menuitem" onClick={() => pick(true)}><FolderPlus size={16} aria-hidden="true" />{t('workingFolderCreate')}</button>
    </div>}
  </div>;
}
