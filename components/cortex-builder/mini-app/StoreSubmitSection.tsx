'use client';

// "Submit to the Cortex App Store" under a mini app's published release: the
// Store preflight of that release first, then the listing form. The team pins
// the verified version, so every new release is checked and submitted again.

import { useState } from 'react';
import { Check, CircleAlert, Loader2, RefreshCw, Send, ShieldCheck, Store, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import panel from '../submitToStore.module.css';
import { MiniAppAskFix } from './MiniAppAskFix';
import { StoreListingForm } from './StoreListingForm';
import styles from './storeSubmit.module.css';
import { useMiniAppStore } from './useMiniAppStore';

interface StoreSubmitSectionProps {
  sourceKey: string;
  /** Tag of a release that just finished, so the state is read again. */
  releaseTag: string | null;
  disabled: boolean;
  /** Back to the release options, where the store package is turned on. */
  onOpenOptions: () => void;
  onAskFix: (problem: string) => void;
}

export function StoreSubmitSection({ sourceKey, releaseTag, disabled, onOpenOptions, onAskFix }: StoreSubmitSectionProps) {
  const t = useTranslations('cortexBuilderMiniApp.store');
  const store = useMiniAppStore(sourceKey, releaseTag);
  const [editing, setEditing] = useState(false);
  const { state, busy } = store;
  if (!state?.published) return store.error ? <p className={panel.error} role="alert">{store.error}</p> : null;

  const { published, preflight, submission } = state;
  const failed = preflight?.checks.filter((check) => !check.ok && !check.advisory) ?? [];
  const locked = disabled || busy !== null;

  return (
    <section className={panel.panel} aria-label={t('title')}>
      <header className={panel.head}>
        <span className={panel.mark}><Store size={18} aria-hidden /></span>
        <div className={panel.headText}>
          <span className={panel.eyebrow}>{t('title')}</span>
          <h3 className={panel.title}>{t('heading', { tag: published.tag })}</h3>
          <p className={panel.sub}>{t('sub')}</p>
        </div>
        <button type="button" className={preflight?.ok ? panel.secondary : panel.primary} disabled={locked} onClick={() => { void store.preflight(); }}>
          {busy === 'preflight' ? <Loader2 size={14} className={panel.spin} aria-hidden /> : <ShieldCheck size={14} aria-hidden />}
          {busy === 'preflight' ? t('checking') : preflight ? t('checkAgain') : t('runCheck')}
        </button>
      </header>

      {store.error ? <p className={panel.error} role="alert"><TriangleAlert size={14} aria-hidden /> {store.error}</p> : null}

      {preflight ? (
        <ul className={styles.checks}>
          {preflight.checks.map((check) => (
            <li key={check.name} className={styles.check} data-state={check.ok ? 'ok' : check.advisory ? 'note' : 'failed'}>
              {check.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
              <span className={styles.name}>{check.name}</span>
              <span className={styles.detail}>{check.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {failed.some((check) => check.fix === 'options') ? (
        <button type="button" className={`${panel.secondary} ${styles.start}`} disabled={locked} onClick={onOpenOptions}>{t('openOptions')}</button>
      ) : null}
      {failed.some((check) => check.fix === 'code') ? (
        <MiniAppAskFix onAsk={() => onAskFix(failed.map((check) => `${check.name}: ${check.detail}`).join('\n'))} />
      ) : null}

      {submission ? (
        <div className={panel.status} data-tone={submission.status === 'rejected' ? 'error' : submission.status === 'canceled' ? 'muted' : submission.status === 'pending' ? 'pending' : 'ok'}>
          <div className={panel.statusText}>
            <strong>{submission.appName}</strong> · {submission.tag}
            <span className={panel.statusBadge}>{t(`status.${submission.status}`)}</span>
            {submission.reviewNotes ? <span className={panel.notes}>{submission.reviewNotes}</span> : null}
            <span className={panel.statusMeta}>
              {t('sent', { date: new Date(submission.submittedAt).toLocaleString(), email: submission.contactEmail })}
              {submission.tag === published.tag ? '' : ` ${t('outdated', { tag: published.tag })}`}
            </span>
          </div>
          <button type="button" className={panel.recheck} disabled={busy !== null} onClick={() => { void store.checkStatus(); }}>
            <RefreshCw size={13} className={busy === 'status' ? panel.spin : undefined} aria-hidden /> {t('checkStatus')}
          </button>
        </div>
      ) : null}

      {preflight?.ok && !editing ? (
        <button type="button" className={`${panel.primary} ${styles.start}`} disabled={locked} onClick={() => setEditing(true)}>
          <Send size={14} aria-hidden /> {submission ? t('resubmit') : t('submit')}
        </button>
      ) : null}

      {preflight?.ok && editing ? (
        <StoreListingForm
          previous={submission}
          sending={busy === 'submit'}
          disabled={locked}
          onCancel={() => setEditing(false)}
          onSubmit={(listing) => { void store.submit(listing).then((sent) => { if (sent) setEditing(false); }); }}
        />
      ) : null}
    </section>
  );
}
