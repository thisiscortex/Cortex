import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHost } from '../electron/observability/host';
import { withObservedRoute, reportServerError, initializeServerReporting } from '../lib/observability/server';
import { InterruptError } from '../lib/interrupt-registry';
import { scrubReportingEnvironment } from '../lib/observability/environment';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-observability-sdk-'));
const reports: any[] = [];
const host = createHost({ directory, config: { configured: true, release: 'cortex@dev+local',
  environment: 'staging', dist: 'test' }, defaultEnabled: true, send: async (event: unknown) => { reports.push(event); return 200; } });
const wait = async (predicate: () => boolean) => {
  const until = Date.now() + 4000;
  while (!predicate() && Date.now() < until) { await host.drain(); await new Promise(resolve => setTimeout(resolve, 20)); }
  assert(predicate(), 'SDK event did not reach the owned queue/transport');
};
try {
  assert.deepEqual(scrubReportingEnvironment({ PATH: '/safe', ELECTRON_OBSERVABILITY_URL: 'private',
    ELECTRON_OBSERVABILITY_TOKEN: 'private', CORTEX_SENTRY_DSN: 'private', SENTRY_AUTH_TOKEN: 'private' }), { PATH: '/safe' });
  const bridge = await host.start();
  process.env.ELECTRON_OBSERVABILITY_URL = bridge.url;
  process.env.ELECTRON_OBSERVABILITY_TOKEN = bridge.token;
  initializeServerReporting();
  const failure = withObservedRoute(async () => Response.json({ error: 'PRIVATE_CANARY' }, { status: 503 }), '/api/settings', 'PATCH');
  const response = await failure(); assert.equal(response.status, 503);
  await wait(() => reports.length === 1);
  assert.equal(reports[0].tags.route, '/api/settings'); assert.equal(reports[0].tags.status, '503');
  assert(!JSON.stringify(reports).includes('PRIVATE_CANARY'));
  const unexpected = new TypeError('PRIVATE_CANARY');
  const caught = withObservedRoute(async () => {
    reportServerError(unexpected, { operation: 'request' });
    return new Response(null, { status: 500 });
  }, '/api/settings', 'PATCH');
  await caught(); await wait(() => reports.length === 2);
  const other = withObservedRoute(async () => { throw new RangeError('PRIVATE_CANARY'); }, '/api/status', 'GET');
  await assert.rejects(other()); await wait(() => reports.length === 3);
  assert.equal(reports[1].tags.route, '/api/settings'); assert.equal(reports[2].tags.route, '/api/status');
  assert(!JSON.stringify(reports).includes('PRIVATE_CANARY'));
  assert.equal(reports[1].exception.values[0].type, 'TypeError');
  const count = reports.length;
  reportServerError(new InterruptError('stop')); reportServerError(new InterruptError('steer'));
  await new Promise(resolve => setTimeout(resolve, 50)); await host.drain(); assert.equal(reports.length, count);
  host.setEnabled(false);
  reportServerError(new SyntaxError('PRIVATE_CANARY'));
  await new Promise(resolve => setTimeout(resolve, 50)); await host.drain(); assert.equal(reports.length, count);
  console.log('Observability SDK: caught 5xx, thrown/caught errors, request isolation, no duplicate, Stop/steer and opt-out passed.');
} finally { host.dispose(); fs.rmSync(directory, { recursive: true, force: true }); }
