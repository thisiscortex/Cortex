'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDesktopOverlayArbitration } = require('./desktop-overlay-arbitration');

function controller(name, decision, log) {
  return {
    async prepareCapture() { log.push(`${name}:hide`); return { hidden: true }; },
    async restoreCapture() { log.push(`${name}:show`); return { restored: true }; },
    async beginClickArbitration() { log.push(`${name}:begin`); return decision; },
    async endClickArbitration() { log.push(`${name}:end`); },
  };
}

test('capture brackets every overlay and restores in reverse order', async () => {
  const log = [];
  const arbitration = createDesktopOverlayArbitration(() => [
    controller('hud', { action: 'pass' }, log),
    controller('pet', { action: 'pass' }, log),
  ]);
  assert.deepEqual(await arbitration.prepareCapture(), { hidden: true });
  assert.deepEqual(await arbitration.restoreCapture(), { restored: true });
  assert.deepEqual(log, ['hud:hide', 'pet:hide', 'pet:show', 'hud:show']);
});

test('a later collision failure restores overlays already moved clear', async () => {
  const log = [];
  const arbitration = createDesktopOverlayArbitration(() => [
    controller('hud', { action: 'moved' }, log),
    controller('pet', { action: 'fail', reason: 'desktop_pet_collision_unclearable' }, log),
  ]);
  assert.deepEqual(await arbitration.beginClickArbitration({ x: 5, y: 5 }), {
    action: 'fail',
    reason: 'desktop_pet_collision_unclearable',
  });
  assert.deepEqual(log, ['hud:begin', 'pet:begin', 'hud:end']);
});

test('successful coordinate arbitration restores each moved overlay', async () => {
  const log = [];
  const arbitration = createDesktopOverlayArbitration(() => [
    controller('hud', { action: 'moved' }, log),
    controller('pet', { action: 'moved' }, log),
  ]);
  assert.deepEqual(await arbitration.beginClickArbitration({ x: 5, y: 5 }), { action: 'moved' });
  await arbitration.endClickArbitration();
  assert.deepEqual(log, ['hud:begin', 'pet:begin', 'pet:end', 'hud:end']);
});
