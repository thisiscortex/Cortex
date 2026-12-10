'use client';

import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { LocalRuntimeSourceInspection } from '@/lib/installed-apps/local-runtime/types';
import styles from './install-as-app-dialog.module.css';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const shortHash = (hash: string | null | undefined) => hash ? `${hash.slice(0, 12)}…` : '—';


/** One summary line for the native source check; the full evidence stays one click away. */
export default function NativeSourcePreflight({ source }: { source: LocalRuntimeSourceInspection }) {
  const t = useTranslations('installApp');
  const failed = source.checks.filter((check) => check.state === 'fail').length;
  const warnings = source.checks.filter((check) => check.state === 'warning').length;
  const passed = source.checks.length - failed - warnings;
  const tone = failed ? 'fail' : warnings ? 'warning' : 'pass';
  const summary = failed
    ? t('preflight.blocked', { count: failed, total: source.checks.length })
    : warnings ? t('preflight.review', { count: warnings, total: source.checks.length }) : t('preflight.passed', { count: passed });
  return <details className={styles.preflight} data-tone={tone} open={tone !== 'pass'}>
    <summary>
      <span className={styles.statusDot} data-tone={tone} aria-hidden="true" />
      <span className={styles.preflightTitle}>{t('preflight.title')}</span>
      <span className={styles.preflightSummary}>{summary}</span>
      <ChevronRight className={styles.chevron} size={14} aria-hidden="true" />
    </summary>
    <ul className={styles.checkList}>
      {source.checks.map((check) => <li key={check.id} data-state={check.state}>
        <span className={styles.statusDot} data-tone={check.state} aria-hidden="true" />
        <div><strong>{check.label}<span className={styles.srOnly}> · {t(`preflight.state.${check.state}`)}</span></strong><span>{check.detail}</span></div>
      </li>)}
    </ul>
    <dl className={styles.facts}>
      <dt>{t('preflight.source')}</dt><dd>{source.fileCount} files · {formatBytes(source.totalBytes)}{source.excludedCount ? ` · ${t('preflight.skipped', { count: source.excludedCount })}` : ''}</dd>
      <dt>Hash</dt><dd className={styles.mono}>{shortHash(source.sourceHash)}</dd>
      <dt>Adapter</dt><dd className={styles.mono}>{source.adapterId}@{source.adapterVersion}</dd>
      <dt>{t('preflight.packageManager')}</dt><dd>{source.packageManager || t('preflight.invalid')}</dd>
      <dt>{t('preflight.commands')}</dt><dd className={styles.mono}>{source.commands.build}; {source.commands.run}</dd>
      {source.runtime === 'tauri' ? <><dt>{t('preflight.locks')}</dt><dd>{source.lockfiles.join(', ') || t('preflight.missing')}</dd></> : <><dt>{t('preflight.scripts')}</dt><dd>{source.scripts.length ? source.scripts.join(', ') : t('preflight.none')}</dd></>}
      <dt>{t(source.runtime === 'tauri' ? 'preflight.plugins' : 'preflight.nativeDeps')}</dt><dd>{source.nativeDependencies.length ? source.nativeDependencies.join(', ') : t('preflight.noneDetected')}</dd>
    </dl>
  </details>;
}
