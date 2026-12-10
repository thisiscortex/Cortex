'use client';

import { useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { LucideIcon } from 'lucide-react';
import { productPreviews, type StoreProduct } from '@/lib/appstore';
import AppStoreGallery from './AppStoreGallery';
import AppStoreProductIcon from './AppStoreProductIcon';
import { productShortDescription, type PrimaryAction } from './appStoreView';
import styles from './appstore.module.css';

/**
 * The details popup: icon, screenshot, long description, highlights, notes,
 * metadata, the product's management controls and its primary action. It is a
 * native modal <dialog>, so focus is trapped and Escape closes only this popup
 * (the store drawer behind it stays open).
 */
export default function AppStoreDetailDialog({
  product,
  tone,
  logo,
  Glyph,
  primary,
  status,
  version,
  controls,
  onClose,
}: {
  product: StoreProduct;
  tone: string;
  logo: string | undefined;
  Glyph: LucideIcon;
  primary: PrimaryAction;
  status: string;
  version: string | null;
  controls: ReactNode;
  onClose: () => void;
}) {
  const t = useTranslations('appstore.store');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const closeOnBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) onClose();
  };

  const details = product.details;
  const about = details?.about ?? product.description;
  const highlights = details?.highlights ?? [];
  const notes = details?.notes ?? [];

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      style={{ '--tone': tone } as CSSProperties}
      aria-labelledby="appstore-detail-title"
      onClose={onClose}
      onClick={closeOnBackdrop}
      onKeyDown={(event) => {
        // The drawer listens for Escape on window; this popup handles it first.
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <div className={styles.modalTop}>
        <AppStoreProductIcon name={t('iconLabel', { name: product.name })} logo={logo} Glyph={Glyph} />
        <div className={styles.modalHeading}>
          <h2 id="appstore-detail-title">{product.name}</h2>
          <p>{productShortDescription(product)}</p>
        </div>
        <button type="button" className={styles.modalClose} onClick={onClose} aria-label={t('closeDetails')}>×</button>
      </div>
      <div className={styles.modalPreview}>
        <AppStoreGallery name={product.name} previews={productPreviews(product)} logo={logo} Glyph={Glyph} />
      </div>
      <p className={styles.modalDesc}>{about}</p>
      {highlights.length > 0 && (
        <>
          <h3 className={styles.sectionLabel}>{t('highlights')}</h3>
          <ul className={styles.highlights}>{highlights.map((item) => <li key={item}>{item}</li>)}</ul>
        </>
      )}
      {notes.length > 0 && (
        <>
          <h3 className={styles.sectionLabel}>{t('goodToKnow')}</h3>
          <ul className={styles.notes}>{notes.map((item) => <li key={item}>{item}</li>)}</ul>
        </>
      )}
      <div className={styles.modalMeta}>
        {product.category && <div>{t('metaCategory')}<b>{product.category}</b></div>}
        <div>{t('metaType')}<b>{product.kind === 'addon' ? t('typeAddon') : t('typeApp')}</b></div>
        <div>{t('metaStatus')}<b>{status}</b></div>
        {version && <div>{t('metaVersion')}<b>{version}</b></div>}
      </div>
      <div className={styles.controls}>{controls}</div>
      <div className={styles.modalActions}>
        <button
          type="button"
          className={`${styles.action}${primary.tone === 'quiet' || primary.tone === 'manage' ? ` ${styles.actionQuiet}` : ''}`}
          disabled={primary.disabled}
          title={primary.title}
          onClick={primary.onClick}
        >
          {primary.label}
        </button>
      </div>
    </dialog>
  );
}
