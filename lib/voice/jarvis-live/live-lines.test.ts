// @ts-expect-error bun:test is provided by the runner, not by the project types.
import { expect, test } from 'bun:test';
import { createLiveLineWriter } from './live-lines';

const returnTo = { provider: 'codex' as const, slug: 'p', sessionId: 's', title: '' };

test('a growing line is written with its latest text, in the order lines began', async () => {
  const written: Array<[string, string]> = [];
  const lines = createLiveLineWriter(async ({ line }) => { written.push([line.id, line.text]); }, 10_000);
  lines.add({ returnTo, line: { id: 'u1', role: 'user', text: 'Can you' } });
  lines.add({ returnTo, line: { id: 'a1', role: 'assistant', text: 'Yes' } });
  lines.add({ returnTo, line: { id: 'u1', role: 'user', text: 'Can you hear me' } });
  await lines.flush();

  expect(written).toEqual([['jarvis-live:u1', 'Can you hear me'], ['jarvis-live:a1', 'Yes']]);
});

test('a line written again keeps the time it was first heard', async () => {
  const times: number[] = [];
  const lines = createLiveLineWriter(async ({ timestamp }) => { times.push(timestamp); }, 10_000);
  lines.add({ returnTo, line: { id: 'a1', role: 'assistant', text: 'Yes' } });
  await lines.flush();
  await new Promise((resolve) => setTimeout(resolve, 5));
  lines.add({ returnTo, line: { id: 'a1', role: 'assistant', text: 'Yes, I can.' } });
  await lines.flush();

  expect(times[1]).toBe(times[0]);
});
