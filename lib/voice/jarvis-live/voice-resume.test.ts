// @ts-expect-error Bun provides this module in the test runner.
import { expect, test } from 'bun:test';
import { requestVoiceResume, takeVoiceResume, voiceResumePrompt } from './voice-resume';

globalThis.window ??= new EventTarget() as unknown as Window & typeof globalThis;

test('the prompt keeps the newest part of a long conversation within the append limit', () => {
  const messages = Array.from({ length: 50 }, (_, index) => ({ role: 'user' as const, text: `tin nhắn ${index} ${'ệ'.repeat(200)}` }));
  const prompt = voiceResumePrompt(messages);
  expect(prompt).toContain('tin nhắn 49');
  expect(prompt).not.toContain('tin nhắn 0 ');
  expect(new TextEncoder().encode(prompt).length).toBeLessThan(8 * 1024);
});

test('the prompt lists the latest actions and still fits', () => {
  const actions = Array.from({ length: 200 }, (_, index) => `14:00:00 click at ${index},1 - ok`);
  const messages = [{ role: 'user' as const, text: 'ệ'.repeat(5_000) }, { role: 'assistant' as const, text: 'ệ'.repeat(5_000) }, { role: 'user' as const, text: 'ệ'.repeat(5_000) }];
  const prompt = voiceResumePrompt(messages, actions);
  expect(prompt).toContain('click at 199,1');
  expect(prompt).not.toContain('click at 0,1 ');
  expect(new TextEncoder().encode(prompt).length).toBeLessThan(8 * 1024);
});

test('only the chat that opened Jarvis Live takes the request, once', () => {
  requestVoiceResume({ sessionId: 'a', prompt: 'p' });
  expect(takeVoiceResume('b')).toBeNull();
  expect(takeVoiceResume('a')?.prompt).toBe('p');
  expect(takeVoiceResume('a')).toBeNull();
});
