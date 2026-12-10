import { Check } from 'lucide-react';
import styles from './response-style.module.css';

export function ResponseStyleOption({
  checked,
  disabled,
  label,
  detail,
  onClick,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      className={`${styles.option}${checked ? ` ${styles.selected}` : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={styles.optionCopy}>
        <span>{label}</span>
        <span className={styles.optionDetail}>{detail}</span>
      </span>
      {checked && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
    </button>
  );
}
