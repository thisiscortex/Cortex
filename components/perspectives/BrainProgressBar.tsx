'use client';

import styles from './brainBuildProgress.module.css';

export function BrainProgressBar({ label, value, valueText }: { label: string; value?: number; valueText?: string }) {
  return <div className={styles.track} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={valueText}>
    <div className={`${styles.fill} ${value === undefined ? styles.indeterminate : ''}`} style={value === undefined ? undefined : { width: `${value}%` }} />
  </div>;
}
