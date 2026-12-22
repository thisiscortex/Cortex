'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildStartupDocumentUrl,
  buildStartupWindowOptions,
  createStartupWindow,
} = require('./startup-window');

test('startup document escapes product-owned display text', () => {
  const url = buildStartupDocumentUrl('<W3I & Cortex>');
  const html = decodeURIComponent(url.slice(url.indexOf(',') + 1));

  assert.match(html, /&lt;W3I &amp; Cortex&gt;/);
  assert.doesNotMatch(html, /<W3I & Cortex>/);
  assert.match(html, /Preparing your workspace/);
});

test('startup window is a small hidden sandboxed native surface', () => {
  const options = buildStartupWindowOptions('Web3Intelligence');

  assert.equal(options.show, false);
  assert.equal(options.frame, false);
  assert.equal(options.backgroundColor, '#090b0a');
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.contextIsolation, true);
});

test('startup surface appears only after its first frame and closes once', async () => {
  let instance;
  class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.handlers = new Map();
      this.calls = [];
      this.destroyed = false;
      instance = this;
    }
    once(name, handler) { this.handlers.set(name, handler); }
    setMenuBarVisibility(value) { this.calls.push(['menu', value]); }
    loadURL(url) { this.calls.push(['load', url]); return Promise.resolve(); }
    show() { this.calls.push(['show']); }
    close() { this.calls.push(['close']); this.destroyed = true; }
    isDestroyed() { return this.destroyed; }
  }

  const startup = createStartupWindow({ BrowserWindow: FakeBrowserWindow, productName: 'Cortex' });
  await Promise.resolve();
  assert.equal(instance.calls.some(([name]) => name === 'show'), false);
  instance.handlers.get('ready-to-show')();
  assert.equal(instance.calls.filter(([name]) => name === 'show').length, 1);
  startup.close();
  startup.close();
  assert.equal(instance.calls.filter(([name]) => name === 'close').length, 1);
});

test('startup surface can retain a clear local-server failure state', async () => {
  let instance;
  class FakeBrowserWindow {
    constructor() { this.calls = []; this.destroyed = false; instance = this; }
    once() {}
    loadURL(url) { this.calls.push(['load', url]); return Promise.resolve(); }
    show() { this.calls.push(['show']); }
    isDestroyed() { return this.destroyed; }
  }
  const startup = createStartupWindow({ BrowserWindow: FakeBrowserWindow, productName: 'Cortex' });
  startup.showFailure();
  await Promise.resolve();
  const lastUrl = instance.calls.filter(([name]) => name === 'load').at(-1)[1];
  assert.match(decodeURIComponent(lastUrl.slice(lastUrl.indexOf(',') + 1)), /local workspace could not start/);
});
