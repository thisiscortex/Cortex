import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-provider-auth-'));
process.env.CORTEX_DATA_DIR = root;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.CODEX_API_KEY;

const auth = await import('../lib/provider-auth');

try {
  assert.deepEqual(auth.readProviderAuthStatus('claude'), {
    provider: 'claude', mode: 'subscription', configured: false,
    source: 'provider', editable: true, suffix: '',
  });

  const claudeKey = 'sk-ant-fixture-secret-1234';
  const saved = auth.saveProviderApiKey('claude', claudeKey);
  assert.equal(saved.mode, 'api_key');
  assert.equal(saved.configured, true);
  assert.equal(saved.suffix, '1234');
  assert.equal(auth.activeProviderApiKey('claude')?.apiKey, claudeKey);
  const file = auth.providerAuthConfigFile('claude');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const settings = auth.withClaudeProviderAuthSettings('{"fastMode":true}');
  assert.equal(JSON.parse(settings).fastMode, true);
  assert.equal(typeof JSON.parse(settings).apiKeyHelper, 'string');
  assert.ok(!settings.includes(claudeKey), 'Claude settings must not contain the API key');
  const helperOutput = execFileSync(process.execPath, [path.join(process.cwd(), 'scripts/provider-api-key-helper.mjs'), file], { encoding: 'utf8' });
  assert.equal(helperOutput, claudeKey);
  const usage = await import('../lib/usage/quota');
  assert.equal((await usage.readLiveUsageQuota('claude')).quota, null, 'API-key Claude must not expose subscription quota');
  assert.equal(await usage.liveUsageLimitResetAt('claude'), null);
  const claudeAuth = await import('../lib/claude-cli-auth');
  const rejectedClaudeKey = Object.assign(new Error('401 invalid API key'), { code: claudeAuth.CLAUDE_API_KEY_INVALID_CODE });
  assert.equal(claudeAuth.isClaudeManagedApiKeyFailure(rejectedClaudeKey), true);
  assert.equal(await claudeAuth.isClaudeCliLoginRequiredFailure(rejectedClaudeKey), false, 'managed-key rejection must not open OAuth login');
  const invalidPayload = auth.providerApiKeyInvalidPayload('claude');
  assert.equal(invalidPayload.code, auth.PROVIDER_API_KEY_INVALID_CODE);
  assert.ok(!JSON.stringify(invalidPayload).includes(claudeKey));

  const subscription = auth.setProviderAuthMode('claude', 'subscription');
  assert.equal(subscription.mode, 'subscription');
  assert.equal(subscription.configured, true, 'switching mode keeps the saved key');
  assert.equal(auth.activeProviderApiKey('claude'), null);
  assert.equal(auth.withClaudeProviderAuthSettings('{"fastMode":false}'), '{"fastMode":false}');
  auth.setProviderAuthMode('claude', 'api_key');

  process.env.ANTHROPIC_API_KEY = 'sk-ant-external-9999';
  const external = auth.readProviderAuthStatus('claude');
  assert.equal(external.source, 'environment');
  assert.equal(external.editable, false);
  assert.equal(external.suffix, '9999');
  assert.equal(auth.activeProviderApiKey('claude'), null);
  assert.throws(() => auth.saveProviderApiKey('claude', 'replacement'), /managed by the environment/i);
  delete process.env.ANTHROPIC_API_KEY;

  const codexKey = 'sk-codex-fixture-5678';
  auth.saveProviderApiKey('codex', codexKey);
  assert.equal(auth.activeProviderApiKey('codex')?.apiKey, codexKey);
  assert.equal((await usage.readLiveUsageQuota('codex')).quota, null, 'API-key Codex must not expose ChatGPT quota');
  assert.equal(await usage.liveUsageLimitResetAt('codex'), null);
  const codexFile = fs.readFileSync(auth.providerAuthConfigFile('codex'), 'utf8');
  assert.ok(codexFile.includes(codexKey));
  assert.ok(!JSON.stringify(auth.readProviderAuthStatus('codex')).includes(codexKey));
  auth.deleteProviderApiKey('codex');
  assert.equal(auth.readProviderAuthStatus('codex').mode, 'subscription');

  const route = await import('../app/api/provider-auth/[provider]/route');
  const routeKey = 'sk-route-fixture-never-return-2468';
  const trustedHeaders = {
    'content-type': 'application/json',
    'x-cortex-provider-auth': '1',
    host: '127.0.0.1:3210',
    origin: 'http://127.0.0.1:3210',
    'sec-fetch-site': 'same-origin',
  };
  const untrusted = await route.PUT(new Request('http://127.0.0.1:3210/api/provider-auth/codex', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: routeKey }),
  }), { params: Promise.resolve({ provider: 'codex' }) });
  assert.equal(untrusted.status, 403);
  const savedResponse = await route.PUT(new Request('http://127.0.0.1:3210/api/provider-auth/codex', {
    method: 'PUT', headers: trustedHeaders, body: JSON.stringify({ apiKey: routeKey }),
  }), { params: Promise.resolve({ provider: 'codex' }) });
  assert.equal(savedResponse.status, 200);
  const savedText = await savedResponse.text();
  assert.ok(!savedText.includes(routeKey), 'route response must never return the input key');
  assert.match(savedResponse.headers.get('cache-control') || '', /no-store/);
  const oversized = await route.PUT(new Request('http://127.0.0.1:3210/api/provider-auth/codex', {
    method: 'PUT', headers: trustedHeaders, body: JSON.stringify({ apiKey: 'x'.repeat(9_000) }),
  }), { params: Promise.resolve({ provider: 'codex' }) });
  assert.equal(oversized.status, 413);
  const deletedResponse = await route.DELETE(new Request('http://127.0.0.1:3210/api/provider-auth/codex', {
    method: 'DELETE', headers: trustedHeaders,
  }), { params: Promise.resolve({ provider: 'codex' }) });
  assert.equal(deletedResponse.status, 200);

  console.log('Provider API-key verification passed: private storage, redacted bounded route, mode switching, environment precedence, and Claude helper isolation.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
