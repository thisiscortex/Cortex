'use client';

import { useState } from 'react';
import styles from './ads-settings.module.css';
import { AdSettingsDialog } from './AdSettingsDialog';
import { type AdItem, type AdKind, isExplorerAd } from './types';

type Editor = { index: number; ad: AdItem | null } | null;

export function AdsSettingsCollection({
  kind,
  title,
  description,
  ads,
  dirty,
  busy,
  onChange,
  onSave,
}: {
  kind: AdKind;
  title: string;
  description: string;
  ads: AdItem[];
  dirty: boolean;
  busy: boolean;
  onChange: (ads: AdItem[]) => void;
  onSave: () => void;
}) {
  const [editor, setEditor] = useState<Editor>(null);

  const move = (index: number, delta: number) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= ads.length) return;
    const next = [...ads];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    onChange(next);
  };

  const acceptEdit = (ad: AdItem) => {
    if (!editor) return;
    if (editor.ad) {
      const next = [...ads];
      next[editor.index] = ad;
      onChange(next);
    } else {
      onChange([...ads, ad]);
    }
    setEditor(null);
  };

  return (
    <section className={styles.collection} aria-labelledby={`ads-${kind}-title`}>
      <header>
        <div><h3 id={`ads-${kind}-title`}>{title}</h3><p>{description}</p></div>
        <button type="button" className={styles.addButton} disabled={busy || ads.length >= 50} onClick={() => setEditor({ index: ads.length, ad: null })}>+ Add ad</button>
      </header>
      {ads.length ? (
        <div className={styles.adList}>
          {ads.map((ad, index) => (
            <article className={styles.adCard} key={ad.id}>
              <div className={styles.logo} aria-hidden="true">
                {ad.logoUri ? <img src={ad.logoUri} alt="" /> : <span>AD</span>}
              </div>
              <div className={styles.adCopy}>
                {isExplorerAd(ad) ? <small>{ad.name} · {ad.type}</small> : <small>Wallet ad {index + 1}</small>}
                <strong>{ad.description}</strong>
                <span>{ad.redirectUrl || 'No redirect URL'}</span>
              </div>
              <div className={styles.adActions}>
                <button type="button" aria-label={`Move ${title} ad up`} disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</button>
                <button type="button" aria-label={`Move ${title} ad down`} disabled={busy || index === ads.length - 1} onClick={() => move(index, 1)}>↓</button>
                <button type="button" disabled={busy} onClick={() => setEditor({ index, ad })}>Edit</button>
                <button type="button" className={styles.deleteButton} disabled={busy} onClick={() => onChange(ads.filter((_, itemIndex) => itemIndex !== index))}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      ) : <div className={styles.empty}>No {title.toLowerCase()} configured for this app.</div>}
      <footer>
        <span>{dirty ? 'Unsaved changes' : `${ads.length} configured`}</span>
        <button type="button" className={styles.primaryButton} disabled={busy || !dirty} onClick={onSave}>{busy ? 'Saving…' : `Save ${title}`}</button>
      </footer>
      {editor ? <AdSettingsDialog kind={kind} initial={editor.ad} onCancel={() => setEditor(null)} onSave={acceptEdit} /> : null}
    </section>
  );
}
