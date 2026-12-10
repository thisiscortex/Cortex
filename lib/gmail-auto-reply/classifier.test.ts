// @ts-expect-error Bun supplies this module only to the fixture runner.
import { expect, test } from 'bun:test';
import { AiTraderInferenceError } from '../ai-trader-inference/errors';
import { classifierFailure } from './classifier';
import { GmailAutoReplyError } from './worker';

const code = (failure: unknown) => (failure as { code?: string }).code;

test('a signed-out or missing provider gets a code the card can explain', () => {
  expect(code(classifierFailure(new AiTraderInferenceError('signed_out', 'x')))).toBe('provider_signed_out');
  expect(code(classifierFailure(new AiTraderInferenceError('missing', 'x')))).toBe('provider_signed_out');
});

test('timeouts, quota and other provider errors map to their own codes', () => {
  expect(code(classifierFailure(new AiTraderInferenceError('timeout', 'x')))).toBe('provider_timeout');
  expect(code(classifierFailure(new AiTraderInferenceError('quota_exhausted', 'x')))).toBe('provider_quota');
  expect(code(classifierFailure(new AiTraderInferenceError('provider_error', 'x')))).toBe('provider_failed');
  expect(classifierFailure(new AiTraderInferenceError('provider_error', 'x'))).toBeInstanceOf(GmailAutoReplyError);
});

test('a cancellation and unrelated errors are left untouched', () => {
  const cancelled = new AiTraderInferenceError('cancelled', 'x');
  const other = new Error('boom');
  expect(classifierFailure(cancelled)).toBe(cancelled);
  expect(classifierFailure(other)).toBe(other);
});
