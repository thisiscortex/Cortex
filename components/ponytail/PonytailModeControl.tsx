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

const LEVELS: Record<PonytailMode, { label: string; description: string }> = {
  off: {
    label: 'Off',
    description: 'Use normal Cortex behavior with no Ponytail guidance.',
  },
  lite: {
    label: 'Lite',
    description: 'Build the full request, then point out a materially simpler option when one exists.',
  },
  full: {
    label: 'Full',
    description: 'Prefer existing code, native features, and the smallest correct implementation.',
  },
  ultra: {
    label: 'Ultra',
    description: 'Aggressively challenge speculative scope and remove unnecessary layers or dependencies.',
  },
};

export function PonytailModeControl({
  mode,
  disabled,
  onChange,
}: {
  mode: PonytailMode;
  disabled?: boolean;
  onChange: (mode: PonytailMode) => void;
}) {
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
  const detail = hoveredMode ? LEVELS[hoveredMode].description : 'Hover or focus a level for details.';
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
          ? `Ponytail ${LEVELS[mode].label} is active for this session`
          : 'Enable Cortex-native Ponytail guidance for this session'}
        onClick={() => setOpen((current) => !current)}
      >
        <PonytailMark />
        <span className={styles.label}>Ponytail {LEVELS[mode].label}</span>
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
              title={LEVELS[value].description}
              onPointerEnter={() => setHoveredMode(value)}
              onPointerLeave={() => setHoveredMode(null)}
              onFocus={() => setHoveredMode(value)}
              onBlur={() => setHoveredMode(null)}
              onClick={() => choose(value)}
            >
              <PonytailMark size={17} />
              <span>{LEVELS[value].label}</span>
              {mode === value && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
            </button>
          ))}
          <div className={styles.description} role="tooltip">{detail}</div>
        </div>
      )}
    </div>
  );
}
