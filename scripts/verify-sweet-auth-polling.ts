import assert from 'node:assert/strict';
import { startSweetAuthPolling, SWEET_AUTH_POLL_MS } from '../lib/sweet-wallet-dashboard/auth-polling';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, budget = 2_500) {
  const start = Date.now();
  while (!check()) {
    assert(Date.now() - start < budget, 'Auth reconciliation exceeded its latency budget');
    await sleep(10);
  }
}
let checks = 0;
for (const provider of ['google', 'apple']) {
  let signedIn = false;
  let received = false;
  let reads = 0;
  const polling = startSweetAuthPolling({
    read: async () => { reads++; return signedIn; },
    publish: next => { received = next; }, onError: () => assert.fail('unexpected error'),
  });
  try {
    await until(() => reads > 0);
    await sleep(30);
    const callbackAt = Date.now();
    signedIn = true; // MCP/browser completion; no local button/focus event.
    await until(() => received);
    assert(Date.now() - callbackAt < SWEET_AUTH_POLL_MS + 600, provider);
    assert(reads < 5, 'Idle polling must not create a render/request loop');
    checks++;
  } finally { polling.stop(); }
}
{
  let resolveOld!: (v: string) => void;
  let reads = 0;
  const values: string[] = [];
  let oldSignal!: AbortSignal;
  const polling = startSweetAuthPolling({
    read: signal => ++reads === 1 ? new Promise<string>(resolve => { resolveOld = resolve; oldSignal = signal; }) : Promise.resolve('signed_in'),
    publish: next => values.push(next), onError: () => assert.fail('unexpected error'),
  });
  try {
    polling.refresh(); // Focus from the callback must supersede the stalled read.
    await until(() => values.length > 0, 500);
    assert(oldSignal.aborted);
    resolveOld('signed_out');
    await sleep(20);
    assert.deepEqual(values, ['signed_in']);
    checks++;
  } finally { polling.stop(); }
}
{
  let reads = 0;
  let errors = 0;
  let ready = false;
  const polling = startSweetAuthPolling({
    read: () => ++reads === 1 ? new Promise<boolean>(() => {}) : Promise.resolve(true),
    publish: next => { ready = next; }, onError: () => { errors++; }, timeoutMs: 30, intervalMs: 20,
  });
  try {
    await until(() => ready, 500);
    assert.equal(errors, 1);
    checks++;
  } finally { polling.stop(); }
}
{
  let resolve!: (value: boolean) => void;
  const polling = startSweetAuthPolling({ read: () => new Promise<boolean>(done => { resolve = done; }),
    publish: () => assert.fail('Unmounted poll published'), onError: () => assert.fail('Unmounted poll errored') });
  polling.stop();
  resolve(true);
  await sleep(30);
  checks++;
}
console.log(`Sweet auth polling: ${checks} latency, focus, timeout, and cleanup scenarios passed.`);
