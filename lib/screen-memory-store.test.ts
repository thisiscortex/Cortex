// @ts-expect-error Bun provides this module in the test runner.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ScreenMemoryStore, redactSecrets } from './screen-memory-store';

describe('redactSecrets', () => {
  test('scrubs credential assignments', () => {
    expect(redactSecrets('login password: hunter2!')).toBe('login [redacted]');
    expect(redactSecrets('api_key=AKIA-EXAMPLE-123')).toBe('[redacted]');
  });

  test('scrubs token shapes and card runs', () => {
    expect(redactSecrets('token sk-abcdefghijklmnop ok')).toBe('token [redacted] ok');
    expect(redactSecrets('card 4111 1111 1111 1111 here')).toBe('card [redacted] here');
    expect(redactSecrets('invite code ABC-123 is fine')).toBe('invite code ABC-123 is fine');
  });

  test('keeps ordinary text intact', () => {
    expect(redactSecrets('Mở TextEdit và gõ xin chào')).toBe('Mở TextEdit và gõ xin chào');
  });
});

describe('ScreenMemoryStore', () => {
  let dir: string;
  let store: ScreenMemoryStore;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-memory-'));
    store = ScreenMemoryStore.open(dir);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('records and recalls frames by text', () => {
    const id = store.record({ app: 'TextEdit', windowTitle: 'notes', text: 'xin chào Việt Nam' });
    expect(id).toBeGreaterThan(0);
    const hits = store.search({ text: 'chào' });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ app: 'TextEdit', windowTitle: 'notes', text: 'xin chào Việt Nam' });
  });

  test('recorded text is redacted at rest', () => {
    store.record({ app: 'Mail', text: 'password: hunter2!' });
    expect(store.search({})[0]?.text).toBe('[redacted]');
  });

  test('filters by app and time window', () => {
    const now = Date.now();
    store.record({ app: 'Chrome', text: 'news today', capturedAt: now - 1000 });
    store.record({ app: 'Mail', text: 'news today', capturedAt: now });
    expect(store.search({ app: 'Mail' })).toHaveLength(1);
    expect(store.search({ since: now })).toHaveLength(1);
    expect(store.search({ text: 'news', limit: 1 })).toHaveLength(1);
  });

  test('thumbnails round-trip encrypted', () => {
    const pixels = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const id = store.record({ app: 'Preview', text: 'photo', thumbnail: pixels });
    const back = store.thumbnail(id);
    expect(back).not.toBeNull();
    expect(Array.from(back ?? [])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(store.thumbnail(id + 999)).toBeNull();
  });

  test('key file is owner-only and reused across opens', () => {
    const keyPath = path.join(dir, 'screen-memory.key');
    expect(fs.statSync(keyPath).mode & 0o777).toBe(0o600);
    const before = fs.readFileSync(keyPath);
    const reopened = ScreenMemoryStore.open(dir);
    try {
      expect(fs.readFileSync(keyPath).equals(before)).toBe(true);
      const id = store.record({ app: 'A', text: 't', thumbnail: new Uint8Array([9]) });
      const back = reopened.thumbnail(id);
      expect(back).not.toBeNull();
    } finally {
      reopened.close();
    }
  });

  test('prune drops only old frames', () => {
    const now = Date.now();
    store.record({ app: 'Old', text: 'gone', capturedAt: now - 10_000 });
    store.record({ app: 'New', text: 'kept', capturedAt: now });
    expect(store.prune(5_000, now)).toBe(1);
    expect(store.search({}).map((row) => row.app)).toEqual(['New']);
  });
});
