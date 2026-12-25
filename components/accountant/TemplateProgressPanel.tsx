'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { TemplateProgress } from '@/lib/accountant-template/progress';
import WhatsAppProgressBar from '../messengers/WhatsAppProgressBar';
import styles from './template-progress.module.css';

export default function TemplateProgressPanel({ progress }: { progress: TemplateProgress }) {
  const t = useTranslations('interfaceLabels.templateProgress');
  const panel = useRef<HTMLDivElement>(null);
  const locale = useLocale();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    const frame = requestAnimationFrame(() =>
      panel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }),
    );
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, []);
  const { stage, attempt, rows, columns, country, total, completed } = progress;
  const region =
    country && /^[a-z]{2}$/i.test(country)
      ? new Intl.DisplayNames(locale, { type: 'region' }).of(country.toUpperCase())
      : undefined;
  const label = t(stage, { country: region || country || '', attempt: attempt || 1 });
  const percent = total && completed != null ? (completed * 100) / total : null;
  const detail = total
    ? t('documents', { completed: completed || 0, total })
    : rows != null && columns != null
      ? t('dimensions', { rows, columns })
      : stage === 'researching'
        ? t('sources')
        : null;
  return (
    <div ref={panel} className={styles.panel}>
      <div className={styles.line}>
        <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" />
        <strong role="status" aria-live="polite">
          {label}
        </strong>
        <time aria-hidden="true">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </time>
      </div>
      {detail && <div className={styles.detail}>{detail}</div>}
      <WhatsAppProgressBar label={label} progress={percent} />
    </div>
  );
}
