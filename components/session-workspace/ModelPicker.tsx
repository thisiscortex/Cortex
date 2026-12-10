'use client';

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, Info } from 'lucide-react';
import type { AgentModelOption } from '@/lib/agent-config';
import { openExternalUrl } from '@/lib/browser-actions';
import styles from './ModelPicker.module.css';

/**
 * Model dropdown for the composer. A native <select> cannot show plan-locked
 * models with an upgrade hint or react to them, so this is a small listbox:
 * a locked option (`upgradeUrl`) opens the upgrade page in the external
 * browser instead of being selected. The menu is portalled with fixed
 * positioning because the composer toolbar scrolls horizontally and would
 * clip an absolutely positioned popup.
 */
export function ModelPicker({
  options,
  value,
  disabled,
  emptyLabel,
  title,
  describedBy,
  onChange,
}: {
  options: AgentModelOption[];
  value: string;
  disabled?: boolean;
  emptyLabel: string;
  title: string;
  describedBy?: string;
  onChange: (model: string) => void;
}) {
  const t = useTranslations('sessionWorkspace');
  const listId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const [activeIndex, setActiveIndex] = useState(-1);
  const selected = options.find((option) => option.value === value);
  const hasOptions = options.length > 0;

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setActiveIndex(-1);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const closeOnPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) close(false);
    };
    const closeOnLayoutChange = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener('mousedown', closeOnPointer);
    window.addEventListener('resize', closeOnLayoutChange);
    window.addEventListener('scroll', closeOnLayoutChange, true);
    return () => {
      document.removeEventListener('mousedown', closeOnPointer);
      window.removeEventListener('resize', closeOnLayoutChange);
      window.removeEventListener('scroll', closeOnLayoutChange, true);
    };
  }, [open, close]);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const column = triggerRef.current?.closest('#chat-input')?.getBoundingClientRect();
    const left = Math.max(8, column?.left ?? 8);
    const right = Math.min(window.innerWidth - 8, column?.right ?? window.innerWidth - 8);
    const width = Math.min(340, Math.max(0, right - left));
    const zoom = triggerRef.current?.offsetWidth ? rect.width / triggerRef.current.offsetWidth : 1;
    setMenuStyle({
      left: Math.max(left, Math.min(rect.left, right - width)) / zoom,
      bottom: (window.innerHeight - rect.top + 8) / zoom,
      width: width / zoom,
      maxWidth: width / zoom,
      minWidth: Math.min(rect.width, width) / zoom,
      maxHeight: Math.min(420, rect.top - 16) / zoom,
    });
    setOpen(true);
    const index = options.findIndex((option) => option.value === value);
    setActiveIndex(index === -1 ? 0 : index);
  };

  const choose = (option: AgentModelOption) => {
    if (option.upgradeUrl) {
      void openExternalUrl(option.upgradeUrl);
    } else if (!option.disabled && option.value !== value) {
      onChange(option.value);
    }
    close(true);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    const last = options.length - 1;
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(event.key === 'Escape');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index >= last ? 0 : index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index <= 0 ? last : index - 1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActiveIndex(event.key === 'Home' ? 0 : last);
    } else if ((event.key === 'Enter' || event.key === ' ') && options[activeIndex]) {
      event.preventDefault();
      choose(options[activeIndex]);
    }
  };

  return (
    <div className={styles.root} ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className={`agent-chat-select agent-chat-model ${styles.trigger}`}
        onClick={() => (open ? close(false) : openMenu())}
        disabled={disabled || !hasOptions}
        aria-label={t('model')}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        title={title}
      >
        <span className={styles.triggerLabel}>{hasOptions ? selected?.label || value : emptyLabel}</span>
        <ChevronDown size={13} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open && createPortal(
        <ul
          ref={menuRef}
          className={styles.menu}
          style={menuStyle}
          id={listId}
          role="listbox"
          aria-label={t('model')}
        >
          {options.map((option, index) => {
            const locked = !!option.upgradeUrl;
            const isSelected = option.value === value;
            return (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled && !locked ? true : undefined}
                className={[
                  styles.option,
                  index === activeIndex ? styles.active : '',
                  option.disabled && !locked ? styles.unavailable : '',
                ].join(' ')}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                title={locked ? t('requiresUpgradeHint') : option.value}
              >
                <span className={styles.check} aria-hidden="true">
                  {isSelected && <Check size={13} strokeWidth={2.6} />}
                </span>
                <span className={styles.optionLabel}>{option.label}</span>
                {locked && (
                  <span className={styles.upgrade}>
                    <Info size={12} strokeWidth={2.3} aria-hidden="true" />
                    {t('requiresUpgrade')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </div>
  );
}
