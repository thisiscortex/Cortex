'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Paperclip, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import { COMPOSER_MENU_SECTIONS, COMPOSER_MENU_SECTION_STYLE, type ComposerMenuRefs } from './composerMenu';
import styles from './composer-more.module.css';

export function PlusMenu({ disabled, onAddFiles, menuRefs, directAttachmentPicker }: {
  disabled?: boolean;
  onAddFiles: () => void;
  menuRefs?: ComposerMenuRefs;
  directAttachmentPicker?: boolean;
}) {
  const t = useTranslations('chat');
  const more = useTranslations('composerMore');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((restore: boolean) => {
    setOpen(false);
    if (restore) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const update = () => setActive(!!panel.querySelector('[aria-pressed="true"], [role="switch"][aria-checked="true"], [data-composer-option-active="true"]'));
    const observer = new MutationObserver(update);
    observer.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-checked', 'data-composer-option-active'] });
    update();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const inside = (target: Node) => {
      if (rootRef.current?.contains(target)) return true;
      return [...(panelRef.current?.querySelectorAll('[aria-controls]') || [])].some(trigger => {
        const controlled = trigger.getAttribute('aria-controls');
        return controlled && document.getElementById(controlled)?.contains(target);
      });
    };
    const onDown = (event: MouseEvent) => { if (!inside(event.target as Node)) close(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (panelRef.current?.querySelector('[aria-expanded="true"]')) return;
      event.preventDefault();
      close(true);
    };
    const onAction = (event: MouseEvent) => {
      if ((event.target as Element).closest('[data-composer-menu-close]')) close(false);
    };
    const frame = requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
    const panel = panelRef.current;
    panel?.addEventListener('click', onAction);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      panel?.removeEventListener('click', onAction);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  const pickFiles = () => { close(false); onAddFiles(); };
  return <div className={'plus-menu-root ' + styles.root} ref={rootRef}>
    {open && <AppOverlay hidden aria-hidden="true" />}
    <div ref={panelRef} id={id} className={'plus-menu ' + styles.panel} role="dialog"
      aria-label={more('title')} hidden={!open}>
      {COMPOSER_MENU_SECTIONS.map(section => <section key={section} className={styles.section} data-composer-section={section}>
        <h3 className={styles.heading} data-tone={COMPOSER_MENU_SECTION_STYLE[section].tone}>
          {(() => { const Icon = COMPOSER_MENU_SECTION_STYLE[section].icon; return <Icon size={13} strokeWidth={2.3} aria-hidden="true" />; })()}{more(section)}
        </h3>
        <div className={styles.items} ref={menuRefs?.[section]}>
          {section === 'attachments' && <button type="button" className={styles.item} disabled={disabled} onClick={pickFiles}>
            <Paperclip size={17} strokeWidth={2.1} aria-hidden="true" /><span>{t('addFilesOrPhotos')}</span>
          </button>}
        </div>
      </section>)}
    </div>
    <button ref={buttonRef} type="button" className={'composer-plus-btn ' + styles.trigger}
      disabled={directAttachmentPicker && disabled} aria-label={directAttachmentPicker ? t('addFilesOrPhotos') : more('title')}
      title={directAttachmentPicker ? t('addFilesOrPhotos') : more('title')} aria-expanded={open} aria-controls={id} aria-haspopup="dialog"
      onClick={() => directAttachmentPicker ? pickFiles() : setOpen(current => !current)}>
      <Plus size={18} strokeWidth={2.3} aria-hidden="true" />
      {active && <span className={styles.dot} aria-label={more('activeTools')} />}
    </button>
  </div>;
}

export default PlusMenu;
