'use client';

import { useState, type FormEvent } from 'react';
import styles from './ads-settings.module.css';
import { type AdItem, type AdKind, isExplorerAd } from './types';

export function AdSettingsDialog({
  kind,
  initial,
  onCancel,
  onSave,
}: {
  kind: AdKind;
  initial: AdItem | null;
  onCancel: () => void;
  onSave: (ad: AdItem) => void;
}) {
  const [name, setName] = useState(initial && isExplorerAd(initial) ? initial.name : '');
  const [type, setType] = useState(initial && isExplorerAd(initial) ? initial.type : 'Community');
  const [description, setDescription] = useState(initial?.description || '');
  const [logoUri, setLogoUri] = useState(initial?.logoUri || '');
  const [redirectUrl, setRedirectUrl] = useState(initial?.redirectUrl || '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const common = {
      id: initial?.id || `draft-${crypto.randomUUID()}`,
      description: description.trim(),
      logoUri: logoUri.trim(),
      redirectUrl: redirectUrl.trim(),
    };
    onSave(kind === 'explorer' ? {
      ...common,
      name: name.trim(),
      type: type.trim(),
    } : common);
  };

  return (
    <div className={styles.dialogBackdrop} role="presentation">
      <form className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="ad-dialog-title" onSubmit={submit}>
        <div className={styles.dialogHead}>
          <div>
            <span>{kind === 'wallet' ? 'Wallet placement' : 'Explorer placement'}</span>
            <h3 id="ad-dialog-title">{initial ? 'Edit ad' : 'Add ad'}</h3>
          </div>
          <button type="button" aria-label="Close ad editor" onClick={onCancel}>×</button>
        </div>
        {kind === 'explorer' ? (
          <div className={styles.formRow}>
            <label><span>Name *</span><input autoFocus maxLength={120} required value={name} onChange={(event) => setName(event.target.value)} /></label>
            <label><span>Type *</span><input maxLength={64} required value={type} onChange={(event) => setType(event.target.value)} /></label>
          </div>
        ) : null}
        <label className={styles.fullField}>
          <span>Description *</span>
          <textarea autoFocus={kind === 'wallet'} rows={3} maxLength={500} required value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <label className={styles.fullField}>
          <span>Logo URL</span>
          <input type="url" inputMode="url" placeholder="https://…" value={logoUri} onChange={(event) => setLogoUri(event.target.value)} />
        </label>
        <label className={styles.fullField}>
          <span>Redirect URL</span>
          <input type="url" inputMode="url" placeholder="https://…" value={redirectUrl} onChange={(event) => setRedirectUrl(event.target.value)} />
        </label>
        <div className={styles.dialogActions}>
          <button type="button" className={styles.secondaryButton} onClick={onCancel}>Cancel</button>
          <button type="submit" className={styles.primaryButton}>Save ad</button>
        </div>
      </form>
    </div>
  );
}
