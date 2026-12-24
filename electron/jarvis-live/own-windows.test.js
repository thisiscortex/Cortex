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
    hud: () => ({ moveJarvis: (...to) => (seen.push(['move', ...to]), open), setJarvisCollapsed: (value) => (seen.push(['collapsed', value]), open), raiseJarvis: () => (seen.push(['raise']), open) }),
    showCortex: async () => { seen.push(['cortex']); return { setFullScreen: (on) => seen.push(['full', on]) }; },
  });
  await run('hide_hud');
  await run('show_hud');
  await run('bring_hud_to_front');
  await run('show_cortex');
  await run('cortex_full_screen');
  await run('cortex_exit_full_screen');
  await run('move_hud', { position: 'top_left', screen: 2 });
  assert.deepEqual(seen.pop(), ['move', 'top_left', 2]);
  assert.deepEqual(seen, [['collapsed', true], ['collapsed', false], ['raise'], ['raise'], ['cortex'], ['cortex'], ['full', true], ['cortex'], ['full', false]]);
  open = false;
  await assert.rejects(run('hide_hud'), /not open/);
});

const fakeHud = (duration, displays) => {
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
    screen: {
      getDisplayMatching: () => ({ workArea: { x: 0, y: 25, width: 1920, height: 1000 } }),
      getAllDisplays: () => displays || [],
    },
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

test('the HUD goes where it is sent, and its bar follows to the top edge', () => {
  const state = fakeHud(0, [
    { bounds: { x: 1920, y: 0 }, workArea: { x: 1920, y: 0, width: 1000, height: 800 } },
    { bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 25, width: 1920, height: 1000 } },
  ]);
  assert.equal(state.hud.moveTo('top_right'), true);
  assert.deepEqual(state.bounds, { x: 1500, y: 25, width: 420, height: 300 });
  assert.deepEqual(state.sent.at(-1), ['chat-hud:anchor', 'top']);
  state.hud.moveTo('center', 2); // screens count left to right
  assert.deepEqual(state.bounds, { x: 2210, y: 250, width: 420, height: 300 });
  assert.deepEqual(state.sent.at(-1), ['chat-hud:anchor', 'bottom']);
  assert.equal(state.hud.moveTo('left', 3), false);
  assert.equal(state.hud.moveTo('nowhere'), false);
});

test('a folded HUD takes its dot along and opens in the new place', () => {
  const state = fakeHud(0);
  state.hud.setCollapsed(true);
  state.hud.moveTo('bottom_right');
  assert.deepEqual(state.bounds, { x: 1920 - DOT - 8, y: 1025 - DOT - 8, width: DOT, height: DOT });
  state.hud.setCollapsed(false);
  assert.deepEqual(state.bounds, { x: 1500, y: 725, width: 420, height: 300 });
});

test('a call ends when the screens move, not when only the work area does', () => {
  assert.equal(movesScreens(['workArea']), false);
  assert.equal(movesScreens([]), false);
  for (const metric of ['bounds', 'scaleFactor', 'rotation']) assert.equal(movesScreens(['workArea', metric]), true);
});
