'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  buildChatHudUrl,
  parseChatHudUrl,
  isSameOriginAsApp,
  isSameProvider,
} = require('./chat-hud-url');

test('buildChatHudUrl encodes identity with no other data', () => {
  const url = buildChatHudUrl('http://localhost:3100/', { provider: 'codex', slug: 'my-project', sessionId: 'sess-1' });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('cortexWindow'), 'chat-hud');
  assert.equal(parsed.searchParams.get('provider'), 'codex');
  assert.equal(parsed.searchParams.get('slug'), 'my-project');
  assert.equal(parsed.searchParams.get('sessionId'), 'sess-1');
  // No fourth identity-adjacent param should sneak in (cwd, prompt, token, etc.).
  assert.deepEqual([...parsed.searchParams.keys()].sort(), ['cortexWindow', 'provider', 'sessionId', 'slug']);
});

test('buildChatHudUrl rejects a non-canonical provider', () => {
  assert.throws(() => buildChatHudUrl('http://localhost:3100/', { provider: 'gpt-web', slug: 'a', sessionId: 'b' }));
});

test('draft target round-trips with no fake persisted identity', () => {
  const url = buildChatHudUrl('http://localhost:3100/', { provider: 'codex', draft: true });
  const parsed = new URL(url);
  assert.deepEqual([...parsed.searchParams.keys()].sort(), ['cortexWindow', 'draft', 'provider']);
  assert.equal(parsed.searchParams.get('slug'), null);
  assert.equal(parsed.searchParams.get('sessionId'), null);
  assert.deepEqual(parseChatHudUrl(url), { provider: 'codex', draft: true });
});

test('buildChatHudUrl rejects empty or oversized identity fields', () => {
  assert.throws(() => buildChatHudUrl('http://localhost:3100/', { provider: 'claude', slug: '', sessionId: 'b' }));
  assert.throws(() => buildChatHudUrl('http://localhost:3100/', { provider: 'claude', slug: 'a'.repeat(600), sessionId: 'b' }));
});

test('parseChatHudUrl round-trips a built URL', () => {
  const url = buildChatHudUrl('http://localhost:3100/', { provider: 'grok', slug: 'proj', sessionId: 'sess-9' });
  assert.deepEqual(parseChatHudUrl(url), { provider: 'grok', slug: 'proj', sessionId: 'sess-9' });
});

test('parseChatHudUrl returns null for a non-chat-hud URL, malformed URL, or missing fields', () => {
  assert.equal(parseChatHudUrl('http://localhost:3100/?cortexWindow=other'), null);
  assert.equal(parseChatHudUrl('not a url'), null);
  assert.equal(parseChatHudUrl('http://localhost:3100/?cortexWindow=chat-hud&provider=codex'), null);
});

test('isSameOriginAsApp compares dev and packaged origins correctly', () => {
  assert.equal(isSameOriginAsApp('http://localhost:3100/', 'http://localhost:3100/?x=1'), true);
  assert.equal(isSameOriginAsApp('http://localhost:3100/', 'http://localhost:3101/'), false);
  assert.equal(isSameOriginAsApp('http://localhost:3100/', 'https://evil.example.com/'), false);
  assert.equal(isSameOriginAsApp('http://localhost:3100/', 'not a url'), false);
});

test('isSameProvider distinguishes retarget-in-place from a provider switch', () => {
  assert.equal(isSameProvider({ provider: 'codex' }, { provider: 'codex' }), true);
  assert.equal(isSameProvider({ provider: 'codex' }, { provider: 'claude' }), false);
  assert.equal(isSameProvider(null, { provider: 'claude' }), false);
});

test('the Jarvis HUD has its own URL with no provider or session', () => {
  const url = buildChatHudUrl('http://localhost:3100/', { jarvis: true });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('cortexWindow'), 'chat-hud');
  assert.equal(parsed.searchParams.get('mode'), 'jarvis');
  assert.equal(parsed.searchParams.has('provider'), false);
  assert.deepEqual(parseChatHudUrl(url), { jarvis: true });
  assert.equal(isSameProvider({ jarvis: true }, { jarvis: true }), false);
});
