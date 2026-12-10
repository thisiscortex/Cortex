'use client';

// The development app's steps in one line (✓ Pick port  ◌ Launch  ○ Ready), for
// the Builder status line in the chat header: a finished step pops its check,
// the current one spins, the next ones wait greyed; a short bar after them
// fills as the steps advance. The view comes from useDevelopRunView.

import { Check, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DevelopRunStepId, DevelopRunView } from './useDevelopRunView';
import styles from './developRunSteps.module.css';

export const DEVELOP_RUN_STEP_KEY: Record<DevelopRunStepId, string> = {
  stopping: 'devRunStepStopping',
  installing: 'devRunStepInstalling',
  port: 'devRunStepPort',
  launching: 'devRunStepLaunching',
  ready: 'devRunStepReady',
};

export function DevelopRunSteps({ steps, fill, live }: { steps: DevelopRunView['steps']; fill: number; live: boolean }) {
  const t = useTranslations('cortexBuilder');
  if (!steps.length) return null;
  return (
    <>
    <ol className={styles.steps} aria-label={t('devRunLabel')}>
      {steps.map((step) => (
        <li key={step.id} className={styles.step} data-state={step.state}>
          {/* Keyed by state so each change replays its entrance motion. */}
          <span key={step.state} className={styles.dot} aria-hidden="true">
            {step.state === 'done' ? <Check size={7} strokeWidth={4} />
              : step.state === 'active' ? <Loader2 size={10} className={styles.spin} />
                : step.state === 'failed' ? <X size={7} strokeWidth={4} /> : null}
          </span>
          <span className={styles.label}>{t(DEVELOP_RUN_STEP_KEY[step.id])}</span>
        </li>
      ))}
    </ol>
    {/* The bar fills as the steps advance and shimmers while one works. */}
    <span className={styles.track} data-live={live || undefined} aria-hidden="true">
      <span className={styles.fill} style={{ width: `${Math.round(fill * 100)}%` }} />
    </span>
    </>
  );
}
