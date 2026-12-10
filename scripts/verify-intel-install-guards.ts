import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-intel-install-guards-'));
process.env.CORTEX_PROJECT_DIR = scratch;
process.env.CORTEX_DATA_DIR = scratch;
const descriptor = Object.getOwnPropertyDescriptor(process, 'arch')!;
Object.defineProperty(process, 'arch', { ...descriptor, value: 'x64' });
const originalFetch = globalThis.fetch;
let networkCalls = 0;
globalThis.fetch = (async () => { networkCalls++; throw new Error('Intel platform guard must precede network/download work'); }) as typeof fetch;
try {
  const legacy = await import('../app/api/appstore/install/route');
  const manifest = await import('../app/api/appstore/apps/[id]/install/route');
  for (const id of ['capforge', 'callbot', 'call-assistant']) {
    for (const action of ['install', 'update']) {
      const response = await legacy.POST(new Request('http://localhost/api/appstore/install', { method: 'POST', body: JSON.stringify({ productId: id, action }) }));
      assert.equal(response.status, 422);
      const body = await response.json();
      assert.equal(body.code, 'unsupported_platform');
      assert.match(body.error, /Apple Silicon/);
      const modern = await manifest.POST(new Request(`http://localhost/api/appstore/apps/${id}/install`, { method: 'POST', body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) });
      assert.equal(modern.status, 422);
    }
  }
  const invalid = await legacy.POST(new Request('http://localhost/api/appstore/install', { method: 'POST', body: JSON.stringify({ productId: 'capforge', action: 'install', path: '/invalid' }) }));
  assert.equal(invalid.status, 400, 'strict lifecycle schema still precedes platform restrictions');
  assert.equal(networkCalls, 0);
  console.log('Intel install/update guards: 422 before downloads; invalid lifecycle schema stays 400: PASS');
} finally {
  globalThis.fetch = originalFetch;
  Object.defineProperty(process, 'arch', descriptor);
  fs.rmSync(scratch, { recursive: true, force: true });
}
