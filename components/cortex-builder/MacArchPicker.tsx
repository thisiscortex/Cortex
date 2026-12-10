'use client';

// Which Macs the macOS build is for: both kinds (the default), or Apple
// Silicon or Intel alone. Building one is faster, but Macs of the other kind
// can neither install nor update to that release, so the trade-off is said
// right under the choice whenever one kind is left out.

import { useTranslations } from 'next-intl';
import styles from './macArch.module.css';
import type { BuilderMacArch } from './types';

const ORDER: BuilderMacArch[] = ['both', 'arm64', 'x64'];

interface MacArchPickerProps {
  value: BuilderMacArch;
  onChange: (value: BuilderMacArch) => void;
}

export function MacArchPicker({ value, onChange }: MacArchPickerProps) {
  const t = useTranslations('cortexBuilder');
  const label = (arch: BuilderMacArch) => (arch === 'both' ? t('archBoth') : arch === 'arm64' ? t('archArm64') : t('archX64'));
  return (
    <div className={styles.picker}>
      <div className={styles.segments} role="radiogroup" aria-label={t('archLabel')}>
        {ORDER.map((arch) => (
          <button
            key={arch}
            type="button"
            role="radio"
            aria-checked={value === arch}
            className={`${styles.segment}${value === arch ? ` ${styles.segmentOn}` : ''}`}
            onClick={() => onChange(arch)}
          >
            {label(arch)}
          </button>
        ))}
      </div>
      {value !== 'both' ? (
        <p className={styles.warning}>{t('archOnlyWarning', { left: value === 'arm64' ? t('archX64') : t('archArm64') })}</p>
      ) : null}
    </div>
  );
}

/** The short form shown in summaries and hints ("Apple Silicon + Intel"). */
export function macArchSummary(value: BuilderMacArch, t: (key: string) => string): string {
  return value === 'arm64' ? t('archArm64') : value === 'x64' ? t('archX64') : t('archBoth');
}
