import test from 'node:test';
import assert from 'node:assert/strict';
import { patchRecordingStep } from './recording-patch.mjs';

function fixture() {
  return {
    name: 'demo',
    steps: [
      { tool: 'click', args: { x: 10, y: 20 } },
      { tool: 'type_text', args: { text: 'hi' } },
    ],
  };
}

test('merges args into the numbered step and stamps edited provenance', () => {
  const out = patchRecordingStep(fixture(), 2, { args: { text: 'hello' }, note: 'fix greeting' });
  assert.equal(out.steps[1].args.text, 'hello');
  assert.equal(out.steps[1].tool, 'type_text');
  assert.equal(typeof out.steps[1].edited.at, 'string');
  assert.equal(out.steps[1].edited.note, 'fix greeting');
});

test('does not mutate the input recording and leaves other steps untouched', () => {
  const rec = fixture();
  const before = JSON.stringify(rec);
  const out = patchRecordingStep(rec, 1, { args: { x: 99 } });
  assert.equal(JSON.stringify(rec), before);
  assert.equal(out.steps[1].tool, 'type_text');
  assert.deepEqual(out.steps[1].args, { text: 'hi' });
});

test('rejects out-of-range steps and empty patches', () => {
  assert.throws(() => patchRecordingStep(fixture(), 0, { args: {} }), /out of range/);
  assert.throws(() => patchRecordingStep(fixture(), 3, { args: {} }), /out of range/);
  assert.throws(() => patchRecordingStep(fixture(), 1, {}), /at least one/);
  assert.throws(() => patchRecordingStep(fixture(), 1, { args: [1] }), /must be an object/);
});
