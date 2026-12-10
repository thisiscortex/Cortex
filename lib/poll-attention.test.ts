import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { attentionPollDelay, HIDDEN_POLL_MS, MIN_UNFOCUSED_POLL_MS } from './poll-attention';

const original = (globalThis as { document?: unknown }).document;

function withDocument(visibilityState: 'visible' | 'hidden', focused: boolean) {
  (globalThis as { document?: unknown }).document = { visibilityState, hasFocus: () => focused };
}

describe('attentionPollDelay', () => {
  afterEach(() => { (globalThis as { document?: unknown }).document = original; });

  test('keeps the base cadence while the window is focused', () => {
    withDocument('visible', true);
    assert.equal(attentionPollDelay(1_000), 1_000);
  });

  test('stretches a visible but unfocused window to 3x, at least 3 s', () => {
    withDocument('visible', false);
    assert.equal(attentionPollDelay(1_000), MIN_UNFOCUSED_POLL_MS);
    assert.equal(attentionPollDelay(2_000), 6_000);
    assert.equal(attentionPollDelay(1_000, { unfocusedMs: 2_000 }), 2_000);
  });

  test('slows a hidden window and never polls faster than the base', () => {
    withDocument('hidden', false);
    assert.equal(attentionPollDelay(1_000), HIDDEN_POLL_MS);
    assert.equal(attentionPollDelay(1_000, { hiddenMs: 15_000 }), 15_000);
    assert.equal(attentionPollDelay(60_000, { hiddenMs: 15_000 }), 60_000);
  });

  test('falls back to the base cadence without a document', () => {
    delete (globalThis as { document?: unknown }).document;
    assert.equal(attentionPollDelay(1_000), 1_000);
  });
});
