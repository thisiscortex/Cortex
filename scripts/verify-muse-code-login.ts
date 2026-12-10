import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-muse-login-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_META_MODEL_API = '1';
process.env.MUSE_BIN = path.join(root, 'muse');
process.env.MUSE_LOGIN_TEST_LOG = path.join(root, 'spawn.json');
process.env.META_API_KEY = 'private-fixture-key';
process.env.CORTEX_META_PROXY_TOKEN = 'private-fixture-capability';
const ids: string[] = [];
const url = 'http://127.0.0.1:39073/api/meta-model-api/login';
const headers = { 'Content-Type': 'application/json', 'x-cortex-meta-model-api': '1' };
const apiKeyFile = path.join(root, '.meta-model-api', 'config.json');
fs.mkdirSync(path.dirname(apiKeyFile));
const originalConfig = JSON.stringify({ version: 1, apiKey: 'preserved-fixture-key' });
fs.writeFileSync(apiKeyFile, originalConfig, { mode: 0o600 });

fs.writeFileSync(process.env.MUSE_BIN, `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(process.env.MUSE_LOGIN_TEST_LOG, JSON.stringify({ pid: process.pid, args: process.argv.slice(2), key: !!process.env.META_API_KEY, capability: !!process.env.CORTEX_META_PROXY_TOKEN, browser: process.env.BROWSER }));
process.stdout.write('Open this page: https://auth.meta.com/oauth/de');
setTimeout(() => process.stdout.write('vice/?code=ABCD-EFGH&private=must-not-return\\nprivate credential: DO_NOT_EXPOSE\\n'), 30);
if (process.env.MUSE_LOGIN_TEST_OUTCOME === 'success') setTimeout(() => process.exit(0), 150);
else if (process.env.MUSE_LOGIN_TEST_OUTCOME === 'error') setTimeout(() => { process.stderr.write('expired DO_NOT_EXPOSE'); process.exit(1); }, 150);
else setTimeout(() => process.exit(1), 10000);
`, { mode: 0o755 });

const { GET, POST } = await import('../app/api/meta-model-api/login/route');
const { cancelMuseLogin, getMuseLogin, parseMuseLoginChallenge } = await import('../lib/meta-model-api/muse-code-login');
const post = (body: unknown) => POST(new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }));
async function waitFor(id: string, predicate: (value: any) => boolean) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const response = await GET(new Request(`${url}?id=${id}`, { headers }));
    const value = await response.json();
    assert(!JSON.stringify(value).includes('DO_NOT_EXPOSE'));
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Login fixture timed out');
}

try {
  assert.equal(parseMuseLoginChallenge('https://auth.meta.com.evil.test/oauth/device/?code=ABCD-EFGH'), null);
  assert.equal(parseMuseLoginChallenge('https://user:pass@auth.meta.com/oauth/device/?code=ABCD-EFGH'), null);
  assert.equal(parseMuseLoginChallenge('https://auth.meta.com:444/oauth/device/?code=ABCD-EFGH'), null);
  assert.equal(parseMuseLoginChallenge('https://auth.meta.com/oauth/device/?code=ABC'), null);
  assert.equal(parseMuseLoginChallenge('https://auth.meta.com/oauth/device/?code=ABCD-EFGH'), null, 'wait for the URL delimiter before accepting a chunk');
  assert.equal((await POST(new Request(url, { method: 'POST', body: '{}' }))).status, 403);
  assert.equal((await GET(new Request(`${url}?id=unknown`))).status, 403);
  process.env.CORTEX_META_MODEL_API = '0';
  assert.equal((await post({ action: 'start' })).status, 409);
  assert.equal(fs.existsSync(process.env.MUSE_LOGIN_TEST_LOG!), false);
  process.env.CORTEX_META_MODEL_API = '1';
  assert.equal((await post({ action: 'input', input: 'arbitrary-command' })).status, 400);

  const first = await (await post({ action: 'start' })).json();
  ids.push(first.id);
  const duplicate = await (await post({ action: 'start' })).json();
  assert.equal(duplicate.id, first.id, 'double clicks must share one login process');
  const waiting = await waitFor(first.id, (value) => value.deviceCode);
  assert.equal(waiting.loginUrl, 'https://auth.meta.com/oauth/device/?code=ABCD-EFGH');
  assert.equal(waiting.deviceCode, 'ABCD-EFGH');
  assert.equal(waiting.output, undefined);
  const spawned = JSON.parse(fs.readFileSync(process.env.MUSE_LOGIN_TEST_LOG!, 'utf8'));
  assert.deepEqual(spawned.args, ['login']);
  assert.equal(spawned.key, false);
  assert.equal(spawned.capability, false);
  assert.equal(spawned.browser, '/usr/bin/true');
  const cancelled = await (await post({ action: 'stop', id: first.id })).json();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.loginUrl, null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.throws(() => process.kill(spawned.pid, 0), 'cancel must reap the owned login process');
  assert.equal(getMuseLogin(first.id)?.status, 'cancelled', 'child close must not overwrite cancellation');

  process.env.MUSE_LOGIN_TEST_OUTCOME = 'error';
  const failed = await (await post({ action: 'start' })).json();
  ids.push(failed.id);
  const error = await waitFor(failed.id, (value) => value.status === 'error');
  assert.match(error.error, /expired/);
  assert.equal(error.deviceCode, null);

  process.env.MUSE_LOGIN_TEST_OUTCOME = 'success';
  const completed = await (await post({ action: 'start' })).json();
  ids.push(completed.id);
  const done = await waitFor(completed.id, (value) => value.status === 'done');
  assert.equal(done.error, null);
  assert.equal(done.loginUrl, null);
  assert.equal(fs.readFileSync(apiKeyFile, 'utf8'), originalConfig, 'account sign-in must not replace a Cortex API key');
  console.log('Muse Code login lifecycle, request boundary, challenge parsing, and secret isolation passed.');
} finally {
  await Promise.all(ids.map(cancelMuseLogin));
  await new Promise((resolve) => setTimeout(resolve, 150));
  fs.rmSync(root, { recursive: true, force: true });
}
