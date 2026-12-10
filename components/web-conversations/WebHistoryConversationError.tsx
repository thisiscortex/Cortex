'use client';

import { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';

export default function WebHistoryConversationError({
  message,
  productName,
  actionUrl,
  onOpenLogin,
  onRetry,
  retryLabel = 'Retry',
  retrying = false,
  onUseDraft,
  onMarkAccepted,
}: {
  message: string;
  productName: string;
  actionUrl?: string;
  onOpenLogin: (url: string) => Promise<void>;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  onUseDraft?: () => void;
  onMarkAccepted?: () => void;
}) {
  const t = useTranslations('webConversations');
  const [actionError, setActionError] = useState<string | null>(null);
  return (
    <div className="web-history-chat-error" role="alert">
      <strong>{t('productRequestFailed', { productName })}</strong>
      <span>{message}</span>
      {actionError && <span>{actionError}</span>}
      <div>
        {actionUrl && (
          <button type="button" onClick={() => void onOpenLogin(actionUrl).catch((value) => {
  const t = useTranslations('webConversations');
            setActionError(value instanceof Error ? value.message : t('couldNotOpenProduct', { productName }));
          })}>
            <ExternalLink size={13} strokeWidth={2.3} aria-hidden="true" />
            {t('openProduct', { productName })}
          </button>
        )}
        {onRetry && (
          <button type="button" onClick={onRetry} disabled={retrying}>
            <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
            {retrying ? t('reconciling') : retryLabel}
          </button>
        )}
        {onUseDraft && (
          <button type="button" onClick={onUseDraft} disabled={retrying}>
            {t('useDraft')}
          </button>
        )}
        {onMarkAccepted && (
          <button type="button" onClick={onMarkAccepted} disabled={retrying}>
            {t('markSent')}
          </button>
        )}
      </div>
    </div>
  );
}
