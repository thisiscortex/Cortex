'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeEvent, exceptionEvent, routeTemplate, codeFile } = require('../../electron/observability/policy');
const SECRET = 'CORTEX_PRIVATE_CANARY_7bd969_email@example.com';
test('event projection drops content, credentials, URL values, cause text and attachments', () => {
  const frame = { filename: `/Users/${SECRET}/Project/claude-sessions/lib/settings.ts`, lineno: 20, colno: 4,
    function: SECRET, vars: { token: SECRET }, pre_context: [SECRET], context_line: SECRET };
  const clean = sanitizeEvent({ message: SECRET, user: { email: SECRET }, request: { url: SECRET, headers: { Authorization: SECRET }, data: SECRET },
    extra: { token: SECRET }, contexts: { env: SECRET }, breadcrumbs: [{ message: SECRET }], attachments: [{ data: SECRET }],
    tags: { private: SECRET, provider: SECRET, route: `/api/session/${SECRET}/${SECRET}?token=${SECRET}` },
    exception: { values: [{ type: SECRET, value: SECRET, stacktrace: { frames: [frame, { filename: `/tmp/${SECRET}.js` }] } }] } });
  assert(!JSON.stringify(clean).includes(SECRET));
  assert.equal(clean.tags.route, '/api/session/[slug]/[sessionId]');
  assert.deepEqual(clean.exception.values[0].stacktrace.frames, [{ filename: 'app:///lib/settings.ts', in_app: true, lineno: 20, colno: 4 }]);
  assert.equal(codeFile(`https://customer.example/${SECRET}.js`), null);
  assert.equal(codeFile(`http://localhost:3210/_next/static/chunks/${SECRET}.js`), null);
  assert.equal(codeFile(`C:\\Users\\${SECRET}\\cortex\\electron\\main.js`), 'app:///electron/main.js');
});
test('unknown failures retain stack distinction; non-errors and arbitrary fingerprints are dropped', () => {
  const error = new TypeError(SECRET);
  error.stack = `TypeError: ${SECRET}\n    at ${SECRET} (/Users/${SECRET}/cortex/lib/settings.ts:80:4)`;
  const clean = exceptionEvent(error, { runtime: 'next', operation: 'request' });
  assert.equal(clean.exception.values[0].type, 'TypeError');
  assert.equal(clean.fingerprint, undefined);
  assert(!JSON.stringify(clean).includes(SECRET));
  assert.equal(sanitizeEvent({ type: 'transaction', spans: [SECRET] }), null);
  const structured = sanitizeEvent({ fingerprint: [SECRET] }, { route: '/api/settings', status: 500 });
  assert(!JSON.stringify(structured).includes(SECRET));
  assert.notDeepEqual(structured.fingerprint, sanitizeEvent({}, { route: '/api/status', status: 500 }).fingerprint);
  assert.equal(routeTemplate(`/api/unknown/${SECRET}`), null);
});
test('products sharing a Sentry project keep a host-set product tag and separate fingerprints', () => {
  const metadata = { route: '/api/settings', status: 500 };
  const cortex = sanitizeEvent({}, { ...metadata, product: 'cortex' });
  const w3i = sanitizeEvent({}, { ...metadata, product: 'w3i' });
  assert.equal(w3i.tags.product, 'w3i');
  assert.equal(cortex.fingerprint[0], 'cortex');
  assert.notDeepEqual(w3i.fingerprint, cortex.fingerprint);
  assert.equal(sanitizeEvent({}, { ...metadata, product: SECRET }).tags.product, undefined);
});
test('source map IDs survive only for retained build artifacts', () => {
  const clean = sanitizeEvent({ debug_meta: { images: [
    { code_file: 'http://127.0.0.1:3210/_next/static/chunks/123-12345678abcdef.js', debug_id: '01234567-0123-0123-0123-012345678901' },
    { code_file: `/tmp/${SECRET}.js`, debug_id: SECRET },
  ] } });
  assert.equal(clean.debug_meta.images.length, 1);
  assert(!JSON.stringify(clean).includes(SECRET));
});
test('fatal projection does not invoke custom stack/cause getters', () => {
  let reads = 0; const error = new Error('private');
  Object.defineProperty(error, 'stack', { get() { reads++; throw new Error('private getter'); } });
  Object.defineProperty(error, 'cause', { get() { reads++; throw new Error('private getter'); } });
  const clean = exceptionEvent(error);
  assert(clean); assert.equal(reads, 0);
});
test('compiled server frames and debug IDs survive repeated projection and fatal capture', () => {
  const file = '/tmp/private-home/.next/server/chunks/123.js';
  const id = '01234567-0123-0123-0123-012345678901';
  const previous = Object.getOwnPropertyDescriptor(globalThis, '_sentryDebugIds');
  try {
    Object.defineProperty(globalThis, '_sentryDebugIds', { configurable: true, value: { [`Error\n    at ${file}:1:5`]: id } });
    const error = new Error(SECRET);
    Object.defineProperty(error, 'stack', { value: `Error: ${SECRET}\n    at ${file}:1:17` });
    const clean = exceptionEvent(error, { runtime: 'next' });
    assert.equal(clean.debug_meta.images[0].debug_id, id);
    assert.equal(clean.exception.values[0].stacktrace.frames[0].filename, 'app:///server/123.js');
    assert.deepEqual(sanitizeEvent(clean), clean);
    assert(!JSON.stringify(clean).includes(SECRET));
    assert(!JSON.stringify(clean).includes('private-home'));
  } finally {
    if (previous) Object.defineProperty(globalThis, '_sentryDebugIds', previous);
    else delete globalThis._sentryDebugIds;
  }
});
