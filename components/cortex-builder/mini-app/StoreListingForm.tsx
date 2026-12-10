'use client';

// The listing a mini app's builder writes for the Cortex App Store. Name, version
// and download links come from the verified release, so they are not asked for.

import { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { STORE_LIMITS, STORE_MIN_DESCRIPTION } from '@/lib/builder/miniapps/store/limits';
import panel from '../submitToStore.module.css';
import type { BuilderAppSubmission } from '../types';
import type { StoreListingInput } from './useMiniAppStore';

interface StoreListingFormProps {
  /** The last submission, to prefill a resubmit. */
  previous: BuilderAppSubmission | null;
  sending: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (listing: StoreListingInput) => void;
}

const TEXT_FIELDS = ['tagline', 'shortDescription', 'category'] as const;

export function StoreListingForm({ previous, sending, disabled, onCancel, onSubmit }: StoreListingFormProps) {
  const t = useTranslations('cortexBuilderMiniApp.store');
  const [form, setForm] = useState(() => ({
    tagline: previous?.store?.tagline ?? '',
    shortDescription: previous?.store?.shortDescription ?? '',
    category: previous?.store?.category ?? '',
    description: previous?.description ?? '',
    free: !previous || previous.priceUsd === null,
    priceUsd: previous?.priceUsd ? String(previous.priceUsd) : '',
    contactEmail: previous?.contactEmail ?? '',
  }));
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form className={panel.form} onSubmit={(event) => { event.preventDefault(); onSubmit({ ...form, priceUsd: form.free ? null : form.priceUsd }); }}>
      {TEXT_FIELDS.map((field) => (
        <label key={field} className={panel.field}>
          <span className={panel.label}>{t(`field.${field}`)}</span>
          <input value={form[field]} maxLength={STORE_LIMITS[field]} required onChange={(event) => set(field, event.target.value)} />
          <span className={panel.hint}>{t(`fieldHint.${field}`)}</span>
        </label>
      ))}

      <label className={panel.field}>
        <span className={panel.label}>{t('field.description')}</span>
        <textarea value={form.description} rows={4} minLength={STORE_MIN_DESCRIPTION} maxLength={STORE_LIMITS.description} required onChange={(event) => set('description', event.target.value)} />
        <span className={panel.counter}>{form.description.trim().length} / {STORE_LIMITS.description}</span>
      </label>

      <fieldset className={panel.field}>
        <legend className={panel.label}>{t('field.price')}</legend>
        <div className={panel.priceRow}>
          <div className={panel.segment} role="radiogroup" aria-label={t('field.price')}>
            <button type="button" role="radio" aria-checked={form.free} data-on={form.free} onClick={() => set('free', true)}>{t('free')}</button>
            <button type="button" role="radio" aria-checked={!form.free} data-on={!form.free} onClick={() => set('free', false)}>{t('paid')}</button>
          </div>
          {form.free ? null : (
            <label className={panel.amount}>
              <span aria-hidden>$</span>
              <input type="number" inputMode="decimal" min={0.99} max={999} step={0.01} required aria-label={t('field.price')} value={form.priceUsd} onChange={(event) => set('priceUsd', event.target.value)} />
              <span className={panel.unit}>USD</span>
            </label>
          )}
        </div>
      </fieldset>

      <label className={panel.field}>
        <span className={panel.label}>{t('field.contactEmail')}</span>
        <input type="email" value={form.contactEmail} maxLength={254} required onChange={(event) => set('contactEmail', event.target.value)} />
        <span className={panel.hint}>{t('fieldHint.contactEmail')}</span>
      </label>

      <div className={panel.actions}>
        <button type="button" className={panel.ghost} disabled={sending} onClick={onCancel}>{t('cancel')}</button>
        <button type="submit" className={panel.primary} disabled={sending || disabled}>
          {sending ? <Loader2 size={14} className={panel.spin} aria-hidden /> : <CheckCircle2 size={14} aria-hidden />}
          {t('send')}
        </button>
      </div>
    </form>
  );
}
