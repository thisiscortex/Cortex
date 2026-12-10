import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import {
  SHORTCUT_GROUPS,
  combosForPlatform,
  formatCombo,
  visibleShortcutGroups,
  type ShortcutPlatform,
} from '../components/keyboard-shortcuts/shortcutCatalog';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

const entries = SHORTCUT_GROUPS.flatMap((group) => group.entries);

// Ids are React keys and message keys, across groups too.
const ids = [...SHORTCUT_GROUPS.map((group) => group.id), ...entries.map((entry) => entry.id)];
assert.equal(new Set(ids).size, ids.length, 'catalog ids must be unique');

// Every locale carries every label.
for (const [locale, messages] of Object.entries({ en, vi, fr })) {
  const labels = messages.keyboardShortcuts as Record<string, string>;
  for (const id of [...ids, 'title', 'close']) {
    assert.ok(labels[id]?.trim(), `${locale} is missing keyboardShortcuts.${id}`);
  }
}

// A new accelerator in the native menu must be listed.
const mainSource = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
const preloadSource = readFileSync(new URL('../electron/preload.js', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const { createWorkbenchWindowMenu } = require('../electron/workbench-shortcuts.js');
const workbenchMenu = createWorkbenchWindowMenu({ platform: 'darwin', onShortcut() {} });
const switchWorkbenchMenu = workbenchMenu.submenu.find((item: { label?: string }) => item.label === 'Switch Workbench Tab');
assert.ok(switchWorkbenchMenu, 'native Window menu must expose Workbench tab shortcuts');
const workbenchAccelerators = [
  workbenchMenu.submenu[0].accelerator,
  ...switchWorkbenchMenu.submenu
    .map((item: { accelerator: string }) => item.accelerator),
];
const accelerators = [
  ...[...mainSource.matchAll(/accelerator: '([^']+)'/g)].map((match) => match[1]),
  ...workbenchAccelerators,
];
assert.ok(accelerators.length >= 7, 'expected to find the native menu accelerators');
const listed = new Set(entries.flatMap((entry) => entry.combos.map((combo) => combo.join('+').toLowerCase())));
for (const accelerator of accelerators) {
  const combo = accelerator.replace('CmdOrCtrl', 'mod').toLowerCase();
  assert.ok(listed.has(combo), `${accelerator} from electron/main.js is not in the shortcut catalog`);
}
assert.match(mainSource, /async function showSettings\(\)[\s\S]*?restoreCortexWorkspace\(\)[\s\S]*?send\('settings:show'\)/,
  'the Settings accelerator must restore the workspace before notifying the renderer');
assert.match(preloadSource, /onShowSettings:[\s\S]*?on\('settings:show',[\s\S]*?removeListener\('settings:show'/,
  'preload must expose a removable Settings listener');
assert.match(preloadSource, /onSessionWorkbenchShortcut:[\s\S]*?on\('session-workbench:shortcut',[\s\S]*?removeListener\('session-workbench:shortcut'/,
  'preload must expose a removable Workbench shortcut listener');
assert.match(preloadSource, /setSessionWorkbenchFocused:[\s\S]*?send\('session-workbench:focus'/,
  'preload must report renderer Workbench focus to the native shortcut router');

const labelFor = (platform: ShortcutPlatform, id: string, chatHud = true) => {
  const entry = visibleShortcutGroups({ platform, chatHud })
    .flatMap((group) => group.entries)
    .find((candidate) => candidate.id === id);
  return entry && combosForPlatform(entry, platform).map((combo) => formatCombo(combo, platform).join(' '));
};

// OS notation.
assert.deepEqual(labelFor('mac', 'globalSearch'), ['⌘ ⇧ F']);
assert.deepEqual(labelFor('windows', 'globalSearch'), ['Ctrl Shift F']);
assert.deepEqual(labelFor('mac', 'settings'), ['⌘ ,']);
assert.deepEqual(labelFor('windows', 'settings'), ['Ctrl ,']);
assert.deepEqual(labelFor('mac', 'terminalInterrupt'), ['⌃ C']);

// Keys that differ by OS.
assert.deepEqual(labelFor('mac', 'redo'), ['⌘ ⇧ Z']);
assert.deepEqual(labelFor('windows', 'redo'), ['Ctrl Y']);
assert.deepEqual(labelFor('linux', 'redo'), ['Ctrl Shift Z']);
assert.deepEqual(labelFor('mac', 'fullScreen'), ['⌃ ⌘ F']);
assert.deepEqual(labelFor('windows', 'fullScreen'), ['F11']);

// Entries that do not apply stay out.
assert.equal(labelFor('linux', 'mobileEmulator'), undefined);
assert.equal(labelFor('windows', 'devTools'), undefined);
assert.equal(labelFor('windows', 'quit'), undefined);
assert.equal(labelFor('mac', 'chatHud', false), undefined);
assert.deepEqual(labelFor('mac', 'chatHud', true), ['⌘ ⇧ H']);
assert.deepEqual(labelFor('mac', 'switchWorkbenchTab'), Array.from({ length: 9 }, (_, index) => `⌘ ${index + 1}`));
assert.deepEqual(labelFor('windows', 'closeWindow'), ['Ctrl W']);

console.log(`verify-keyboard-shortcuts: ok (${entries.length} shortcuts, ${accelerators.length} menu accelerators)`);
