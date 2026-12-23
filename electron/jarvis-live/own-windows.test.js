'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOwnWindows } = require('./own-windows');
const { movesScreens } = require('./screens');
const { createJarvisHudWindow, DOT } = require('../jarvis-hud-window');

test('window tools drive the HUD and Cortex, and say so when the HUD is gone', async () => {
  const seen = [];
  let open = true;
  const run = createOwnWindows({
    hud: () => ({ setJarvisCollapsed: (value) => (seen.push(['collapsed', value]), open), raiseJarvis: () => (seen.push(['raise']), open) }),
    showCortex: async () => { seen.push(['cortex']); return { setFullScreen: (on) => seen.push(['full', on]) }; },
  });
  await run('hide_hud');
  await run('show_hud');
  await run('bring_hud_to_front');
  await run('show_cortex');
  await run('cortex_full_screen');
  await run('cortex_exit_full_screen');
  assert.deepEqual(seen, [['collapsed', true], ['collapsed', false], ['raise'], ['raise'], ['cortex'], ['cortex'], ['full', true], ['cortex'], ['full', false]]);
  open = false;
  await assert.rejects(run('hide_hud'), /not open/);
});

const fakeHud = (duration) => {
  const state = { bounds: { x: 100, y: 200, width: 420, height: 300 }, sent: [], minimum: null };
  const win = {
    getBounds: () => state.bounds,
    setBounds: (next) => { state.bounds = next; },
    setMinimumSize: (...size) => { state.minimum = size; },
    webContents: { send: (...message) => state.sent.push(message) },
  };
  state.hud = createJarvisHudWindow({
    duration,
    minBounds: { minWidth: 320, minHeight: 200 },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 25, width: 1920, height: 1000 } }) },
    getWindow: () => win,
  });
  return state;
};

test('the HUD folds into a dot in the bottom left corner and opens back where it was', () => {
  const state = fakeHud(0);
  state.hud.setCollapsed(true);
  assert.deepEqual(state.bounds, { x: 8, y: 1025 - DOT - 8, width: DOT, height: DOT });
  assert.deepEqual(state.minimum, [DOT, DOT]);
  assert.equal(state.hud.isCollapsed(), true);
  state.hud.setCollapsed(false);
  assert.deepEqual(state.bounds, { x: 100, y: 200, width: 420, height: 300 });
  assert.deepEqual(state.minimum, [320, 200]);
  assert.equal(state.hud.isCollapsed(), false);
  assert.deepEqual(state.sent, [['chat-hud:collapsed', true], ['chat-hud:collapsed', false]]);
});

test('folding and opening glide, and folding again on the way keeps the old place', async () => {
  const state = fakeHud(64);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  state.hud.setCollapsed(true);
  assert.equal(state.bounds.width, 420); // not there in one jump
  await settle();
  assert.equal(state.bounds.width, DOT);
  state.hud.setCollapsed(false);
  state.hud.setCollapsed(true);
  await settle();
  state.hud.setCollapsed(false);
  await settle();
  assert.deepEqual(state.bounds, { x: 100, y: 200, width: 420, height: 300 });
});

test('a call ends when the screens move, not when only the work area does', () => {
  assert.equal(movesScreens(['workArea']), false);
  assert.equal(movesScreens([]), false);
  for (const metric of ['bounds', 'scaleFactor', 'rotation']) assert.equal(movesScreens(['workArea', metric]), true);
});
