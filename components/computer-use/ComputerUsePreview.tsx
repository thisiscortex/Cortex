'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ChatMessage } from '@/lib/types';
import { selectComputerUsePresentation } from '@/lib/computer-use-presentation';
import FeatureErrorBlock from '../error-recovery/FeatureErrorBlock';
import styles from './computer-use-preview.module.css';

type StatusKey =
  | 'capturing'
  | 'clicking'
  | 'typing'
  | 'keying'
  | 'scrolling'
  | 'dragging'
  | 'verifying'
  | 'captured'
  | 'verified'
  | 'needsReview'
  | 'working'
  | 'completed'
  | 'failed'
  | 'captureUnavailable'
  | 'expired';

function runningStatus(action: string, verificationCapture: boolean): StatusKey {
  if (action === 'capture') return verificationCapture ? 'verifying' : 'capturing';
  if (action === 'click') return 'clicking';
  if (action === 'type') return 'typing';
  if (action === 'key') return 'keying';
  if (action === 'scroll') return 'scrolling';
  if (action === 'drag') return 'dragging';
  return 'working';
}

export function ComputerUsePreview({ messages }: { messages: readonly ChatMessage[] }) {
  const t = useTranslations('computerUsePreview');
  const selection = useMemo(() => selectComputerUsePresentation(messages), [messages]);
  const preview = selection?.preview;
  const [loadFailed, setLoadFailed] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
    if (!preview) {
      setExpired(false);
      return undefined;
    }
    const remaining = preview.expiresAt - Date.now();
    if (remaining <= 0) {
      setExpired(true);
      return undefined;
    }
    setExpired(false);
    const timer = window.setTimeout(() => setExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [preview?.id, preview?.expiresAt]);

  if (!selection) return null;

  const { current, verificationCapture } = selection;
  const imageUnavailable = !!preview && (expired || loadFailed);
  const status: StatusKey = current.phase === 'running'
    ? runningStatus(current.action, verificationCapture)
    : imageUnavailable
      ? expired ? 'expired' : 'captureUnavailable'
      : current.phase === 'failed'
        ? current.action === 'capture' ? 'captureUnavailable' : 'failed'
        : current.verdict === 'verify_fresh_state' || current.verdict === 'escalate'
          ? 'needsReview'
          : current.action === 'capture'
            ? current.mode !== 'ax' && !current.preview
              ? 'captureUnavailable'
              : verificationCapture ? 'verified' : 'captured'
            : 'completed';
  const showImage = !!preview && !imageUnavailable;
  const mode = showImage ? selection.previewMode : current.mode;
  const diagnostic = current.diagnostic ?? selection.previewDiagnostic;
  const showDiagnostic = !!diagnostic && !expired && (
    loadFailed
    || current.action === 'capture' && current.phase !== 'running' && current.mode !== 'ax' && !current.preview
  );
  const diagnosticTarget = diagnostic
    ? { feature: 'computer-use-preview' as const, operationId: diagnostic.operationId }
    : null;

  return (
    <section className={styles.root} aria-label={t('label')}>
      {showImage ? (
        <div className={styles.frame}>
          <img
            className={styles.image}
            src={`/api/computer-use/preview/${encodeURIComponent(preview.id)}`}
            alt={t('frameAlt')}
            draggable={false}
            onError={() => setLoadFailed(true)}
          />
          {mode ? <span className={styles.mode}>{mode === 'som' ? 'SOM' : mode === 'ax' ? 'AX' : 'Vision'}</span> : null}
          <span className={styles.badge} role="status">{t(status)}</span>
        </div>
      ) : (
        <div className={styles.statusOnly} role="status">
          <span className={styles.dot} aria-hidden="true" />
          <span>{t(status)}</span>
          {mode ? <span className={styles.inlineMode}>{mode === 'som' ? 'SOM' : mode === 'ax' ? 'AX' : 'Vision'}</span> : null}
        </div>
      )}
      {showDiagnostic && diagnosticTarget ? (
        <div className={styles.diagnostic}>
          <FeatureErrorBlock
            message={t('diagnosticMessage')}
            target={diagnosticTarget}
            operation="Computer Use live preview"
            reference={{ incidentId: diagnostic.incidentId, target: diagnosticTarget }}
            compact
          />
        </div>
      ) : null}
    </section>
  );
}

export default ComputerUsePreview;
