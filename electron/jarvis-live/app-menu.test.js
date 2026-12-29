'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAppMenu, createMenuOpener } = require('./app-menu');

function menu(pressed) {
  const item = (label, extra = {}) => ({ label, visible: true, enabled: true, click: () => pressed.push(label), ...extra });
  return { items: [
    item('Cortex', { submenu: { items: [
      item('About Cortex'), item('Check for Updates…', { id: 'check-updates' }), item('Quit Cortex', { role: 'quit' }),
    ] } }),
    item('View', { submenu: { items: [item('Chat HUD', { id: 'chat-hud-toggle' }), item('Terminal')] } }),
  ] };
}

test('lists menu items without the ones kept for the user', async () => {
  const run = createAppMenu({ getMenu: () => menu([]) });
  const { text } = await run({});
  assert.match(text, /Cortex > About Cortex/);
  assert.match(text, /View > Terminal/);
  assert.doesNotMatch(text, /Quit|Chat HUD/);
});

test('presses an item by name and answers Check for Updates in words', async () => {
  const pressed = [];
  const run = createAppMenu({ getMenu: () => menu(pressed), runners: { 'check-updates': async (install) => `up to date ${install}` } });
  await run({ item: 'about cortex' });
  assert.deepEqual(pressed, ['About Cortex']);
  assert.equal((await run({ item: 'Check for Updates' })).text, 'up to date false');
  await assert.rejects(run({ item: 'Quit Cortex' }), /No menu item/);
});

test('a menu name opens that menu on screen and keeps it open until it is closed', async () => {
  const pressed = [];
  const calls = [];
  const perform = async (tool, args) => {
    calls.push([tool, args]);
    return { windows: [{ pid: 7, window_id: 1, bounds: { width: 10, height: 10 } }, { pid: 7, window_id: 2, bounds: { width: 90, height: 90 } }] };
  };
  const opener = createMenuOpener({ perform, pid: 7 });
  const run = createAppMenu({ getMenu: () => menu(pressed), opener });
  const { text } = await run({ item: 'view' });
  assert.match(text, /View > Terminal/);
  assert.deepEqual(calls.slice(1), [['invoke_menu', { pid: 7, window_id: 2, path: ['View'] }]]);
  assert.equal((await run({ close: true })).text, 'Closed the menu.');
  assert.deepEqual(calls.at(-1), ['press_key', { key: 'escape' }]);
  assert.equal((await run({ close: true })).text, 'No menu was open.');
  assert.deepEqual(pressed, []);
});

test('a menu the user dismissed gets no stray Escape', async () => {
  const calls = [];
  let dismiss;
  const opener = createMenuOpener({ pid: 7, perform: async (tool) => { calls.push(tool); return { windows: [{ pid: 7, window_id: 1, bounds: { width: 1, height: 1 } }] }; } });
  await opener.open('View', { once: (_name, listener) => { dismiss = listener; } });
  dismiss();
  assert.equal(await opener.close(), false);
  assert.deepEqual(calls, ['list_windows', 'invoke_menu']);
});
