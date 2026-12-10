'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveWindowOpenTarget } = require('./external-link-routing');

const withBrowser = { internalBrowserAvailable: true };

test('web pages open in Cortex’s own browser', () => {
  for (const url of [
    'https://x.com/0xMiraqle/status/2094582551054540840',
    'http://example.com',
    'HTTPS://EXAMPLE.COM/path?q=1#frag',
  ]) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'internal', url);
  }
});

test('web pages fall back to the OS handler before the browser controller exists', () => {
  assert.equal(resolveWindowOpenTarget('https://example.com'), 'external');
  assert.equal(
    resolveWindowOpenTarget('https://example.com', { internalBrowserAvailable: false }),
    'external',
  );
});

test('non-web schemes stay with the OS handler', () => {
  for (const url of ['mailto:a@b.com', 'tel:+123', 'slack://open', 'file:///tmp/x.pdf']) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'external', url);
  }
});

test('script-bearing schemes are refused rather than forwarded anywhere', () => {
  for (const url of [
    'javascript:alert(1)',
    'JavaScript:fetch("https://evil.example")',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://example.com/uuid',
    'vbscript:msgbox',
  ]) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'block', url);
  }
});

test('empty and non-string input is refused', () => {
  for (const url of ['', '   ', null, undefined, 42, {}]) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'block', String(url));
  }
});

test('sites that cannot load in the embedded browser go to the default browser', () => {
  for (const url of ['https://my.telegram.org', 'https://MY.TELEGRAM.ORG/apps', 'http://my.telegram.org/auth']) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'external', url);
  }
  // Only the exact host: lookalikes and other Telegram hosts keep the normal route.
  for (const url of ['https://my.telegram.org.evil.example/', 'https://evil.example/my.telegram.org', 'https://telegram.org', 'https://web.telegram.org']) {
    assert.equal(resolveWindowOpenTarget(url, withBrowser), 'internal', url);
  }
});
