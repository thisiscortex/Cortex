'use client';

import { useTranslations } from 'next-intl';
import { computerBackendsFor, effectiveComputerBackend, type ComputerBackend } from '@/lib/computer-backend';
import { getDeskDiveBridge } from './deskDiveBridge';
import styles from './computer-backend-picker.module.css';

/** Product names, not translated; short enough to share one row. */
const LABELS: Record<ComputerBackend, { short: string; full: string }> = {
  cua: { short: 'CUA', full: 'Cortex driver (CUA)' },
  deskdive: { short: 'DeskDive', full: 'DeskDive' },
  openai: { short: 'OpenAI', full: 'OpenAI Computer Use' },
  'skydive-reverse': { short: 'Skyreverse', full: 'Skyreverse' },
};

/** Segmented choice of who drives the computer; hidden when there is only one. */
export function ComputerBackendPicker({ provider, backend, disabled, onChange }: {
  provider: string | undefined;
  backend: ComputerBackend;
  disabled?: boolean;
  onChange: (next: ComputerBackend) => void;
}) {
  const t = useTranslations('sessionWorkspace');
  // DeskDive also needs its host bridge (desktop app only).
  const options = computerBackendsFor(provider).filter((value) => value !== 'deskdive' || !!getDeskDiveBridge());
  if (options.length < 2) return null;
  const selected = effectiveComputerBackend(provider, backend);
  return (
    // The extra wrapper keeps the + menu's row style (`> div > button`) off the segments.
    <div className={styles.root}>
      <div className={styles.track} role="radiogroup" aria-label={t('computerBackendGroup')}>
        {options.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected === value}
            className={styles.option}
            disabled={disabled}
            title={LABELS[value].full}
            onClick={() => { if (selected !== value) onChange(value); }}
          >
            {LABELS[value].short}
          </button>
        ))}
      </div>
    </div>
  );
}
