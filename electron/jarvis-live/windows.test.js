'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isCortexPage, listSurfaces, ownBounds } = require('./windows');

const contents = (id, url) => ({ id, isDestroyed: () => false, getURL: () => url, getTitle: () => `page ${id}` });
const window = (id, url, { visible = true, views = [] } = {}) => ({
  webContents: contents(id, url), isDestroyed: () => false, isVisible: () => visible, isMinimized: () => false,
  getBounds: () => ({ x: id, y: 0, width: 10, height: 10 }), getTitle: () => '', contentView: { children: views.map((view) => ({ webContents: view })) },
});

test('only Cortex pages are operated, never the Jarvis HUD, sign-in pages or hidden windows', () => {
  assert.equal(isCortexPage('http://127.0.0.1:32000/?cortexWindow=chat-hud'), true);
  assert.equal(isCortexPage('http://127.0.0.1:32000/?cortexWindow=chat-hud&mode=jarvis'), false);
  assert.equal(isCortexPage('https://accounts.google.com/'), false);
  assert.equal(isCortexPage('http://127.0.0.1.evil.test/'), false);
  const main = window(1, 'http://127.0.0.1:32000/');
  const all = [
    main,
    window(2, 'http://localhost:4100/', { views: [contents(3, 'http://127.0.0.1:4101/'), contents(4, 'https://example.com/')] }),
    window(5, 'http://127.0.0.1:32000/?cortexWindow=chat-hud&mode=jarvis'),
    window(6, 'http://127.0.0.1:32000/', { visible: false }),
  ];
  assert.deepEqual(listSurfaces(all, main).map((item) => item.id), [2, 3]);
  assert.deepEqual(ownBounds(all).map((item) => item.x), [1, 2]);
});
