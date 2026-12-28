'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createAppUi, USER_ONLY } = require('./app-ui');
const { toolsForPlatform, validArguments } = require('./mcp');

/** A page whose agent answers are scripted; every input it receives is recorded. */
function fakeContents(answers = {}) {
  const sent = [];
  return {
    sent,
    isDestroyed: () => false,
    getZoomFactor: () => 2,
    focus: () => {},
    sendInputEvent: (event) => sent.push(event.type === 'mouseDown' ? `down ${event.x},${event.y}` : `${event.type}${event.keyCode ? ` ${event.keyCode}` : ''}`),
    insertText: async (text) => sent.push(`insert ${text}`),
    executeJavaScript: async (code) => (code.includes('return held.asked') ? answers.asked || [] : undefined),
    selectAll: () => sent.push('selectAll'),
    executeJavaScriptInIsolatedWorld: async (_world, [{ code }]) => {
      const request = JSON.parse(code.slice(code.lastIndexOf('})(') + 3, -1));
      return answers[request.op];
    },
  };
}
const located = { x: 10, y: 20, scale: 1, label: 'button "Send"' };
const appWith = (contents, extra = {}) => createAppUi({ target: async () => ({ contents, scale: 0.5 }), openUrl: async () => {}, platform: 'darwin', ...extra });

test('a click lands on the element, scaled to the view, and names it', async () => {
  const contents = fakeContents({ locate: located });
  const done = await appWith(contents)('ui_click', { where: 'cortex', ref: 1 });
  assert.equal(done.note, 'button "Send"');
  assert.deepEqual(contents.sent, ['mouseMove', 'down 10,20', 'mouseUp']);
});

test('a refused element receives no input at all', async () => {
  const refusal = { error: 'Refused: only the user may operate this.' };
  const contents = fakeContents({ locate: refusal, choose: refusal });
  const run = appWith(contents);
  await assert.rejects(run('ui_click', { where: 'cortex', ref: 1 }), /only the user/);
  await assert.rejects(run('ui_type', { where: 'cortex', ref: 1, text: 'x' }), /only the user/);
  assert.deepEqual(contents.sent, []);
});

test('typing replaces the field, and keys are withheld from a user-only control', async () => {
  const contents = fakeContents({ choose: { select: false }, locate: located, 'select-text': { ok: true }, focused: { userOnly: true } });
  const run = appWith(contents);
  await run('ui_type', { where: 'browser', ref: 2, text: 'hi', submit: true });
  assert.deepEqual(contents.sent.slice(3), ['insert hi', 'keyDown Enter', 'char \r', 'keyUp Enter']);
  contents.sent.length = 0;
  await assert.rejects(run('ui_press', { where: 'cortex', key: 'return' }), /only the user/);
  assert.deepEqual(contents.sent, []);
  await run('ui_press', { where: 'cortex', key: 'escape' });
  assert.deepEqual(contents.sent, ['keyDown Escape', 'keyUp Escape']);
});

test('stop during a step sends nothing, and only web addresses open', async () => {
  const contents = fakeContents({ locate: located });
  const stopped = new AbortController();
  stopped.abort(new Error('Computer control is stopped.'));
  await assert.rejects(appWith(contents)('ui_click', { where: 'cortex', ref: 1 }, { signal: stopped.signal }), /stopped/);
  assert.deepEqual(contents.sent, []);
  const opened = [];
  const run = appWith(contents, { openUrl: async (url) => opened.push(url) });
  await run('browser_open', { url: 'example.com/a' });
  await assert.rejects(run('browser_open', { url: 'file:///etc/passwd' }), /only http/);
  assert.deepEqual(opened, ['https://example.com/a']);
});

test('the new tools are declared, and where must be cortex or browser', () => {
  const names = toolsForPlatform('darwin').map((tool) => tool.name);
  for (const name of ['read_ui', 'ui_click', 'ui_type', 'ui_press', 'ui_scroll', 'browser_open']) assert.ok(names.includes(name), name);
  assert.ok(validArguments('ui_click', { where: 'browser', ref: 3 }));
  assert.equal(validArguments('ui_click', { where: 'hud', ref: 3 }), null);
});

// A renamed class would silently hand the permission mode control to the voice model.
test('approval cards are reachable; the permission mode selectors still match their component', () => {
  assert.doesNotMatch(USER_ONLY, /approval/);
  const source = fs.readFileSync(path.join(__dirname, '../../components/chat/composites/ApprovalBanner.tsx'), 'utf8');
  for (const name of USER_ONLY.match(/\.[a-z-]+/g).map((item) => item.slice(1))) {
    assert.ok(source.includes(name), `${name} is no longer in ApprovalBanner.tsx`);
  }
});

// Cortex Builder promises that only the user's click publishes a release.
test('Builder publish and build-retry buttons stay marked for the user', () => {
  const marked = { BuilderApp: 1, NextReleasePanel: 1, BuilderReleaseProgress: 2, BuilderReleaseResult: 1, MacosCloudCard: 1 };
  for (const [file, count] of Object.entries(marked)) {
    const source = fs.readFileSync(path.join(__dirname, `../../components/cortex-builder/${file}.tsx`), 'utf8');
    assert.equal(source.split('data-user-only').length - 1, count, file);
  }
});

test('controls of an embedded panel are numbered after the page and clicked through its box', async () => {
  const contents = fakeContents({
    read: { title: 'Cortex', url: '', elements: ['[1] button "Outer"'], more: 0, frames: 1, text: 'outer' },
    'tag-frames': { ok: true },
    'frame-point': { x: 30, y: 40, scale: 1 },
    choose: { select: false },
  });
  const ran = [];
  const protocol = [];
  contents.debugger = { isAttached: () => true, sendCommand: async (method, params) => { protocol.push([method, params]); } };
  const robot = { url: 'https://www.google.com/recaptcha/api2/anchor', executeJavaScript: async () => { throw new Error('never run'); } };
  const frame = {
    executeJavaScript: async (code) => {
      if (code.includes('setTimeout(() => done')) return 0;
      if (!code.includes('"op":')) return true;
      const request = JSON.parse(code.slice(code.lastIndexOf(')({') + 2, -1));
      ran.push([request.op, request.ref ?? request.offset]);
      return request.op === 'read' ? { elements: ['[2] button "Inner"'], text: 'inner' } : { x: 5, y: 6, scale: 1, label: 'button "Inner"' };
    },
  };
  contents.mainFrame = {};
  frame.parent = contents.mainFrame;
  robot.parent = contents.mainFrame;
  contents.mainFrame.framesInSubtree = [contents.mainFrame, frame, robot];
  const appUi = createAppUi({ target: async () => ({ contents }), openUrl: async () => {}, others: () => [{ id: 9, title: 'Accountant' }] });
  const read = await appUi('read_ui', { where: 'cortex' });
  assert.match(read.text, /\[2\] button "Inner" \(in an embedded panel\)/);
  assert.match(read.text, /pass window\): 9 "Accountant"/);
  assert.doesNotMatch(read.text, /cannot be read/);
  assert.doesNotMatch(read.text, /robot|captcha/i);
  await appUi('ui_click', { where: 'cortex', ref: 2 });
  // Window input does not reach a panel in its own process: it goes through the DevTools protocol.
  assert.deepEqual(ran, [['read', 1], ['locate', 1]]);
  assert.deepEqual(contents.sent, []);
  assert.deepEqual(protocol.filter(([, params]) => params.type === 'mousePressed').map(([, params]) => [params.x, params.y]), [[30, 40]]);
});

test('a row that can be dragged gets drop events; anything else is dragged with the mouse', async () => {
  const dropped = fakeContents({ drop: { native: true, label: 'item "Chat" onto button "Folder"' } });
  const done = await appWith(dropped)('ui_drag', { where: 'cortex', ref: 1, to_ref: 2 });
  assert.match(done.text, /Dragged item "Chat" onto button "Folder"/);
  assert.deepEqual(dropped.sent, []);

  const resized = fakeContents({ drop: { native: false }, locate: located, point: { ok: true } });
  await appWith(resized)('ui_drag', { where: 'cortex', ref: 1, dx: 40 });
  assert.equal(resized.sent[1], 'down 10,20');
  assert.equal(resized.sent.at(-1), 'mouseUp');

  const refused = fakeContents({ locate: located, point: { error: 'Refused: only the user may operate what is at that spot.' } });
  await assert.rejects(appWith(refused)('ui_drag', { where: 'cortex', ref: 1, dx: 40 }), /Refused/);
  assert.deepEqual(refused.sent, []);
  await assert.rejects(appWith(refused)('ui_drag', { where: 'cortex', ref: 1 }), /either to_ref/);
});

test('right-click opens a row menu, and a confirm dialog is answered only when told to', async () => {
  const contents = fakeContents({ locate: located, asked: [{ confirm: 'Delete this session?' }] });
  const run = appWith(contents);
  const first = await run('ui_click', { where: 'cortex', ref: 1, right: true });
  assert.match(first.text, /Right-clicked .*Delete this session\?.*nothing happened yet/);
  const second = await run('ui_click', { where: 'cortex', ref: 1, confirm: true });
  assert.match(second.text, /was accepted/);
});

test('a click that asks for a file tells Jarvis to leave the choice to the user', async () => {
  const contents = fakeContents({ locate: located, asked: [{ file: true }] });
  const result = await appWith(contents)('ui_click', { where: 'cortex', ref: 1 });
  assert.match(result.text, /only the user can choose/);
});
