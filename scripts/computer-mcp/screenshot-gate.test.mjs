import assert from 'node:assert/strict';
import test from 'node:test';

import { createScreenshotGate, screenshotKey } from './screenshot-gate.mjs';

const bytes = (text) => new TextEncoder().encode(text);

test('first sighting of a key reports changed', () => {
  const gate = createScreenshotGate();
  assert.equal(gate.check('main:full', bytes('a')).changed, true);
  assert.equal(gate.size, 1);
});

test('identical bytes report unchanged', () => {
  const gate = createScreenshotGate();
  gate.check('main:full', bytes('a'));
  assert.equal(gate.check('main:full', bytes('a')).changed, false);
});

test('different bytes report changed', () => {
  const gate = createScreenshotGate();
  gate.check('main:full', bytes('a'));
  assert.equal(gate.check('main:full', bytes('b')).changed, true);
});

test('keys isolate displays and regions', () => {
  const gate = createScreenshotGate();
  gate.check('main:full', bytes('a'));
  assert.equal(gate.check('second:full', bytes('a')).changed, true);
  assert.equal(gate.check('main:full', bytes('a')).changed, false);
});

test('key builder defaults display and region', () => {
  assert.equal(screenshotKey({}), 'main:full');
  assert.equal(screenshotKey({ display: 2, region: '0,0,100,100' }), '2:0,0,100,100');
});

test('cache stays bounded and keeps newest', () => {
  const gate = createScreenshotGate({ maxEntries: 2 });
  gate.check('a', bytes('1'));
  gate.check('b', bytes('2'));
  gate.check('c', bytes('3'));
  assert.equal(gate.size, 2);
  assert.equal(gate.check('c', bytes('3')).changed, false);
  assert.equal(gate.check('b', bytes('2')).changed, false);
});

test('reset forgets every key', () => {
  const gate = createScreenshotGate();
  gate.check('main:full', bytes('a'));
  gate.reset();
  assert.equal(gate.size, 0);
  assert.equal(gate.check('main:full', bytes('a')).changed, true);
});
