'use client';

import { useId, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { ActivatedPass } from './passActivated';
import { PassLicenseError, redeemPassLicense, type PassLicenseTarget } from './redeemPassLicense';
import { useProductT } from './useProductT';
import styles from './license-key-form.module.css';

/**
 * One box for any pass license key: the server decides whether it is a Cortex
 * Pass or a Builder Pass, so the user never has to pick the right field.
 */
export default function LicenseKeyForm({
  target = 'any',
  compact = false,
  autoFocus = false,
  showHint = true,
  onActivated,
}: {
  target?: PassLicenseTarget;
  compact?: boolean;
  autoFocus?: boolean;
  showHint?: boolean;
  onActivated?: (pass: ActivatedPass) => void;
}) {
  const t = useProductT();
  const id = useId();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ActivatedPass | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const pass = await redeemPassLicense(key, target);
      setKey('');
      setDone(pass);
      onActivated?.(pass);
    } catch (err) {
      const reason = err instanceof PassLicenseError ? err.reason : 'invalid';
      setError(t(`licenseEntry_${reason}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={`${styles.form}${compact ? ` ${styles.compact}` : ''}`} onSubmit={submit}>
      <div className={styles.row}>
        <input
          id={id}
          className={styles.input}
          value={key}
          onChange={(event) => { setKey(event.target.value); setError(null); setDone(null); }}
          placeholder={t('licenseEntryPlaceholder')}
          aria-label={t('licenseEntryPlaceholder')}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-msg` : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={busy}
        />
        <button type="submit" className={styles.submit} disabled={busy || !key.trim()}>
          {busy ? <Loader2 size={14} className="spin" aria-label={t('licenseEntryChecking')} /> : t('licenseEntrySubmit')}
        </button>
      </div>
      {error && <p id={`${id}-msg`} className={`${styles.message} ${styles.error}`} role="alert">{error}</p>}
      {done && <p className={`${styles.message} ${styles.ok}`} role="status">{t(`licenseEntry_done_${done}`)}</p>}
      {showHint && !error && !done && <p className={styles.hint}>{t('licenseEntryHint')}</p>}
    </form>
  );
}
