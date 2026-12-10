'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildChatPopupUrl, parseChatPopupUrl } = require('./chat-popup-url');

const APP_URL = 'http://localhost:3100/';
const TARGET = { provider: 'codex', slug: 'project-a', sessionId: 'session-a' };

test('chat popup URLs contain only a durable canonical target', () => {
  const url = buildChatPopupUrl(`${APP_URL}?stale=value`, TARGET);
  const parsed = new URL(url);
  assert.deepEqual(parseChatPopupUrl(url), TARGET);
  assert.deepEqual([...parsed.searchParams.keys()].sort(), ['cortexWindow', 'provider', 'sessionId', 'slug']);
  assert.equal(parsed.searchParams.get('cwd'), null);
});

test('chat popup URL parsing rejects drafts, invalid providers, and unbounded identity', () => {
  assert.equal(parseChatPopupUrl(`${APP_URL}?cortexWindow=chat-popup&provider=codex&slug=&sessionId=x`), null);
  assert.equal(parseChatPopupUrl(`${APP_URL}?cortexWindow=chat-popup&provider=foreign&slug=x&sessionId=y`), null);
  assert.equal(parseChatPopupUrl(`${APP_URL}?cortexWindow=chat-popup&provider=codex&slug=x&sessionId=${'y'.repeat(513)}`), null);
  assert.throws(() => buildChatPopupUrl(APP_URL, { provider: 'codex', slug: 'x', sessionId: '' }));
});
