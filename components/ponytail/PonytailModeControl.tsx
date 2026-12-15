'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown } from 'lucide-react';
import {
  PONYTAIL_MODES,
  type PonytailMode,
} from '@/lib/ponytail';
import { PonytailMark } from './PonytailMark';
import { useBesidePanelPlacement } from '../chat/composer/useBesidePanelPlacement';
import styles from './ponytail.module.css';


export function PonytailModeControl({
  mode,
  disabled,
  onChange,
}: {
  mode: PonytailMode;
  disabled?: boolean;
  onChange: (mode: PonytailMode) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('ponytail');
  const active = mode !== 'off';
  const [open, setOpen] = useState(false);
  const [hoveredMode, setHoveredMode] = useState<PonytailMode | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // Inside the + panel the levels float beside the panel instead of expanding it.
  const floating = useBesidePanelPlacement(open, rootRef, 288);

  useEffect(() => {
    if (!open) return;
    const closeOnPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnPointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnPointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const choose = (next: PonytailMode) => {
    setOpen(false);
    setHoveredMode(null);
    if (next !== mode) onChange(next);
  };

  const wrapMenu = (menu: React.ReactElement) => (floating ? createPortal(menu, document.body) : menu);
  const detail = hoveredMode ? t(hoveredMode + 'Help') : t('hoverHelp');
  return (
    <div className={`${styles.root} composer-popover-root`} ref={rootRef}>
      <button
        type="button"
        className={`${styles.control}${active ? ` ${styles.active}` : ''}`}
        disabled={disabled}
        aria-label={t("ponytailMode")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={active
          ? ui('ponytailValueIsActiveForThisSession', { value: t(mode) })
          : ui('enablePonytailHint')}
        onClick={() => setOpen((current) => !current)}
      >
        <PonytailMark />
        <span className={styles.label}>Ponytail {t(mode)}</span>
        <ChevronDown className={styles.chevron} size={13} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open && wrapMenu(
        <div className={floating ? `${styles.menu} ${styles.floating}` : styles.menu} role="menu" id={menuId} ref={menuRef}
          style={floating ? { ...floating } : undefined} aria-label={t("ponytailMode")}>
          <div className={styles.heading}>{t("ponytailLevel")}</div>
          {PONYTAIL_MODES.map((value) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={mode === value}
              className={`${styles.option}${mode === value ? ` ${styles.selected}` : ''}`}
              title={t(value + 'Help')}
              onPointerEnter={() => setHoveredMode(value)}
              onPointerLeave={() => setHoveredMode(null)}
              onFocus={() => setHoveredMode(value)}
              onBlur={() => setHoveredMode(null)}
              onClick={() => choose(value)}
            >
              <PonytailMark size={17} />
              <span>{t(value)}</span>
              {mode === value && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
            </button>
          ))}
          <div className={styles.description} role="tooltip">{detail}</div>
        </div>
      )}
    </div>
  );
}
