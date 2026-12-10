'use client';

import { useTranslations } from 'next-intl';
import { Globe, Shield } from 'lucide-react';
import type { ChromeDevToolsTarget } from '@/lib/chrome-devtools-target';
import styles from './chrome-devtools-target-control.module.css';

/** Two-option segmented choice: which browser the Chrome DevTools MCP drives. */
export function ChromeDevToolsTargetControl({
  target,
  disabled,
  onChange,
}: {
  target: ChromeDevToolsTarget;
  disabled?: boolean;
  onChange: (target: ChromeDevToolsTarget) => void;
}) {
  const t = useTranslations('browserDevtools');
  const options = [
    { value: 'isolated' as const, label: t('devTools'), title: t('isolatedProfileTitle'), Icon: Shield, tone: styles.teal },
    { value: 'cortex' as const, label: t('browser'), title: t('cortexBrowserTitle'), Icon: Globe, tone: styles.info },
  ];
  return (
    <div className={styles.root}>
      <div className={styles.track} role="radiogroup" aria-label={t('targetGroupLabel')}>
        {options.map(({ value, label, title, Icon, tone }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={target === value}
            className={`${styles.option} ${tone}`}
            disabled={disabled}
            title={title}
            onClick={() => { if (target !== value) onChange(value); }}
          >
            <Icon size={15} strokeWidth={2.2} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
