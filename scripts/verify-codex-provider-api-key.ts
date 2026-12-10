import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-provider-key-'));
const home = path.join(root, 'home');
const capture = path.join(root, 'capture.jsonl');
const fixture = path.join(root, 'app-server-fixture.cjs');
fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
const authFile = path.join(home, '.codex', 'auth.json');
const originalAuth = '{"auth_mode":"chatgpt","tokens":{"access_token":"fixture"}}\n';
fs.writeFileSync(authFile, originalAuth, { mode: 0o600 });
fs.writeFileSync(fixture, String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
fs.appendFileSync(process.env.CORTEX_CODEX_KEY_CAPTURE, JSON.stringify({ argv: process.argv.slice(2) }) + '\n');
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'account/login/start') {
    fs.appendFileSync(process.env.CORTEX_CODEX_KEY_CAPTURE, JSON.stringify({ login: message.params }) + '\n');
  }
  if (message.id !== undefined) {
    const result = message.method === 'account/login/start' ? { type: 'apiKey' } : {};
    process.stdout.write(JSON.stringify({ id: message.id, result }) + '\n');
  }
});
`, { mode: 0o700 });

process.env.HOME = home;
process.env.CORTEX_DATA_DIR = path.join(root, 'state');
process.env.CORTEX_CODEX_KEY_CAPTURE = capture;
delete process.env.CODEX_API_KEY;

try {
  const providerAuth = await import('../lib/provider-auth');
  const appServer = await import('../lib/engines/codex-app-server');
  const cliAuth = await import('../lib/codex-cli-auth');
  const key = 'sk-codex-ephemeral-fixture';
  providerAuth.saveProviderApiKey('codex', key);
  assert.equal(cliAuth.codexCliAuthStatus().loggedIn, true, 'managed key bypasses the subscription status probe');
  assert.equal(cliAuth.isCodexManagedApiKeyFailure(new Error('401 invalid API key')), true);
  assert.equal(cliAuth.isCodexManagedApiKeyFailure(new Error('network unavailable')), false);

  const client = new appServer.AppServerClient(process.execPath, root, undefined, {
    binArgsPrefix: [fixture],
  });
  await appServer.initializeClient(client);
  client.close();
  await client.whenTerminated();

  const rows = fs.readFileSync(capture, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const argv = rows.find((row) => Array.isArray(row.argv))?.argv as string[] | undefined;
  assert.ok(argv?.includes('cli_auth_credentials_store="ephemeral"'), 'managed key must force an ephemeral Codex credential store');
  assert.deepEqual(rows.find((row) => row.login)?.login, { type: 'apiKey', apiKey: key });
  assert.equal(fs.readFileSync(authFile, 'utf8'), originalAuth, 'managed key activation must not replace shared Codex OAuth');
  assert.ok(!JSON.stringify(argv).includes(key), 'the API key must not enter process argv');

  console.log('Codex provider API-key verification passed: ephemeral RPC activation, unchanged auth.json, and secret-free argv.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
