'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { PanelsTopLeft } from 'lucide-react';
import styles from './header-more-menu.module.css';

const INTERACTIVE_SELECTOR = 'button, summary, a[href], [role="button"]';

function groupControls(group: HTMLElement): HTMLElement[] {
  const items = group.querySelector<HTMLElement>('[data-header-tools-items]');
  const panel = group.closest<HTMLElement>('[data-header-tools-panel]');
  if (!items) return [];
  return Array.from(items.children).flatMap((child) => {
    const element = child as HTMLElement;
    const control = element.matches(INTERACTIVE_SELECTOR)
      ? element
      : element.querySelector<HTMLElement>(INTERACTIVE_SELECTOR);
    const dialog = control?.closest<HTMLElement>('[role="dialog"]');
    if (!control || (dialog && dialog !== panel)) return [];
    for (let current: HTMLElement | null = control; current && current !== items; current = current.parentElement) {
      if (current.hidden || current.getAttribute('aria-hidden') === 'true') return [];
    }
    if (control.matches(':disabled')) return [];
    return [control];
  });
}

function panelControls(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>('[data-header-tools-group]'))
    .flatMap(groupControls);
}

/**
 * One Session tools hub for the header's heterogeneous buttons, links and
 * details controls. The panel stays mounted while closed so an owned portal or
 * nested surface survives. Ordinary actions close the hub; popover/details
 * triggers keep it open beside the hub.
 */
export function HeaderMoreMenu({ primary, children }: { primary?: ReactNode; children: ReactNode }) {
  const t = useTranslations('sessionWorkspace');
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [activeCount, setActiveCount] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const panelId = useId();

  openRef.current = open;

  // Children are conditional fragments, so emptiness and "some item is on"
  // can only be read from what actually rendered.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const sync = () => {
      const groups = Array.from(panel.querySelectorAll<HTMLElement>('[data-header-tools-group]'));
      const controls = groups.flatMap((group) => {
        const next = groupControls(group);
        if (group.hidden === (next.length > 0)) group.hidden = next.length === 0;
        return next;
      });
      setEmpty(controls.length === 0);
      setActiveCount(controls.filter((control) => (
        control.classList.contains('active') || control.getAttribute('aria-pressed') === 'true'
      )).length);
      const focused = document.activeElement as HTMLElement | null;
      const focusedDetails = focused?.closest('details');
      const focusedDialog = focused?.closest<HTMLElement>('[role="dialog"]');
      const insideNestedSurface = (!!focusedDialog && focusedDialog !== panel)
        || (!!focusedDetails && focusedDetails.querySelector(':scope > summary') !== focused);
      if (openRef.current && !insideNestedSurface && (
        focused === document.body || (!!focused && panel.contains(focused) && !controls.includes(focused))
      )) {
        (controls[0] ?? triggerRef.current)?.focus();
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(panel, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'disabled', 'hidden', 'aria-hidden', 'aria-pressed'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => panelRef.current && panelControls(panelRef.current)[0]?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: globalThis.MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      requestAnimationFrame(() => triggerRef.current?.focus());
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const onItemClick = (event: MouseEvent<HTMLDivElement>) => {
    const control = (event.target as HTMLElement).closest<HTMLElement>(INTERACTIVE_SELECTOR);
    const panel = panelRef.current;
    if (!control || !panel?.contains(control)) return;
    const topLevel = panelControls(panel);
    if (!topLevel.includes(control)) {
      // Buttons inside a nested dialog belong to that dialog. A Subagent row
      // lives inside details without dialog semantics and opens a separate
      // drawer, so close the outer hub after its own handler runs.
      if (control.closest('[role="dialog"]')) {
        event.stopPropagation();
        return;
      }
      if (control.closest('details')) setOpen(false);
      return;
    }
    const dialog = control.closest<HTMLElement>('[role="dialog"]');
    if (dialog && dialog !== panel) {
      event.stopPropagation();
      return;
    }
    if (control.tagName === 'SUMMARY' || control.hasAttribute('aria-expanded')) return;
    setOpen(false);
  };

  return (
    <div className={`${styles.wrap}${empty ? ` ${styles.empty}` : ''}`} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`browser-quick-btn ${styles.trigger}${open || activeCount ? ' active' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-label={activeCount
          ? `${t('sessionTools')}. ${t('activeTools', { count: activeCount })}`
          : t('sessionTools')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        title={t('sessionTools')}
      >
        <PanelsTopLeft className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
        <span className={styles.triggerLabel}>{t('toolsGroup')}</span>
        {activeCount ? (
          <span className={styles.count} data-header-tools-count aria-label={t('activeTools', { count: activeCount })}>
            {activeCount}
          </span>
        ) : null}
      </button>
      <div
        ref={panelRef}
        id={panelId}
        className={styles.panel}
        role="dialog"
        aria-label={t('sessionTools')}
        data-header-tools-panel
        hidden={!open}
        onClick={onItemClick}
      >
        <section className={styles.group} data-header-tools-group>
          <h2 className={styles.groupLabel}>{t('toolsGroup')}</h2>
          <div className={styles.groupItems} data-header-tools-items>{primary}</div>
        </section>
        <section className={styles.group} data-header-tools-group>
          <h2 className={styles.groupLabel}>{t('moreActions')}</h2>
          <div className={styles.groupItems} data-header-tools-items>{children}</div>
        </section>
      </div>
    </div>
  );
}

export default HeaderMoreMenu;
