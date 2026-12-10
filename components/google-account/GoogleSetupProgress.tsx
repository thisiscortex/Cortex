'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './google-account.module.css';

const STEPS = ['stepSignIn', 'stepProject', 'stepApis', 'stepClient'] as const;

/**
 * Which setup step is running, from the native wizard's coarse progress
 * (electron/google-account-setup.js `progressFor`): up to 8 is finding or
 * creating the project, up to 56 is enabling APIs, then the sign-in client.
 */
function activeStep(progress: number, signingIn: boolean) {
  if (signingIn) return 0;
  if (progress <= 8) return 1;
  if (progress < 68) return 2;
  return progress >= 100 ? STEPS.length : 3;
}

export default function GoogleSetupProgress({ progress, signingIn = false }: { progress: number; signingIn?: boolean }) {
  const t = useTranslations('googleAccount');
  const current = activeStep(progress, signingIn);
  const percent = Math.max(4, Math.min(100, Math.round(progress)));
  return (
    <div className={styles.setup}>
      <ol className={styles.steps} aria-label={t('preparing')}>
        {STEPS.map((key, index) => {
          const state = index < current ? 'done' : index === current ? 'active' : 'todo';
          return (
            <li key={key} className={styles.step} data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
              <span className={styles.stepDot} aria-hidden="true">
                {state === 'done' ? <Check size={12} strokeWidth={3} /> : index + 1}
              </span>
              <span className={styles.stepLabel}>{t(key)}</span>
            </li>
          );
        })}
      </ol>
      <div className={styles.meter} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t('preparing')}>
        <span className={styles.meterFill} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
