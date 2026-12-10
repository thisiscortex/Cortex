'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { LOCALE_DISPLAY, type SupportedLocale } from '@/lib/i18n/config';
import styles from './LanguagePickerDropdown.module.css';

interface LanguagePickerDropdownProps {
  currentLocale: SupportedLocale;
  onSelectLocale: (locale: SupportedLocale) => void;
  disabled?: boolean;
  label?: string;
}

export function LanguagePickerDropdown({
  currentLocale,
  onSelectLocale,
  disabled = false,
  label = 'Select language',
}: LanguagePickerDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedDisplay = LOCALE_DISPLAY.find((item) => item.value === currentLocale) || LOCALE_DISPLAY[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleSelect = (locale: SupportedLocale) => {
    setOpen(false);
    if (locale !== currentLocale) {
      onSelectLocale(locale);
    }
  };

  return (
    <div className={styles.container} ref={containerRef}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
      >
        <span className={styles.triggerContent}>
          <span className={styles.flag}>{selectedDisplay.flag}</span>
          <span className={styles.label}>{selectedDisplay.label}</span>
        </span>
        <ChevronDown
          size={13}
          strokeWidth={2.3}
          aria-hidden="true"
          className={`${styles.chevron}${open ? ` ${styles.chevronOpen}` : ''}`}
        />
      </button>

      {open && (
        <div className={styles.dropdownMenu} role="listbox" aria-label={label}>
          {LOCALE_DISPLAY.map((item) => {
            const isSelected = item.value === currentLocale;
            return (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`${styles.optionItem}${isSelected ? ` ${styles.optionItemActive}` : ''}`}
                onClick={() => handleSelect(item.value)}
              >
                <span className={styles.optionContent}>
                  <span className={styles.flag}>{item.flag}</span>
                  <span>{item.label}</span>
                </span>
                {isSelected && (
                  <Check size={14} strokeWidth={2.4} className={styles.checkIcon} aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default LanguagePickerDropdown;
