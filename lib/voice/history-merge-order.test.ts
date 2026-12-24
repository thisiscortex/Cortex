// @ts-expect-error bun:test is provided by the runner, not by the project types.
import { expect, test } from 'bun:test';
import { placeSpeechAfterCall } from './history-merge';
import type { VoiceTurn } from './realtime-ui';

const turn = (text: string, order: number, archiveTimestamp?: number): VoiceTurn =>
  ({ callId: -1, seq: Math.abs(order) % 100, order, role: 'user', text, status: 'final', archiveTimestamp });

test('speech saved after the call ended sorts below that call, older speech stays above', () => {
  const placed = placeSpeechAfterCall([turn('earlier', -999_999, 1), turn('jarvis live', -999_998, 200)], [turn('turn on Jarvis Live', 3)], 100);

  expect([...placed].sort((a, b) => a.order - b.order).map(item => item.text)).toEqual(['earlier', 'turn on Jarvis Live', 'jarvis live']);
});
