import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSettingsPatch } from '@/lib/session-settings-mcp';
import { applyVoiceComputerSettings, voiceComputerPatch } from './voice-computer-settings';

test('choosing a provider turns computer use on; off stays off', () => {
  assert.deepEqual(voiceComputerPatch('codex', { backend: 'skydive-reverse' }), { computerBackend: 'skydive-reverse', computerControl: true });
  assert.deepEqual(voiceComputerPatch('codex', { enabled: false }), { computerControl: false });
  for (const bad of [{}, null, { backend: 'turbo' }, { enabled: 'yes' }, { enabled: true, permissionMode: 'full' }]) {
    assert.throws(() => voiceComputerPatch('codex', bad));
  }
});

test('the spoken change is saved through the session PATCH route', async () => {
  const seen: Array<{ url: string; body: unknown }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ settings: { computerBackend: 'skydive-reverse' } });
  }) as typeof fetch;
  const session = {
    id: 'v1', slug: '', provider: 'codex' as const, browserBaseUrl: 'http://127.0.0.1:1',
    continuityIdentity: { productId: 'cortex', provider: 'codex' as const, providerHomeKey: 'home', cwd: '/', sessionId: 's1' },
  } as unknown as Parameters<typeof applyVoiceComputerSettings>[0];
  const result = await applyVoiceComputerSettings(session, { backend: 'skydive-reverse' });
  assert.equal(result.status, 'completed');
  assert.deepEqual(seen, [{
    url: 'http://127.0.0.1:1/api/session/draft-voice%3Av1/s1?provider=codex',
    body: { settings: { computerBackend: 'skydive-reverse', computerControl: true } },
  }]);
  const refused = await applyVoiceComputerSettings({ ...session, provider: 'claude' as const }, { backend: 'skydive-reverse' });
  assert.equal(refused.status, 'failed');
  assert.equal(seen.length, 1);
  globalThis.fetch = realFetch;
});

test('an agent may only pick a provider its session can use', () => {
  assert.deepEqual(parseSettingsPatch({ computerBackend: 'deskdive' }, 'claude'), { computerBackend: 'deskdive' });
  assert.throws(() => parseSettingsPatch({ computerBackend: 'skydive-reverse' }, 'claude'), /not available/);
  assert.throws(() => parseSettingsPatch({ computerBackend: 'turbo' }, 'codex'), /must be cua/);
});
