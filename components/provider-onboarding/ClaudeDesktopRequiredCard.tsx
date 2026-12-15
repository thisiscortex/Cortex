'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { openClaudeDesktopAction } from '@/lib/browser-actions';

export default function ClaudeDesktopRequiredCard({
  message,
  actionUrl,
  actionLabel,
  actionKind,
  onRetry,
}: {
  message?: string;
  actionUrl?: string;
  actionLabel?: string;
  actionKind?: string;
  onRetry?: () => void;
}) {
  const t = useTranslations('providerOnboarding');
  return (
    <div className="login-required desktop" role="status">
      <div className="login-required-title">{t('desktopTitle')}</div>
      <div className="login-required-text">
        {message || t('desktopHint')}
      </div>
      <div className="login-required-actions">
        <button type="button" onClick={() => openClaudeDesktopAction({ actionKind, actionUrl })}>
          <ExternalLink size={14} />
          {actionLabel || t('desktopDownload')}
        </button>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            <RefreshCw size={14} />
            {t('recheck')}
          </button>
        )}
      </div>
    </div>
  );
}
