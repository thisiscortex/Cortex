'use client';

import styles from './notification-settings.module.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/** Single-choice pill group rendered as a radiogroup. Presentational only. */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  disabled = false,
  stretch = false,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  disabled?: boolean;
  /** Fill the row with equal-width segments instead of hugging the labels. */
  stretch?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className={`${styles.segmented}${stretch ? ` ${styles.segmentedStretch}` : ''}`} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`${styles.segment}${selected ? ` ${styles.segmentActive}` : ''}`}
            disabled={disabled}
            onClick={() => { if (!selected) onChange(option.value); }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
