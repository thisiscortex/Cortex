'use client';

import { providerControlLabel, providerMark } from './providerInfo';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { useTranslations } from 'next-intl';
import type { MetaModelApiStatus, MetaModelApiStatusPhase, Provider } from './types';
import { persistDefaultProvider } from './providerPersistence';

export function ProviderSelector({
  provider,
  setProvider,
  disabled = false,
  metaStatus,
  metaStatusPhase,
  onOpenMetaSetup,
}: {
  provider: Provider;
  setProvider: (provider: Provider) => void;
  disabled?: boolean;
  metaStatus: MetaModelApiStatus | null;
  metaStatusPhase: MetaModelApiStatusPhase;
  onOpenMetaSetup: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  const metaControlLabel = provider === 'meta'
    ? 'Open Meta settings'
    : metaStatusPhase === 'checking'
      ? `View Meta chats while ${ACTIVE_PRODUCT_PROFILE.marketingName} checks the connection`
      : metaStatusPhase === 'error'
        ? 'View Meta chats; connection status is unavailable'
        : metaStatus?.enabled === true && metaStatus.configured
          ? 'Use Meta'
          : 'View Meta chats and connect Meta';
  const update = async (next: Provider) => {
    if (disabled) return;
    const previous = provider;
    setProvider(next);
    try {
      await persistDefaultProvider(next);
    } catch (error) {
      // Meta may still be selected locally so the user can read history and
      // finish setup. Once it becomes ready, SessionsApp reconciles the saved
      // default. Other providers revert instead of presenting an unsaved state.
      if (next !== 'meta') setProvider(previous);
      if (next !== 'meta') console.error('Could not save the default provider:', error);
    }
  };

  return (
    <div className="provider-selector" role="group" aria-label={t('sessionProvider')}>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'claude' ? 'active' : ''}
        title={providerControlLabel('claude')}
        aria-label={providerControlLabel('claude')}
        onClick={() => update('claude')}
      >
        {providerMark('claude')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'codex' ? 'active' : ''}
        title={providerControlLabel('codex')}
        aria-label={providerControlLabel('codex')}
        onClick={() => update('codex')}
      >
        {providerMark('codex')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'meta' ? 'active' : ''}
        title={metaControlLabel}
        aria-label={metaControlLabel}
        aria-pressed={provider === 'meta'}
        onClick={() => {
          if (provider === 'meta') {
            onOpenMetaSetup();
            return;
          }
          void update('meta');
        }}
      >
        {providerMark('meta')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'antigravity' ? 'active' : ''}
        title={providerControlLabel('antigravity')}
        aria-label={providerControlLabel('antigravity')}
        onClick={() => update('antigravity')}
      >
        {providerMark('antigravity')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'grok' ? 'active' : ''}
        title={providerControlLabel('grok')}
        aria-label={providerControlLabel('grok')}
        onClick={() => update('grok')}
      >
        {providerMark('grok')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'kimi' ? 'active' : ''}
        title={providerControlLabel('kimi')}
        aria-label={providerControlLabel('kimi')}
        onClick={() => update('kimi')}
      >
        {providerMark('kimi')}
      </button>
      <button
        type="button"
        disabled={disabled}
        className={provider === 'local' ? 'active' : ''}
        title={providerControlLabel('local')}
        aria-label={providerControlLabel('local')}
        onClick={() => update('local')}
      >
        {providerMark('local')}
      </button>
    </div>
  );
}
