'use client';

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
  return (
    <div className="login-required desktop" role="status">
      <div className="login-required-title">Claude Desktop setup required</div>
      <div className="login-required-text">
        {message || 'Install Claude Desktop if needed, then sign in and try again.'}
      </div>
      <div className="login-required-actions">
        <button type="button" onClick={() => openClaudeDesktopAction({ actionKind, actionUrl })}>
          <ExternalLink size={14} />
          {actionLabel || 'Download Claude'}
        </button>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            <RefreshCw size={14} />
            Recheck
          </button>
        )}
      </div>
    </div>
  );
}
