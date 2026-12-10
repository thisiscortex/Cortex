import assert from 'node:assert/strict';
import { fetchWorkerPage } from '../components/session-workspace/workerPageRequest';

const originalFetch = globalThis.fetch;
let count = 0;
const pending: { signal: AbortSignal; resolve: (response: Response) => void }[] = [];
globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
  count++;
  return new Promise<Response>((resolve, reject) => {
    const signal = init!.signal!;
    pending.push({ signal, resolve });
    signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
  });
}) as typeof fetch;
try {
  const a = new AbortController();
  const b = new AbortController();
  const first = fetchWorkerPage('/page-fixture', a.signal);
  const firstError = first.catch(error => error.name);
  const second = fetchWorkerPage('/page-fixture', b.signal);
  assert.equal(count, 1);
  a.abort();
  assert.equal(await firstError, 'AbortError');
  assert.equal(pending[0].signal.aborted, false, 'one reader must not cancel the other');
  pending[0].resolve(Response.json({ generation: 'a' }, { headers: { etag: 'fixture' } }));
  const response = await second;
  assert.deepEqual(await response.json(), { generation: 'a' });
  assert.equal(response.headers.get('etag'), 'fixture');

  const c = new AbortController();
  const d = new AbortController();
  const cancelled = [fetchWorkerPage('/page-fixture', c.signal), fetchWorkerPage('/page-fixture', d.signal)];
  const settled = Promise.allSettled(cancelled);
  assert.equal(count, 2, 'completed reads must never become a lifecycle/settings cache');
  c.abort(); d.abort();
  assert((await settled).every(result => result.status === 'rejected'));
  assert.equal(pending[1].signal.aborted, true, 'last reader must cancel the real request');

  const e = fetchWorkerPage('/page-fixture', new AbortController().signal);
  const f = fetchWorkerPage('/other-page', new AbortController().signal);
  assert.equal(count, 4, 'navigation and different URLs need independent requests');
  pending[2].resolve(Response.json({ generation: 'new' }));
  pending[3].resolve(Response.json({ generation: 'other' }));
  assert.deepEqual(await (await e).json(), { generation: 'new' });
  assert.deepEqual(await (await f).json(), { generation: 'other' });
  console.log('Shared page read: one request, independent aborts, fresh rereads and URL isolation passed.');
} finally { globalThis.fetch = originalFetch; }
