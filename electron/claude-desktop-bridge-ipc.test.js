'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerClaudeDesktopControlIpc } = require('./claude-desktop-bridge-ipc');
test('control authority stays in the exact workspace/popup top frame and never reaches renderer results', async () => {
  let handler, calls = 0;
  const frame = { url: 'http://localhost:3100/' }; const main = { mainFrame: frame };
  const input = { slug: '-fixture', sessionId: '492348d6-4e95-4b1e-af1d-c9a09190b2e0', action: 'allow', controlId: '00000000-0000-0000-0000-000000000001' };
  registerClaudeDesktopControlIpc({ ipcMain: { handle: (_name, value) => { handler = value; } },
    getMainWebContents: () => main, getAppUrl: () => 'http://localhost:3100/',
    isPopupSender: event => event.popup === true, env: { ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN: 'a'.repeat(64) },
    fetchImpl: async (url, options) => {
      calls++; assert.equal(url.hostname, 'localhost'); assert.equal(options.headers.Authorization, `Bearer ${'a'.repeat(64)}`);
      assert.equal(JSON.parse(options.body).controlId, input.controlId);
      return new Response(JSON.stringify({ confirmed: true }), { status: 200 });
    } });
  assert.equal((await handler({ sender: {}, senderFrame: frame }, input)).ok, false);
  assert.equal((await handler({ sender: main, senderFrame: { url: frame.url } }, input)).ok, false);
  frame.url = 'http://localhost:3100/api/local-file?path=untrusted';
  assert.equal((await handler({ sender: main, senderFrame: frame }, input)).ok, false);
  frame.url = 'http://localhost:3100/';
  assert.equal((await handler({ popup: true, senderFrame: { url: `${frame.url}?provider=claude&slug=-different&sessionId=${input.sessionId}` } }, input)).ok, false);
  const result = await handler({ sender: main, senderFrame: frame }, input);
  assert.deepEqual(result, { ok: true, result: { confirmed: true } }); assert.equal(calls, 1);
  assert(!JSON.stringify(result).includes('a'.repeat(64)));
});
