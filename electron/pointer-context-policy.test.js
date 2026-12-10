'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MARK_TTL_MS,
  MARK_BEFORE_TURN_MS,
  MARK_AFTER_TURN_MS,
  SPEECH_POINT_TTL_MS,
  PointerContextError,
  validateMarkRequest,
  validateResolveRequest,
  chooseMarkPoint,
  createMarkStore,
  sameBounds,
  translatePoint,
  cursorMoved,
  isHollowElement,
  windowIdFromMediaSourceId,
} = require('./pointer-context-policy');

test('mark requests are validated strictly', () => {
  assert.deepEqual(validateMarkRequest({}), { source: 'enter', cursorOverComposer: false });
  assert.deepEqual(validateMarkRequest({ source: 'voice', cursorOverComposer: true }), { source: 'voice', cursorOverComposer: true });
  for (const bad of [null, [], 'x', { source: 'click' }, { cursorOverComposer: 'yes' }]) {
    assert.throws(() => validateMarkRequest(bad), (error) => error instanceof PointerContextError && error.code === 'invalid_request' && error.status === 400);
  }
});

test('resolve requests name the turn start and default to a window image', () => {
  assert.deepEqual(validateResolveRequest({ turnStartedAt: 5 }), { turnStartedAt: 5, fresh: false, includeWindowImage: true });
  assert.deepEqual(validateResolveRequest({ turnStartedAt: 5, fresh: true, includeWindowImage: false }), { turnStartedAt: 5, fresh: true, includeWindowImage: false });
  assert.throws(() => validateResolveRequest({ turnStartedAt: 5, fresh: 1 }), PointerContextError);
  for (const turnStartedAt of [undefined, 0, -1, 1.5, '5']) assert.throws(() => validateResolveRequest({ turnStartedAt }), PointerContextError);
});

test('send-time point is skipped over the composer', () => {
  assert.deepEqual(chooseMarkPoint({ source: 'enter', cursorOverComposer: true, cursorPoint: { x: 1, y: 2 }, now: 0 }), { point: null, skipped: 'composer' });
  assert.deepEqual(chooseMarkPoint({ source: 'enter', cursorOverComposer: false, cursorPoint: { x: 1, y: 2 }, now: 0 }), { point: { x: 1, y: 2 }, skipped: null });
  assert.deepEqual(chooseMarkPoint({ source: 'enter', cursorPoint: { x: NaN, y: 2 }, now: 0 }), { point: null, skipped: 'no_cursor' });
});

test('a voice mark uses the recent speech-start point, even over the composer', () => {
  const speechStart = { point: { x: 50, y: 60 }, t: 1000 };
  assert.deepEqual(chooseMarkPoint({ source: 'voice', cursorOverComposer: true, cursorPoint: { x: 1, y: 1 }, speechStart, now: 5000 }).point, { x: 50, y: 60 });
  // Stale speech start falls back to the send-time cursor and its composer check.
  const stale = chooseMarkPoint({ source: 'voice', cursorOverComposer: false, cursorPoint: { x: 1, y: 1 }, speechStart, now: 1000 + SPEECH_POINT_TTL_MS + 1 });
  assert.deepEqual(stale.point, { x: 1, y: 1 });
  // An enter mark never uses the speech point.
  assert.deepEqual(chooseMarkPoint({ source: 'enter', cursorPoint: { x: 1, y: 1 }, speechStart, now: 1001 }).point, { x: 1, y: 1 });
});

test('marks are matched to the turn they were recorded for', () => {
  let clock = 100_000;
  const store = createMarkStore({ maxMarks: 3, now: () => clock });
  store.add({ t: 50_000, id: 'old' });
  store.add({ t: 99_000, id: 'a' });   // sent at 99.0 s, turn A starts at 99.5 s
  store.add({ t: 99_800, id: 'b' });   // a second session sent at 99.8 s
  assert.equal(store.forTurn(99_500).mark.id, 'b', 'within the slack after a turn start, the newest mark wins');
  assert.equal(store.forTurn(97_000).mark.id, 'a');
  assert.equal(store.forTurn(99_800 + MARK_BEFORE_TURN_MS + 1).mark, null, 'too late after every mark');
  assert.equal(store.forTurn(10_000).mark, null, 'too early for any mark');
  assert.equal(store.forTurn(50_000 - MARK_AFTER_TURN_MS).mark.id, 'old');
  store.add({ t: 99_900, id: 'c' });
  assert.equal(store.size, 3, 'bounded');
  assert.equal(store.forTurn(50_000).mark, null, 'the oldest was evicted');
  clock = 99_000 + MARK_TTL_MS + 1;
  assert.deepEqual(store.forTurn(99_000), { mark: null, expired: true });
  assert.equal(store.size, 2);
  store.clear();
  assert.equal(store.size, 0);
});

test('geometry: bounds, translation and cursor movement', () => {
  const a = { x: 10, y: 10, width: 100, height: 50 };
  assert.equal(sameBounds(a, { ...a, x: 10.5 }), true);
  assert.equal(sameBounds(a, { ...a, width: 120 }), false);
  assert.equal(sameBounds(a, null), false);
  assert.deepEqual(translatePoint({ x: 30, y: 20 }, a, { ...a, x: 110, y: 210 }), { x: 130, y: 220 });
  assert.deepEqual(translatePoint({ x: 100, y: 55 }, a, { x: 0, y: 0, width: 40, height: 20 }), { x: 40, y: 20 });
  assert.equal(cursorMoved({ x: 0, y: 0 }, { x: 2, y: 2 }), false);
  assert.equal(cursorMoved({ x: 0, y: 0 }, { x: 4, y: 0 }), true);
});

test('hollow elements are containers without readable text', () => {
  assert.equal(isHollowElement(null), true);
  assert.equal(isHollowElement({ role: 'AXScrollArea', siblings: [] }), true);
  assert.equal(isHollowElement({ role: 'AXScrollArea', siblings: [{ role: 'AXGroup', text: 'hi' }] }), false);
  assert.equal(isHollowElement({ role: 'AXButton', title: 'Local CLI' }), false);
  assert.equal(isHollowElement({ role: 'AXImage' }), false);
});

test('window ids come from Electron media source ids', () => {
  assert.equal(windowIdFromMediaSourceId('window:4553:0'), 4553);
  assert.equal(windowIdFromMediaSourceId('screen:1:0'), null);
  assert.equal(windowIdFromMediaSourceId('window:0:0'), null);
  assert.equal(windowIdFromMediaSourceId(undefined), null);
});
