import test from 'node:test';
import assert from 'node:assert/strict';
import { readCacheGet, readCacheSet, readCacheClear, LIST_APPS_TTL_MS } from './cua-read-cache.mjs';

test('fresh entry hits, expired entry misses', () => {
  readCacheClear();
  const now = 1_000_000;
  assert.equal(readCacheGet('list_apps', {}, now), null);
  readCacheSet('list_apps', {}, { items: ['a'] }, LIST_APPS_TTL_MS, now);
  assert.deepEqual(readCacheGet('list_apps', {}, now + 1_000), { items: ['a'] });
  assert.equal(readCacheGet('list_apps', {}, now + LIST_APPS_TTL_MS + 1), null);
});

test('different actions and args do not share entries', () => {
  readCacheClear();
  const now = 2_000_000;
  readCacheSet('list_apps', {}, 'apps', LIST_APPS_TTL_MS, now);
  assert.equal(readCacheGet('list_windows', {}, now), null);
  assert.equal(readCacheGet('list_apps', { extra: 1 }, now), null);
  assert.equal(readCacheGet('list_apps', {}, now), 'apps');
});

test('a miss only costs one fresh enumeration, never a stale target', () => {
  // Documents the contract: cache expiry returns null (not old data), so the
  // caller always falls through to a live driver call.
  readCacheClear();
  const now = 3_000_000;
  readCacheSet('list_apps', {}, 'old', 100, now);
  assert.equal(readCacheGet('list_apps', {}, now + 101), null);
});
