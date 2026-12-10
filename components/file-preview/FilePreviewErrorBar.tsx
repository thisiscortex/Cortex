'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '@/lib/stores/app-store';
import styles from './file-preview.module.css';

/**
 * Show why an Open preview click did nothing.
 *
 * Without this the failure is invisible: the click resolves to a rejected IPC
 * promise, `lib/file-preview/client.ts` records it, and nothing renders it — so
 * a stale path (the file moved or was deleted since the turn that mentioned it)
 * looks exactly like a dead button.
 *
 * Mounted once by the coordinator. It renders nothing until something fails.
 */
export function FilePreviewErrorBar(): React.ReactElement | null {
  const t = useTranslations('filePreview');
  const error = useAppStore((state) => state.filePreviewError);
  const setError = useAppStore((state) => state.setFilePreviewError);

  useEffect(() => {
    if (!error) return undefined;
    // Long enough to read a filename plus a reason, short enough not to become
    // furniture. Dismissable either way.
    const timer = setTimeout(() => setError(null), 8_000);
    return () => clearTimeout(timer);
  }, [error, setError]);

  if (!error) return null;

  // `client.ts` formats this as `<filename> — <reason>`; split so the filename
  // can carry the weight and the reason sits under it.
  const separator = error.indexOf(' — ');
  const title = separator === -1 ? 'Preview unavailable' : error.slice(0, separator);
  const detail = separator === -1 ? error : error.slice(separator + 3);

  return (
    <div className={styles.bar} role="status" aria-live="polite">
      <AlertTriangle size={15} strokeWidth={2.2} className={styles.icon} aria-hidden="true" />
      <span className={styles.text}>
        <strong className={styles.title}>{title}</strong>
        <span className={styles.detail}>{detail}</span>
      </span>
      <button type="button" className={styles.dismiss} onClick={() => setError(null)} aria-label={t("dismiss")}>
        <X size={14} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}
