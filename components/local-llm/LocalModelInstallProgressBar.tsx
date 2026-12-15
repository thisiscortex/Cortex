'use client';

import { useTranslations } from 'next-intl';
import type { LocalModelInstallProgress } from './types';
import { localModelInstallProgressLabel } from './helpers';

export default function LocalModelInstallProgressBar({ progress }: { progress: LocalModelInstallProgress }) {
  const t = useTranslations('localLlm');
  const pct = Math.round(Math.max(0, Math.min(100, progress.percent || 0)));
  const label = localModelInstallProgressLabel(progress, t);
  return (
    <div className={`local-llm-install-progress model ${progress.phase}`} aria-live="polite">
      <div className="local-llm-install-progress-head">
        <span>{label}</span>
        <span className="local-llm-install-progress-pct">{pct}%</span>
      </div>
      <div
        className="local-llm-install-progress-track"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="local-llm-install-progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
