import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import AppStoreErrorBlock from '../../components/appstore/AppStoreErrorBlock';
import FeatureErrorBlock from '../../components/error-recovery/FeatureErrorBlock';
import { useBrowserErrorState } from '../../components/internal-browser/useBrowserErrorState';
import { browserResponseError } from '../../lib/self-debug/browser-error';
import { featureFetch } from '../../lib/self-debug/feature-client';
import FixableErrorBlock from '../../components/FixableErrorBlock';
import { apiFetch } from '../../lib/api-client';
import { recoverSessionOpen } from '../../components/session-workspace/recoverSessionOpen';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';

function Fixture() {
  const { error, setError, diagnosticReference } = useBrowserErrorState();
  const url = '/api/session/fixture-project/00000000-0000-4000-8000-000000000901/page?provider=codex';
  const feature = new URLSearchParams(window.location.search).get('feature');
  const docker = new URLSearchParams(window.location.search).get('docker');
  const locale = new URLSearchParams(window.location.search).get('locale') === 'vi' ? 'vi' : 'en';
  const selfFix = new URLSearchParams(window.location.search).has('selfFix');
  const [reopened, setReopened] = useState(0);
  const [dockerRetries, setDockerRetries] = useState(0);
  useEffect(() => {
    void (feature ? featureFetch(feature as 'app-install' | 'browser-use', feature === 'app-install' ? 'fixture-app' : 'browser', '/api/feature-fixture?feature=' + feature + (docker ? '&docker=' + docker : '')) : apiFetch(url)).then(async response => { const value = await response.json(); setError(feature === 'browser-use' ? browserResponseError(response, value.error) : value.error); });
  }, []);
  return <NextIntlClientProvider locale={locale} messages={locale === 'vi' ? vi : en}>
    <main style={{ maxWidth: 640, margin: '24px auto', padding: 12 }}>
      {/* The Store mounts this block on the card and in its popup at once. */}
      {error && docker === 'stopped' && <AppStoreErrorBlock message={error} appId="fixture-app" productName="Fixture App" onDockerReady={() => { setDockerRetries(value => value + 1); setError('Docker ready'); }} onOpenLog={() => {}} />}
      {docker === 'stopped' && <div data-testid="docker-retries">Retries: {dockerRetries}</div>}
      {error && (feature === 'app-install' ? <AppStoreErrorBlock message={error} appId="fixture-app" productName="Fixture App" onDockerReady={() => { setDockerRetries(value => value + 1); setError('Docker ready'); }} onOpenLog={() => setError('Installer log opened')} />
        : feature === 'browser-use' ? <FeatureErrorBlock message={error} target={{ feature: 'browser-use', pageId: 'fixture-tab', epoch: 7 }} operation="Browser action" reference={diagnosticReference} />
        : <FixableErrorBlock message={error} provider="codex"
        context={{ url, provider: 'codex', operation: 'Load conversation' }} onRetry={() => setError(null)}
        onSelfFix={selfFix ? async signal => {
          await recoverSessionOpen('codex', url, signal); signal.throwIfAborted(); setReopened(value => value + 1);
          return 'Session catalog refreshed and exact session readback succeeded.';
        } : undefined} />)}
      {selfFix && <div data-testid="reopened">Reopened: {reopened}</div>}
    </main>
  </NextIntlClientProvider>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
