import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (relative: string): string => fs.readFileSync(path.join(root, relative), 'utf8');

const sidebar = read('components/local-concierge/LocalConciergeRealtimeSupervisor.tsx');
const windowsHistoryRoute = read('app/api/local-concierge/inbound/windows/history/route.ts');
const windowsHistoryDetailRoute = read('app/api/local-concierge/inbound/windows/history/[fileName]/route.ts');
const windowsNotes = read('lib/local-concierge/inbound/windows/notes.ts');
const windowsSettings = read('components/local-concierge/settings/useCallAssistantSetup.ts');

assert.equal(sidebar.match(/isTerminalDiscoveryError\(error\)/g)?.length, 2,
  'disabled inbound state and media feeds must both open their polling circuits');

assert.match(sidebar, /\/api\/local-concierge\/inbound\/windows\/state/,
  'the sidebar must load the Windows incoming-call state on Windows');
assert.match(sidebar, /\/api\/local-concierge\/inbound\/windows\/\$\{state\.armed \? 'disable' : 'enable'\}/,
  'the sidebar switch must use only the fixed Windows enable/disable routes');
assert.match(sidebar, /WINDOWS_INBOUND_ENABLE_DISCLOSURE/,
  'first enable from the sidebar must retain the Windows answering disclosure');
assert.match(windowsSettings, /window\.confirm\(windows \? WINDOWS_INBOUND_ENABLE_DISCLOSURE : macDisclosure\)/,
  'Settings and the sidebar must use the same first-enable disclosure');
assert.match(sidebar, /\/api\/local-concierge\/inbound\/windows\/history/,
  'the sidebar must select the Windows report feed');
assert.match(sidebar, /\/api\/local-concierge\/inbound\/history/,
  'the existing macOS report feed must remain available');
assert.match(sidebar, /showItemInFolder/,
  'saved reports must remain revealable only through the fixed desktop bridge');

for (const route of [windowsHistoryRoute, windowsHistoryDetailRoute]) {
  assert.match(route, /requireWindowsInboundRendererRequest\(request, \{ mutation: false \}\)/,
    'Windows report reads must retain the exact authenticated renderer boundary');
  assert.match(route, /requireNoLocalConciergeRendererQuery\(url\)/,
    'Windows report reads must reject query selectors');
  assert.doesNotMatch(route, /export async function (?:POST|PUT|PATCH|DELETE)/,
    'Windows report history is read-only');
}

assert.match(windowsNotes, /const HISTORY_LIMIT = 100/,
  'Windows report history must remain bounded');
assert.match(windowsNotes, /const NOTE_READ_BYTES_LIMIT = 256 \* 1024/,
  'individual Windows reports must remain bounded');
assert.match(windowsNotes, /NOTE_FILENAME\.test\(input\.fileName\)/,
  'detail reads must accept only generated Windows report names');
assert.match(windowsNotes, /directory\.isSymbolicLink\(\)/,
  'the Windows report directory must reject symlink substitution');
assert.match(windowsNotes, /pathStat\.isSymbolicLink\(\)/,
  'an exact Windows report read must reject a symlink even without O_NOFOLLOW support');
assert.match(windowsNotes, /path\.dirname\(realNote\) !== realRoot/,
  'an exact Windows report read must remain inside the real report directory');
assert.match(windowsNotes, /fs\.constants\.O_NOFOLLOW/,
  'the Windows report reader must request no-follow where the platform supports it');

console.log('PASS: Windows incoming Call Assistant sidebar toggle and bounded Markdown history wiring are locked.');
