'use client';

// The "publish the next version" half of the release studio's last step: which
// version comes next, what it will build, and the two actions (safety check,
// then publish) as numbered steps. It sits above the last published release, so
// a finished release never reads as the end of the road.

import { Check, ChevronRight, CircleAlert, Loader2, Rocket, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './nextRelease.module.css';
import type { BuilderCandidate, BuilderPreflight } from './types';

interface Props {
  candidate: BuilderCandidate | null;
  /** The tag the last finished release published, if any. */
  publishedTag: string | null;
  preflight: BuilderPreflight | null;
  /** What the next build includes (from the set-up step). */
  options: string[];
  checking: boolean;
  publishing: boolean;
  disabled: boolean;
  /** Why publishing is locked (e.g. no Builder Pass); the check still runs. */
  publishLockedReason?: string;
  onRunCheck: () => void;
  onPublish: () => void;
  onChange: () => void;
}

export function NextReleasePanel({ candidate, publishedTag, preflight, options, checking, publishing, disabled, publishLockedReason, onRunCheck, onPublish, onChange }: Props) {
  const t = useTranslations('cortexBuilder');
  // The candidate lags one refresh behind a release that just finished.
  const stale = Boolean(candidate && publishedTag && candidate.tag === publishedTag);
  const ready = candidate && !stale ? candidate : null;
  // A check only counts for the version it was run for.
  const check = preflight && ready && preflight.candidate.tag === ready.tag ? preflight : null;
  const failures = check?.checks.filter((entry) => !entry.ok) || [];
  const advisories = check?.checks.filter((entry) => entry.ok && entry.advisory) || [];

  return (
    <section className={styles.panel} aria-label={t('nrAria')}>
      <header className={styles.head}>
        <div className={styles.headText}>
          <span className={styles.eyebrow}>{publishedTag || candidate?.latestTag ? t('nrNewVersion') : t('nrFirstReleaseTitle')}</span>
          {ready ? (
            <h3 className={styles.title}>
              {ready.tag}
              <span className={styles.kind}>{ready.kind}</span>
            </h3>
          ) : (
            <h3 className={`${styles.title} ${styles.titleMuted}`}>
              <Loader2 size={16} className={styles.spin} aria-hidden /> {t('nrWorking')}
            </h3>
          )}
          {ready ? (
            <p className={styles.sub}>
              {ready.latestTag ? t('nrAfter', { tag: ready.latestTag }) : t('nrFirstRelease')} · {t('nrFrom')} {ready.repo}@<code>{ready.commit.slice(0, 7)}</code>
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className={styles.change}
          onClick={onChange}
          disabled={disabled}
          aria-label={t('nrChangeAria')}
          title={t('nrChangeAria')}
        >
          <SlidersHorizontal size={13} aria-hidden />
        </button>
      </header>

      {options.length ? (
        <ul className={styles.options} aria-label={t('nrBuildsAria')}>
          {options.map((option) => <li key={option}>{option}</li>)}
        </ul>
      ) : null}

      <ol className={styles.steps}>
        <li className={styles.step} data-state={check ? (check.ok ? 'done' : 'failed') : 'current'}>
          <span className={styles.stepNumber}>{check?.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : '1'}</span>
          {/* The explanation is the title's tooltip; only a result earns a line. */}
          <div className={styles.stepBody} title={t('nrCheckTitle')}>
            <span className={styles.stepTitle}>{t('nrRunCheckTitle')}</span>
            {check ? (
              <span className={styles.stepHint}>
                {check.ok
                  ? `${t('nrAllPassed', { n: check.checks.length })}${advisories.length ? t('nrPassedNotes', { m: advisories.length }) : ''}.`
                  : t('nrProblems', { n: failures.length })}
              </span>
            ) : null}
          </div>
          <button type="button" className={styles.secondary} disabled={disabled || !ready} onClick={onRunCheck}>
            {checking ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <ShieldCheck size={14} aria-hidden />}
            {check ? t('nrCheckAgain') : t('nrRunCheckBtn')}
          </button>
        </li>
        <li className={styles.step} data-state={check?.ok ? 'current' : 'todo'}>
          <span className={styles.stepNumber}>2</span>
          <div className={styles.stepBody} title={t('nrPublishTitle')}>
            <span className={styles.stepTitle}>{ready?.tag ? t('nrPublishTag', { tag: ready.tag }) : t('nrPublishRelease')}</span>
          </div>
          <button
            type="button" data-user-only
            className={styles.primary}
            disabled={disabled || !check?.ok || Boolean(publishLockedReason)}
            title={publishLockedReason || (check?.ok ? undefined : t('nrRunFirst'))}
            onClick={onPublish}
          >
            {publishing ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <Rocket size={14} aria-hidden />}
            {ready?.tag ? t('nrPublishTag', { tag: ready.tag }) : t('nrPublishBtn')}
          </button>
        </li>
      </ol>

      {check && (failures.length || advisories.length) ? (
        <div className={styles.checks}>
          {[...failures, ...advisories].map((entry) => (
            <div key={entry.name} className={styles.check} data-ok={entry.ok}>
              {entry.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
              <span className={styles.checkName}>{entry.name}</span>
              <span className={styles.checkDetail}>{entry.detail}</span>
            </div>
          ))}
        </div>
      ) : null}
      {check?.ok ? (
        <details className={styles.all}>
          <summary><ChevronRight size={13} aria-hidden /> {t('nrShowAll', { n: check.checks.length })}</summary>
          <div className={styles.checks}>
            {check.checks.map((entry) => (
              <div key={entry.name} className={styles.check} data-ok={entry.ok}>
                {entry.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
                <span className={styles.checkName}>{entry.name}</span>
                <span className={styles.checkDetail}>{entry.detail}</span>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
