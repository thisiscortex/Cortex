'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loopbackOrigin } = require('./builder-dev-debug-main');

test('accepts only loopback http origins on an unprivileged port', () => {
  assert.equal(loopbackOrigin('http://127.0.0.1:31000/some/path?q=1'), 'http://127.0.0.1:31000');
  assert.equal(loopbackOrigin('http://localhost:3200'), 'http://localhost:3200');
  assert.equal(loopbackOrigin('https://127.0.0.1:31000'), null);
  assert.equal(loopbackOrigin('http://example.com:31000'), null);
  assert.equal(loopbackOrigin('http://127.0.0.1'), null);
  assert.equal(loopbackOrigin('http://127.0.0.1:80'), null);
  assert.equal(loopbackOrigin('file:///etc/passwd'), null);
  assert.equal(loopbackOrigin('not a url'), null);
});
