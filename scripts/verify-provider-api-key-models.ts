import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-provider-key-models-'));
process.env.CORTEX_DATA_DIR = root;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
const realFetch = globalThis.fetch;
const requests: Array<{ url: string; authorization: string; version: string }> = [];

try {
  const auth = await import('../lib/provider-auth');
  const fixtureKey = 'sk-ant-model-catalog-fixture';
  auth.saveProviderApiKey('claude', fixtureKey);
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    requests.push({
      url,
      authorization: headers.get('authorization') || '',
      version: headers.get('anthropic-version') || '',
    });
    return new Response(JSON.stringify({
      data: [{
        type: 'model', id: 'claude-key-allowed', display_name: 'Claude Key Allowed',
        lifecycle: 'active', max_input_tokens: 321_000,
        capabilities: { effort: {
          supported: true,
          low: { supported: true }, medium: { supported: false }, high: { supported: true },
          xhigh: { supported: false }, max: { supported: false },
        } },
      }],
      has_more: false,
      first_id: 'claude-key-allowed',
      last_id: 'claude-key-allowed',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const models = await import('../lib/agent-models');
  const catalog = await models.getAgentModelCatalog('claude');
  assert.deepEqual(catalog.models.map((model) => model.value), ['claude-key-allowed']);
  assert.deepEqual(catalog.models[0].reasoningLevels, ['low', 'high']);
  assert.equal(catalog.models[0].contextWindow, 321_000);
  assert.equal(catalog.activeModel, 'claude-key-allowed');
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models\?/);
  assert.equal(requests[0].authorization, `Bearer ${fixtureKey}`);
  assert.equal(requests[0].version, '2026-10-21');
  assert(!catalog.models.some((model) => model.value === 'sonnet' || model.value === 'haiku'), 'API-key catalog must not merge subscription aliases');

  models.invalidateAgentModelCatalog('claude');
  globalThis.fetch = (async () => new Response('{}', { status: 403 })) as typeof fetch;
  const rejected = await models.getAgentModelCatalog('claude');
  assert.equal(rejected.models.length, 0, 'a rejected API-key catalog must fail closed without curated fallback rows');
  assert.equal(rejected.source, 'fallback');
  assert.match(rejected.error || '', /HTTP 403/);

  console.log('Provider API-key model catalog verification passed: key-scoped live rows, capabilities, fixed endpoint, and fail-closed fallback.');
} finally {
  globalThis.fetch = realFetch;
  fs.rmSync(root, { recursive: true, force: true });
}
