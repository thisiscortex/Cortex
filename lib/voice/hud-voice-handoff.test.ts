import assert from 'node:assert/strict';
import test from 'node:test';
import { takeHudVoiceHandoff, writeHudVoiceHandoff } from './hud-voice-handoff';

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  } as Storage;
}

test('the matching conversation takes a fresh note exactly once', () => {
  const storage = memory();
  writeHudVoiceHandoff({ provider: 'codex', sessionId: 'a', dive: true }, storage, 1000);
  assert.equal(takeHudVoiceHandoff({ provider: 'codex', sessionId: 'b' }, storage, 2000), null);
  assert.equal(takeHudVoiceHandoff({ provider: 'codex', sessionId: 'a' }, storage, 2000)?.dive, true);
  assert.equal(takeHudVoiceHandoff({ provider: 'codex', sessionId: 'a' }, storage, 2000), null);
});

test('a stale note never opens a microphone', () => {
  const storage = memory();
  writeHudVoiceHandoff({ provider: 'codex', sessionId: null, dive: false }, storage, 1000);
  assert.equal(takeHudVoiceHandoff({ provider: 'codex', sessionId: null }, storage, 60_000), null);
});
