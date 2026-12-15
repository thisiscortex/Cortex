'use client';

import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { useTranslations } from 'next-intl';
import { LoaderCircle, RefreshCw, Settings } from 'lucide-react';
import { MetaMark } from '../BrandMarks';
import type { MetaModelApiStatus, MetaModelApiStatusPhase } from './types';

export function MetaModelApiInputGate({
  phase,
  status,
  error,
  onRetry,
  onOpenSettings,
}: {
  phase: MetaModelApiStatusPhase;
  status: MetaModelApiStatus | null;
  error: string | null;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const checking = phase === 'checking';
  const failed = phase === 'error';
  const disabledByHost = phase === 'ready' && status?.enabled !== true;
  const missingKey = phase === 'ready' && status?.enabled === true && !status.configured;
  const subscription = status?.mode === 'subscription';
  const needsConnectionCheck = phase === 'ready'
    && status?.enabled === true
    && status.configured
    && status.source === 'config'
    && !status.lastValidatedAt;
  const title = checking
    ? 'Checking Meta…'
    : failed
      ? `${ACTIVE_PRODUCT_PROFILE.marketingName} could not check Meta`
      : disabledByHost
        ? 'Meta is not available yet'
        : missingKey
          ? subscription ? 'Connect Muse Code to send messages' : 'Connect Meta to send messages'
          : needsConnectionCheck
            ? 'Check the Meta connection first'
          : 'Meta is not ready';
  const detail = checking
    ? `This usually takes only a moment. Your past Meta chats remain available while ${ACTIVE_PRODUCT_PROFILE.marketingName} checks the connection.`
    : failed
      ? 'Your past Meta chats are still available. Try the check again, or open Meta settings for help.'
      : disabledByHost
        ? `You can still read past Meta chats. Ask the person who manages ${ACTIVE_PRODUCT_PROFILE.marketingName} to turn Meta on, then restart ${ACTIVE_PRODUCT_PROFILE.marketingName}.`
        : missingKey
          ? subscription
            ? status?.muse?.reason === 'muse_not_installed'
              ? 'Install Muse Code and sign in with your Meta Account. Your past Meta chats remain available.'
              : 'Sign in to Muse Code with your Meta Account, then check its connection in Meta settings.'
            : 'Add a Meta API key before starting or continuing a Meta chat. Your past chats remain available.'
          : needsConnectionCheck
            ? 'Your key is saved. Open Meta settings and run Check connection before sending a message.'
          : `Your past Meta chats remain available while ${ACTIVE_PRODUCT_PROFILE.marketingName} waits for setup.`;

  return (
    <div className="cli-login-input-gate meta-model-api-input-gate">
      <div className="meta-model-api-gate-card" role="status" aria-live="polite">
        <div className="meta-model-api-gate-icon" aria-hidden="true">
          {checking ? <LoaderCircle size={18} className="composer-archmap-spinner" /> : <MetaMark size={24} />}
        </div>
        <div className="meta-model-api-gate-copy">
          <strong>{title}</strong>
          <span>{detail}</span>
          {failed && error && <small>{error}</small>}
        </div>
        <div className="meta-model-api-gate-actions">
          {failed && (
            <button type="button" onClick={onRetry}>
              <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" /> {t('tryAgain')}
            </button>
          )}
          {!checking && (
            <button type="button" className="primary" onClick={onOpenSettings}>
              <Settings size={14} strokeWidth={2.2} aria-hidden="true" /> {missingKey ? ui('connectMeta') : ui('metaSettings')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
export function MetaModelApiSessionError({
  message,
  onOpenSettings,
}: {
  message: string;
  onOpenSettings: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  return (
    <div className="fixable-error" role="alert">
      <div className="fixable-error-head">
        <span className="fixable-error-icon" aria-hidden="true"><MetaMark size={18} /></span>
        <div className="fixable-error-copy">
          <div className="fixable-error-title">{t('metaNeedsAttention')}</div>
          <div className="fixable-error-message">{message}</div>
        </div>
      </div>
      <div className="fixable-error-actions">
        <button type="button" className="fixable-error-primary" onClick={onOpenSettings}>
          <Settings size={14} strokeWidth={2.2} aria-hidden="true" /> {t('openMetaSettings')}
        </button>
      </div>
    </div>
  );
}

// Opens the standalone Knowledge Graph for JUST this conversation. Unlike the
// automatic per-turn heuristic (which folds into the shared graph), this is a
// separate, self-contained vault for the one conversation.
//
// Opening it never blocks on extraction: the first request answers from the
// cache even when the transcript has moved on, and the popup then swaps in the
// fresh graph when the (already running) background sync finishes. Only a
// conversation that has never been graphed has to wait. "Rebuild" forces a
// fresh extraction; which extractor runs (local parser or LLM) is a setting.
// See app/api/knowledge-graph/build-conversation-vault/route.ts.
