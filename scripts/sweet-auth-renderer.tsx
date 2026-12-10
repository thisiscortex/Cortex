import React from 'react';
import { createRoot } from 'react-dom/client';
import SweetWalletDashboardClient from '../app/sweet-wallet-dashboard/SweetWalletDashboardClient';
import type { SweetWalletDashboardAuthStatus } from '../lib/sweet-wallet-dashboard/auth-types';

// Isolated browser fixture: imports the real dashboard and hooks. No real API,
// credentials, storage or provider service is reachable through this fetch stub.
const realFetch = window.fetch.bind(window);
const output = document.getElementById('results')!;
const container = document.getElementById('fixture')!;
const results: Array<{ scenario: string; callbackToDashboardMs: number }> = [];
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, budget = 4_000) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > budget) throw new Error(`Renderer condition timed out after ${budget}ms`);
    await sleep(10);
  }
}
const config = {
  configured: true, solanaRpcUrl: '', evmRpcUrls: {}, managedRpc: { provider: 'Alchemy', solana: true, evmChainIds: [] },
  security: { readOnly: true, profitWalletSettingsWritable: true, claimsEnabled: false, privateKeysAccepted: false, managedRpcCredentialsExposed: false },
};
async function scenario(provider: 'google' | 'apple', focus: boolean) {
  let signedIn = false;
  let holdStatus = false;
  let heldReads = 0;
  let statusReads = 0;
  const lateResponses: Array<() => void> = [];
  const auth = (): SweetWalletDashboardAuthStatus => ({
    app: 'sweet', state: signedIn ? 'signed_in' : 'signed_out', signedIn, message: null,
    pendingProvider: null, pendingPhase: null, attemptId: signedIn ? null : 'a'.repeat(43),
    attemptExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    launchExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    providers: {
      google: { available: !signedIn, startPath: '/fixture-google', reason: null },
      apple: { available: !signedIn, startPath: '/fixture-apple', reason: null },
    },
  });
  // Freeze ticket timestamps just like the production host; unchanged idle
  // replies must not restart the React effect in an immediate request loop.
  const idle = auth();
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/auth/status')) {
      statusReads++;
      if (holdStatus) {
        heldReads++;
        return new Promise<Response>(resolve => { lateResponses.push(() => resolve(Response.json(idle))); });
      }
      return Response.json(signedIn ? auth() : idle);
    }
    if (url.endsWith('/config')) {
      const configured = signedIn;
      if (configured) await sleep(250); // Post-login config latency, independent of provider reads.
      return Response.json({ ...config, configured });
    }
    if (url.includes('/data?')) return new Promise<Response>(() => {}); // Slow fees must not keep sign-in visible.
    if (url.endsWith('/profit-wallets')) return Response.json({ app: 'sweet', wallets: { evmAddress: '', solAddress: '', suiAddress: '' } });
    if (url.endsWith('/ads')) return Response.json({ app: 'sweet', walletAds: [], explorerAds: [] });
    throw new Error(`Unexpected fixture request: ${url}`);
  }) as typeof fetch;
  const root = createRoot(container);
  try {
    root.render(<SweetWalletDashboardClient />);
    await until(() => container.textContent?.includes('Bring your earnings into focus.') === true);
    if (focus) {
      holdStatus = true;
      await until(() => heldReads > 0);
    }
    const callbackAt = performance.now();
    signedIn = true; // Callback persisted outside this page: no local onClick.
    holdStatus = false;
    if (focus) window.dispatchEvent(new Event('focus'));
    await until(() => [...container.querySelectorAll('button')].some(button => button.textContent === 'Sign out'), focus ? 1_000 : 2_500);
    const elapsed = Math.round(performance.now() - callbackAt);
    if (container.textContent?.includes('Bring your earnings into focus.')) throw new Error('Sign-in panel survived successful callback');
    if (!container.textContent?.includes('Profit wallets')) throw new Error('Dashboard did not mount');
    lateResponses.forEach(resolve => resolve());
    await sleep(60);
    if (container.textContent?.includes('Bring your earnings into focus.')) throw new Error('Late signed-out response regressed the dashboard');
    if (statusReads > 8) throw new Error(`Idle response loop: ${statusReads} reads`);
    results.push({ scenario: `${provider}: ${focus ? 'focus supersedes stalled status' : 'external callback, no local click or focus'}`, callbackToDashboardMs: elapsed });
    output.textContent = JSON.stringify(results, null, 2);
  } finally {
    root.unmount();
    window.fetch = realFetch;
  }
}
void (async () => {
  try {
    for (const provider of ['google', 'apple'] as const) {
      await scenario(provider, false);
      await scenario(provider, true);
    }
    output.textContent = `PASS — real dashboard renderer\n${JSON.stringify(results, null, 2)}`;
    await realFetch('/results', { method: 'POST', body: JSON.stringify({ ok: true, results }) });
  } catch (error) {
    output.textContent = `FAIL — ${String(error)}\n${JSON.stringify(results)}`;
    await realFetch('/results', { method: 'POST', body: JSON.stringify({ ok: false, error: String(error), results }) });
  }
})();
