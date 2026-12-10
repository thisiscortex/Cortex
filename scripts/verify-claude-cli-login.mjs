import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { __browserTestUtils } = require('../electron/internal-browser-main.js');
const { federatedAuthResponseHeaderOverride } = __browserTestUtils;

const responseHeaders = {
  'Content-Type': 'text/html',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'cross-origin-opener-policy-report-only': 'same-origin',
  'Content-Security-Policy': "default-src 'self'",
};
const override = federatedAuthResponseHeaderOverride({
  resourceType: 'mainFrame',
  url: 'https://accounts.google.com/signin/oauth/legacy/approval',
  responseHeaders,
});

assert.deepEqual(override, {
  responseHeaders: {
    'Content-Type': 'text/html',
    'Content-Security-Policy': "default-src 'self'",
  },
});
assert.deepEqual(responseHeaders, {
  'Content-Type': 'text/html',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'cross-origin-opener-policy-report-only': 'same-origin',
  'Content-Security-Policy': "default-src 'self'",
}, 'the Electron-provided header object must not be mutated');

assert.equal(federatedAuthResponseHeaderOverride({
  resourceType: 'subFrame',
  url: 'https://accounts.google.com/signin/oauth/legacy/approval',
  responseHeaders,
}), null);
assert.equal(federatedAuthResponseHeaderOverride({
  resourceType: 'mainFrame',
  url: 'https://claude.ai/login',
  responseHeaders,
}), null);
assert.equal(federatedAuthResponseHeaderOverride({
  resourceType: 'mainFrame',
  url: 'https://accounts.google.com/signin/oauth/legacy/approval',
  responseHeaders: { 'Content-Type': 'text/html' },
}), null);

console.log('Claude CLI login compatibility verification passed.');
