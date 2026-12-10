'use client';

// What Cortex Builder is working on, in the rail of both studios: Cortex
// itself, one of the user's mini apps, or a new mini app. It replaces the
// separate Cortex / Mini app switch: picking Cortex shows the Cortex studio,
// anything else shows the Mini app studio on that source.

import { ChevronDown, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { MiniAppSummary } from './mini-app/useMiniApps';
import styles from './builderTargetPicker.module.css';

/** 'cortex', 'new' (a new mini app), or a mini app source key. */
export type BuilderTargetValue = 'cortex' | 'new' | string;

interface BuilderTargetPickerProps {
  value: BuilderTargetValue;
  apps: MiniAppSummary[];
  disabled?: boolean;
  /** Shown in place of the label while the Cortex workspace switches. */
  busyLabel?: string | null;
  onChange: (value: BuilderTargetValue) => void;
}

export function BuilderTargetPicker({ value, apps, disabled = false, busyLabel = null, onChange }: BuilderTargetPickerProps) {
  const t = useTranslations('cortexBuilder');
  return (
    <div className={styles.targetSwitch}>
      <span className={styles.targetSwitchLabel} title={busyLabel ?? undefined}>
        {busyLabel ?? t('targetLabel')}
      </span>
      <div className={styles.targetSelectWrap}>
        <select
          className={styles.targetSelect}
          aria-label={t('targetLabel')}
          aria-busy={busyLabel !== null}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="cortex">{t('targetCortex')}</option>
          {apps.length > 0 ? (
            <optgroup label={t('targetMiniApps')}>
              {apps.map((app) => <option key={app.key} value={app.key}>{app.name}</option>)}
            </optgroup>
          ) : null}
          <option value="new">{t('targetNewMiniApp')}</option>
        </select>
        {busyLabel !== null
          ? <Loader2 className={`${styles.spinner} ${styles.targetSelectIcon}`} size={14} aria-hidden />
          : <ChevronDown className={styles.targetSelectIcon} size={14} aria-hidden />}
      </div>
    </div>
  );
}
