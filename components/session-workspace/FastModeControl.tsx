'use client';

import { Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './FastModeControl.module.css';

export function FastModeControl({
  enabled,
  disabled,
  description,
  onChange,
}: {
  enabled: boolean;
  disabled?: boolean;
  description?: string;
  onChange: (enabled: boolean) => void;
}) {
  const t = useTranslations('sessionWorkspace');
  const action = t(enabled ? 'fastModeDisable' : 'fastModeEnable');
  const title = [action, t('fastModeCaveat'), description].filter(Boolean).join('\n');

  return (
    <button
      type="button"
      className={styles.button}
      data-enabled={enabled}
      disabled={disabled}
      aria-label={action}
      aria-pressed={enabled}
      title={title}
      onClick={() => onChange(!enabled)}
    >
      <Zap className={styles.icon} size={14} strokeWidth={2.3} aria-hidden="true" />
      <span className={styles.label}>{t('fastMode')}</span>
    </button>
  );
}
