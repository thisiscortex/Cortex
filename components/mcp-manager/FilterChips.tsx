import styles from './directory-browser.module.css';

export interface FilterChipOption {
  id: string;
  label: string;
  count?: number;
}

// Primitive: a single-select pill group (All / Installed / category …).
export default function FilterChips({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: FilterChipOption[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}) {
  return (
    <div className={styles.chips} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          className={`${styles.chip}${value === option.id ? ` ${styles.chipActive}` : ''}`}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          {option.count !== undefined && <span className={styles.chipCount}>{option.count}</span>}
        </button>
      ))}
    </div>
  );
}
