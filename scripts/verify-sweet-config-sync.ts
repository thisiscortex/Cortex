import assert from 'node:assert/strict';
import { reconcileSweetConfig, type SweetDashboardConfig } from '../lib/sweet-wallet-dashboard/config-sync';

const config: SweetDashboardConfig = {
  configured: true, solanaRpcUrl: '', evmRpcUrls: {},
  managedRpc: { provider: 'Alchemy', solana: true, evmChainIds: [] },
  security: { readOnly: true, profitWalletSettingsWritable: true, claimsEnabled: false, privateKeysAccepted: false, managedRpcCredentialsExposed: false },
};
const response = (configured = true) => Response.json({ ...config, configured });
const deferred = () => {
  let resolve!: (value: Response) => void;
  return { promise: new Promise<Response>((done) => { resolve = done; }), resolve: (value: Response) => resolve(value) };
};
let checks = 0;
// Both browser providers converge here, independently of the auth poll lifetime.
for (const provider of ['google', 'apple']) {
  let calls = 0;
  let rendered: SweetDashboardConfig | null = null;
  await reconcileSweetConfig({
    signedIn: true, signal: new AbortController().signal, retryDelayMs: 0,
    fetcher: (async () => {
      calls += 1;
      if (calls === 1) return Response.json({ error: 'temporary' }, { status: 503 });
      if (calls === 2) return response(false);
      return response();
    }) as typeof fetch,
    commit: (next) => { rendered = next; },
  });
  assert.equal(calls, 3, provider);
  assert.deepEqual(rendered, config);
  checks += 1;
}
// A signed-out read resolving after the signed-in read cannot restore the login card.
{
  const old = deferred();
  const controller = new AbortController();
  const commits: boolean[] = [];
  const pending = reconcileSweetConfig({ signedIn: false, signal: controller.signal,
    fetcher: (() => old.promise) as typeof fetch, commit: next => commits.push(next.configured) });
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  controller.abort();
  await reconcileSweetConfig({ signedIn: true, signal: new AbortController().signal,
    fetcher: (async () => response()) as typeof fetch, commit: next => commits.push(next.configured) });
  old.resolve(response(false));
  await rejected;
  assert.deepEqual(commits, [true]);
  checks += 1;
}
// Logout/app switch/unmount invalidate an in-flight successful response.
{
  const late = deferred();
  const controller = new AbortController();
  const pending = reconcileSweetConfig({ signedIn: true, signal: controller.signal,
    fetcher: (() => late.promise) as typeof fetch, commit: () => assert.fail('obsolete config applied') });
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  controller.abort();
  late.resolve(response());
  await rejected;
  checks += 1;
}
// Persistent HTTP/malformed failures end after three tries; a manual retry can recover.
for (const malformed of [false, true]) {
  let calls = 0;
  await assert.rejects(reconcileSweetConfig({ signedIn: true, signal: new AbortController().signal,
    retryDelayMs: 0, fetcher: (async () => {
      calls += 1;
      return malformed ? Response.json({ configured: true }) : new Response('', { status: 500 });
    }) as typeof fetch, commit: () => assert.fail('invalid response applied') }));
  assert.equal(calls, 3);
  let recovered = false;
  await reconcileSweetConfig({ signedIn: true, signal: new AbortController().signal,
    fetcher: (async () => response()) as typeof fetch, commit: () => { recovered = true; } });
  assert.equal(recovered, true);
  checks += 1;
}
console.log(`Sweet config reconciliation: ${checks} scenarios passed.`);
