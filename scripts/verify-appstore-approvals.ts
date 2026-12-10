import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
const scratch = fs.mkdtempSync('/tmp/cappr-');
process.env.CORTEX_APPS_ROOT = scratch;
const { startHostBridge } = await import('../lib/appstore/host-bridge/server');
const { scrubLocalConciergeProviderEnvironment } = await import('../lib/local-concierge/mcp');
const { runCommand } = await import('../lib/appstore/engine/run-command');
const { startService } = await import('../lib/appstore/engine/process-supervisor');
const { appPaths } = await import('../lib/appstore/paths');
const { ACTIVE_PRODUCT_PROFILE } = await import('../lib/product/profile');

const require = createRequire(import.meta.url);
const { startAppApprovalBridge } = require('../electron/app-approval-main.js');
let verdict = 0, prompts = 0, observed: any, hold = false, dismissed = false;
const desktop = await startAppApprovalBridge({ app: Object.assign(new EventEmitter(), { getName: () => ACTIVE_PRODUCT_PROFILE.marketingName }), env: {}, getMainWindow: () => null,
  dialog: { showMessageBox: async (options: any) => {
    prompts++; observed = options;
    if (hold) await new Promise<void>(resolve => options.signal.addEventListener('abort', () => { dismissed = true; resolve(); }, { once: true }));
    return { response: verdict };
  } } });
process.env.ELECTRON_APP_APPROVAL_URL = desktop.url;
process.env.ELECTRON_APP_APPROVAL_TOKEN = desktop.token;
const bridge = await startHostBridge({ appId: 'approval-fixture', permissions: ['approvals:request'] });
const denied = await startHostBridge({ appId: 'approval-denied', permissions: [] });
function call(host: typeof bridge, params: any, signal?: AbortSignal): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: host.grant.endpoint, path: '/v1/call', method: 'POST', signal,
      headers: { 'x-cortex-host-token': host.grant.token } }, res => {
      let raw = ''; res.on('error', reject); res.on('data', chunk => { raw += chunk; }); res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(raw) }));
    });
    req.on('error', reject); req.end(JSON.stringify({ method: 'approvals.request', params }));
    signal?.addEventListener('abort', () => { req.destroy(); reject(new Error('Caller cancelled')); }, { once: true });
  });
}
const payload = () => ({ requestId: crypto.randomUUID(), tool: 'fixture_delete_note', arguments: { note_id: 'synthetic-note' }, expiresAt: Date.now() + 20000 });
try {
  assert.equal((await call(denied, payload())).status, 403); assert.equal(prompts, 0);
  const cancelled = await call(bridge, payload()); assert.equal(cancelled.result.approved, false);
  assert.equal(observed.defaultId, 0); assert.equal(observed.cancelId, 0);
  assert.equal(observed.title, ACTIVE_PRODUCT_PROFILE.marketingName + ' — App approval');
  assert(observed.message.startsWith('approval-fixture requests: '));
  assert.equal((await call(bridge, { ...payload(), appId: 'other-app', approved: true })).status, 400);
  assert.equal((await call(bridge, { ...payload(), tool: 123 })).status, 400);
  verdict = 1;
  const input = payload(), approved = await call(bridge, input);
  assert.equal(approved.result.approved, true); assert.deepEqual(approved.result.arguments, input.arguments);
  assert.equal((await call(bridge, input)).status, 409);
  assert.equal((await call(bridge, { ...input, arguments: { note_id: 'different' } })).status, 409);
  assert.equal((await call(bridge, { ...payload(), expiresAt: Date.now() - 1 })).status, 400);
  assert.equal((await fetch(desktop.url + '/request', { method: 'POST', headers: { authorization: 'Bearer ' + desktop.token, origin: desktop.url }, body: JSON.stringify(payload()) })).status, 403);
  console.log('PASS mandatory approval identity, exact args, denial, replay, expiry and origin.');
  hold = true;
  const abort = new AbortController(), pending = call(bridge, payload(), abort.signal).catch(() => null);
  for (let i = 0; i < 200 && prompts < 3; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(prompts, 3);
  await new Promise(resolve => setTimeout(resolve, 30)); abort.abort(); await pending;
  for (let i = 0; i < 50 && !dismissed; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert(dismissed, 'Caller cancellation must dismiss the native prompt.');
  const env = scrubLocalConciergeProviderEnvironment({ PATH: '/fixture', ELECTRON_APP_APPROVAL_TOKEN: 'fake-secret', electron_app_approval_url: 'fake-url' });
  assert.deepEqual(env, { PATH: '/fixture' });
  const command = await runCommand(process.execPath, ['-e', 'console.log(JSON.stringify({privatePresent:!!process.env.ELECTRON_APP_APPROVAL_TOKEN,grant:process.env.CORTEX_HOST_TOKEN}))'],
    { cwd: scratch, env: { CORTEX_HOST_TOKEN: 'fixture-app-grant' } });
  assert.deepEqual(JSON.parse(command.stdout), { privatePresent: false, grant: 'fixture-app-grant' });
  const servicePaths = appPaths('approval-spawn'); fs.mkdirSync(servicePaths.current, { recursive: true });
  fs.writeFileSync(servicePaths.current + '/fixture.mjs', `import fs from 'node:fs'; fs.writeFileSync('env.json',JSON.stringify({privatePresent:!!process.env.ELECTRON_APP_APPROVAL_TOKEN,grant:process.env.CORTEX_HOST_TOKEN}));`);
  startService('approval-spawn', { id: 'fixture', start: { cmd: process.execPath, args: ['fixture.mjs'] }, healthPath: '/health', portRange: [4910, 4911], portEnv: 'FIXTURE_PORT', profile: 'default' }, 4910, { CORTEX_HOST_TOKEN: 'fixture-app-grant' });
  for (let i = 0; i < 200 && !fs.existsSync(servicePaths.current + '/env.json'); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(JSON.parse(fs.readFileSync(servicePaths.current + '/env.json', 'utf8')), { privatePresent: false, grant: 'fixture-app-grant' });
  console.log('PASS App approval permission, identity, exact args, denial, replay, expiry, origin, disconnect and provider-env isolation.');
} catch (error) { console.error('App approval verifier failed:', error); throw error; }
finally { desktop.close(); await bridge.close(); await denied.close(); fs.rmSync(scratch, { recursive: true, force: true }); }
