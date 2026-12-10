'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { displayTag } from '@/lib/version-tag';
import type { ReleaseNote } from '@/lib/release-notes';
import { writeClipboard } from '@/lib/clipboard';
import { AppOverlay } from '../NativeViewOcclusion';
import { useUpdatePopupPlacement } from '../updater/AutoUpdater';
import { KIND_ORDER, pickLocalized as pick, releaseNotesToText } from './releaseNotesText';
import { useWhatsNew } from './useWhatsNew';
import styles from './whats-new.module.css';

function ReleaseBlock({ release, locale, showTag }: { release: ReleaseNote; locale: string; showTag: boolean }) {
  const t = useTranslations('whatsNew');
  return (
    <section className={styles.release}>
      {(showTag || release.title) && (
        <h3 className={styles.releaseHead}>
          {showTag ? displayTag(release.tag) : ''}{release.title ? ` ${pick(release.title, locale)}` : ''}
        </h3>
      )}
      {KIND_ORDER.map((kind) => {
        const items = release.items.filter((item) => item.kind === kind);
        if (!items.length) return null;
        return (
          <div key={kind} className={styles.group}>
            <h4 className={styles.groupTitle}>{t(`kind.${kind}`)}</h4>
            <ul className={styles.items}>
              {items.map((item, index) => <li key={`${release.tag}-${kind}-${index}`}>{pick(item.text, locale)}</li>)}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function ReleaseNotesDialog({ releases, tag, locale, onClose }: { releases: ReleaseNote[]; tag: string; locale: string; onClose: () => void }) {
  const t = useTranslations('whatsNew');
  const titleId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  const onCopy = useCallback(async () => {
    const text = releaseNotesToText({
      releases, locale, heading: t('title', { version: displayTag(tag) }), versionLabel: displayTag,
      kindLabels: { new: t('kind.new'), improved: t('kind.improved'), fixed: t('kind.fixed') },
    });
    try { await writeClipboard(text); setCopy('copied'); } catch { setCopy('failed'); }
  }, [releases, locale, tag, t]);

  useEffect(() => {
    if (copy === 'idle') return undefined;
    const timer = setTimeout(() => setCopy('idle'), 2000);
    return () => clearTimeout(timer);
  }, [copy]);

  useEffect(() => {
    buttonRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <AppOverlay className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.header}>
          <h2 id={titleId}>{t('title', { version: displayTag(tag) })}</h2>
        </header>
        <div className={styles.body}>
          {releases.map((release) => (
            <ReleaseBlock key={release.tag} release={release} locale={locale} showTag={releases.length > 1} />
          ))}
        </div>
        <footer className={styles.footer}>
          <button type="button" className={styles.secondary} onClick={onCopy} aria-live="polite">
            {t(copy === 'copied' ? 'copied' : copy === 'failed' ? 'copyFailed' : 'copy')}
          </button>
          <button ref={buttonRef} type="button" className={styles.primary} onClick={onClose}>{t('gotIt')}</button>
        </footer>
      </div>
    </AppOverlay>
  );
}

/**
 * After an update that has release notes: a small corner notice with one link. Only that link opens
 * the full notes. Closing either one records the version, so neither shows again. Mount once.
 */
export default function WhatsNewPopup() {
  const t = useTranslations('whatsNew');
  const locale = useLocale();
  const { releases, tag, dismiss } = useWhatsNew();
  const [expanded, setExpanded] = useState(false);
  const open = releases.length > 0;
  const placement = useUpdatePopupPlacement(open && !expanded);

  if (!open) return null;
  if (expanded) {
    return <ReleaseNotesDialog releases={releases} tag={tag} locale={locale} onClose={() => { setExpanded(false); dismiss(); }} />;
  }
  return (
    <AppOverlay className="update-popup" role="status" aria-label={t('toastTitle', { version: displayTag(tag) })} style={placement} occludesNativeView={false}>
      <div className="update-popup-title">{t('toastTitle', { version: displayTag(tag) })}</div>
      <div className={styles.toastRow}>
        <button type="button" className={styles.link} onClick={() => setExpanded(true)}>{t('seeWhatsNew')}</button>
        <button type="button" className={styles.dismiss} onClick={dismiss}>{t('dismiss')}</button>
      </div>
    </AppOverlay>
  );
}
