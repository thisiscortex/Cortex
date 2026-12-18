import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexRealtimeClient } from './codex-realtime-client';

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function stubGetUserMedia(error: Error) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => Promise.reject(error) } },
  });
}

async function startError() {
  return CodexRealtimeClient.create({ sessionId: 's', provider: 'codex' } as never, {} as never)
    .then(() => null, (error: unknown) => error as Error & { code?: string });
}

afterEach(() => {
  if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
});

describe('realtime microphone capture errors', () => {
  test('a refused microphone is tagged so voice does not fall back to local', async () => {
    stubGetUserMedia(new DOMException('Permission denied', 'NotAllowedError'));
    const error = await startError();
    assert.equal(error?.code, 'microphone_unavailable');
    assert.match(error?.message ?? '', /System Settings/);
  });

  test('a busy microphone is tagged with a connect-a-microphone message', async () => {
    stubGetUserMedia(new DOMException('in use', 'NotReadableError'));
    const error = await startError();
    assert.equal(error?.code, 'microphone_unavailable');
    assert.match(error?.message ?? '', /could not be opened/);
  });

  test('other errors pass through untouched', async () => {
    stubGetUserMedia(new DOMException('cancelled', 'AbortError'));
    const error = await startError();
    assert.notEqual(error?.code, 'microphone_unavailable');
    assert.equal(error?.name, 'AbortError');
  });
});
