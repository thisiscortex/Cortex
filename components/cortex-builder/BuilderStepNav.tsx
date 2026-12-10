'use client';

// The rail's step list, shared by the Cortex and Mini app flows so both read
// as the same five steps. Presentational: the owner decides which steps are
// done, which can be opened, and what selecting one does.

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './builder.module.css';

export interface BuilderStepNavEntry {
  id: number;
  title: string;
  hint: string;
}

interface BuilderStepNavProps {
  steps: BuilderStepNavEntry[];
  current: number;
  done: Record<number, boolean>;
  isDisabled: (id: number) => boolean;
  onSelect: (id: number) => void;
}

export function BuilderStepNav({ steps, current, done, isDisabled, onSelect }: BuilderStepNavProps) {
  const t = useTranslations('cortexBuilder');

  return (
    <nav className={styles.steps} aria-label={t('stepsLabel')}>
      {steps.map((entry) => {
        const isDone = Boolean(done[entry.id]);
        const isCurrent = current === entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            className={`${styles.step}${isCurrent ? ` ${styles.stepActive}` : ''}${isDone ? ` ${styles.stepDone}` : ''}`}
            disabled={isDisabled(entry.id)}
            aria-current={isCurrent ? 'step' : undefined}
            onClick={() => onSelect(entry.id)}
          >
            <span className={`${styles.stepMark}${isDone ? ` ${styles.stepMarkDone}` : ''}${isCurrent && !isDone ? ` ${styles.stepMarkCurrent}` : ''}`}>
              {isDone ? <Check size={14} strokeWidth={3} aria-hidden /> : entry.id}
            </span>
            <span>
              <span className={styles.stepTitle}>
                {entry.title}
              </span>
              <span className={styles.stepHint}>{entry.hint}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
