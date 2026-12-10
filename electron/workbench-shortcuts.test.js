'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  WORKBENCH_TAB_SHORTCUTS,
  createWorkbenchWindowMenu,
  resolveWorkbenchCloseTarget,
  validWorkbenchFocusOwner,
} = require('./workbench-shortcuts');

test('Workbench Window menu owns close and ordered tab accelerators', () => {
  const commands = [];
  const menu = createWorkbenchWindowMenu({ platform: 'darwin', onShortcut: (command) => commands.push(command) });
  const close = menu.submenu[0];
  const switcher = menu.submenu.find((item) => item.label === 'Switch Workbench Tab');
  assert.equal(close.accelerator, 'CmdOrCtrl+W');
  assert.deepEqual(switcher.submenu.map((item) => item.accelerator),
    Array.from({ length: 9 }, (_, index) => `CmdOrCtrl+${index + 1}`));
  close.click();
  switcher.submenu[0].click();
  switcher.submenu[8].click();
  assert.deepEqual(commands, [
    { action: 'close' },
    { action: 'activate', index: 0 },
    { action: 'activate', index: 8 },
  ]);
  assert.equal(menu.submenu.at(-1).role, 'front');
});

test('close target prioritizes native page, renderer focus, then confirmation', () => {
  assert.deepEqual(resolveWorkbenchCloseTarget({ nativeOwner: 'session:codex:native', rendererOwner: 'session:codex:renderer' }),
    { kind: 'workbench', ownerKey: 'session:codex:native' });
  assert.deepEqual(resolveWorkbenchCloseTarget({ rendererOwner: 'session:codex:renderer' }),
    { kind: 'workbench', ownerKey: 'session:codex:renderer' });
  assert.deepEqual(resolveWorkbenchCloseTarget({ nativeOwner: 'bad owner' }),
    { kind: 'confirm-main-window' });
  assert.deepEqual(resolveWorkbenchCloseTarget(), { kind: 'confirm-main-window' });
});

test('Workbench focus owner is bounded and contains no whitespace or controls', () => {
  assert.equal(validWorkbenchFocusOwner('session:codex:abc'), true);
  assert.equal(validWorkbenchFocusOwner('conversation:draft:claude'), true);
  for (const invalid of ['', 'session:bad owner', 'session:bad\nowner', 'x'.repeat(513), null]) {
    assert.equal(validWorkbenchFocusOwner(invalid), false);
  }
});
