import test from 'node:test';
import assert from 'node:assert/strict';
import { compactAxTree } from './cua-ax-compact.mjs';

// Fixture lines mirror the exact cua-driver v0.19.3 `tree_markdown` format
// observed in a real capture (window node, passive node, actionable node).
const WINDOW_LINE =
  '- [0] AXWindow "Personal \\u2014 Trending repositories" [id=SafariWindow?IsSecure=true&UUID=23888130-5A4A-445C-B977-E195B114A9CD actions=[raise]]';
const PASSIVE_LINE =
  '      - [3] AXStaticText = "Skip to content" [actions=[showmenu,scrolltovisible]]';
const ACTIONABLE_LINE =
  '        - [2] AXLink "Skip to content" [actions=[press,showmenu,scrolltovisible]]';
const RARE_LINE =
  '        - [9] AXSlider "Volume" [actions=[increment,decrement]]';

test('common action suffixes are stripped, indices/roles/labels intact', () => {
  const { text, lines, keptRareCount, removedBytes } = compactAxTree(
    [WINDOW_LINE, PASSIVE_LINE, ACTIONABLE_LINE].join('\n'),
  );
  assert.equal(lines, 3);
  assert.equal(keptRareCount, 0);
  assert.ok(removedBytes > 0);
  const out = text.split('\n');
  assert.equal(out[0], '- [0] AXWindow "Personal \\u2014 Trending repositories"');
  assert.equal(out[1], '      - [3] AXStaticText = "Skip to content"');
  assert.equal(out[2], '        - [2] AXLink "Skip to content"');
});

test('rare verbs are never silently dropped', () => {
  const { text, keptRareCount } = compactAxTree([ACTIONABLE_LINE, RARE_LINE].join('\n'));
  assert.equal(keptRareCount, 1);
  const out = text.split('\n');
  assert.equal(out[0], '        - [2] AXLink "Skip to content"');
  assert.equal(out[1], RARE_LINE);
});

test('window id wrapper keeps rare actions, drops common ones', () => {
  const rareWindow = '- [0] AXWindow "App" [id=Window?UUID=123 actions=[close,raise]]';
  const { text } = compactAxTree(rareWindow);
  assert.equal(text, rareWindow);
});

test('help wrapper keeps its text, drops only common actions', () => {
  const helpCommon = '  - [2] AXButton [help="zoom the window" actions=[press,showmenu]]';
  assert.equal(compactAxTree(helpCommon).text, '  - [2] AXButton [help="zoom the window"]');
  const helpRare = '  - [2] AXButton [help="zoom the window" actions=[press,zoomwindow,showmenu]]';
  const { text, keptRareCount } = compactAxTree(helpRare);
  assert.equal(text, helpRare);
  assert.equal(keptRareCount, 1);
});

test('cancel/pick/focus/confirm are inert, anything else is kept', () => {
  const inert = [
    '- [4] AXMenuBar [actions=[cancel]]',
    '- [5] AXMenuBarItem "Apple" [actions=[cancel,press,pick]]',
    '- [7] AXTextField "Name" [actions=[focus]]',
  ].join('\n');
  const { text, keptRareCount } = compactAxTree(inert);
  assert.equal(keptRareCount, 0);
  assert.ok(!text.includes('actions='));
  assert.ok(text.includes('AXMenuBarItem "Apple"'));
  const rare = '- [9] AXSlider "Volume" [actions=[increment,decrement]]';
  assert.equal(compactAxTree(rare).keptRareCount, 1);
});

test('non-string input compacts to empty without throwing', () => {
  const result = compactAxTree(undefined);
  assert.equal(result.text, '');
  assert.equal(result.removedBytes, 0);
});

test('real-world ratio: suffixes cost a multiple of the content', () => {
  // 85 actionable + 105 passive lines, the exact mix of the real capture.
  const tree = [
    ...Array.from({ length: 85 }, (_, i) => `  - [${i}] AXLink "Repo ${i}" [actions=[press,showmenu,scrolltovisible]]`),
    ...Array.from({ length: 105 }, (_, i) => `  - [${100 + i}] AXStaticText = "Text ${i}" [actions=[showmenu,scrolltovisible]]`),
  ].join('\n');
  const { text, inputBytes, removedBytes } = compactAxTree(tree);
  assert.ok(removedBytes > inputBytes / 2, `removed ${removedBytes} of ${inputBytes}`);
  assert.ok(!text.includes('actions=['));
  assert.ok(text.includes('[0] AXLink "Repo 0"'));
});
