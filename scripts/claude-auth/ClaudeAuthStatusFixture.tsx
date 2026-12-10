import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import { useClaudeCliLoginStatus } from '../../components/provider-onboarding/useClaudeCliLoginStatus';
import QuotaStrip from '../../components/usage/QuotaStrip';
import { useUsageData } from '../../components/usage/useUsageData';

function ClaudeAuthStatusFixture() {
  const [enabled, setEnabled] = useState(true);
  const auth = useClaudeCliLoginStatus(enabled);
  const usage = useUsageData(true, { from: '2026-10-01', to: '2026-10-05' }, 'provider');
  Object.assign(window, { claudeAuthFixture: {
    refresh: auth.refreshClaudeCliLoginStatus,
    required: auth.setClaudeCliLoginRequired,
    enable: setEnabled,
    refreshQuota: () => usage.loadUsage(true),
  } });
  return <NextIntlClientProvider locale="en" messages={messages}>
    <output data-testid="required">{String(auth.claudeCliLoginRequired)}</output>
    <output data-testid="checking">{String(auth.checkingClaudeCliLogin)}</output>
    <QuotaStrip quota={usage.quota} now={Date.now()} />
  </NextIntlClientProvider>;
}
createRoot(document.getElementById('root')!).render(<ClaudeAuthStatusFixture />);
