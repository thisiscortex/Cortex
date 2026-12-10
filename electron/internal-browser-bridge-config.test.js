'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { assertInternalBrowserBridgePort, internalBrowserBridgePort } = require('./internal-browser-bridge-config');

test('development bridge addresses must identify an exact numeric loopback port', () => {
  assert.equal(internalBrowserBridgePort(undefined), undefined);
  assert.equal(internalBrowserBridgePort('http://127.0.0.1:41023/api/internal-browser'), 41023);
  for (const url of [
    'https://127.0.0.1:41023/api/internal-browser',
    'http://example.com:41023/api/internal-browser',
    'http://127.0.0.1/api/internal-browser',
    'http://127.0.0.1:0/api/internal-browser',
    'http://user:password@127.0.0.1:41023/api/internal-browser',
    'http://127.0.0.1:41023/other',
    'http://127.0.0.1:41023/api/internal-browser?other=1',
  ]) assert.throws(() => internalBrowserBridgePort(url));
});

function bridgeHarness(preferredBridgePort) {
  // Run the actual startup function with real sockets, without Electron windows.
  const source = fs.readFileSync(path.join(__dirname, 'internal-browser-main.js'), 'utf8');
  const start = source.indexOf('  async function startBridge(');
  const end = source.indexOf('  function stopBridge()', start);
  assert.ok(start >= 0 && end > start);
  const state = {};
  const startBridge = vm.runInNewContext(`(${source.slice(start, end).trim()})`, {
    assertInternalBrowserBridgePort, http, state, preferredBridgePort, bridgeHost: '127.0.0.1',
    ensureExtensionsLoaded: async () => {},
    findAvailablePort: async () => { throw new Error('An exact launch port must never scan or switch.'); },
    handleHttpRequest: async (_req, res) => res.end('w3i'),
    writeJson: (res, status, data) => { res.writeHead(status); res.end(JSON.stringify(data)); },
  });
  return { startBridge, state };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function close(server) {
  if (!server) return;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test('a second desktop binds its own bridge while the usual destination belongs to another desktop', async () => {
  const otherDesktop = http.createServer((_req, res) => res.end('cortex'));
  const reservation = http.createServer();
  let harness;
  try {
    const otherPort = await listen(otherDesktop);
    const ownPort = await listen(reservation);
    await close(reservation);
    harness = bridgeHarness(otherPort);
    const url = await harness.startBridge({ port: ownPort });
    assert.equal(url, `http://127.0.0.1:${ownPort}/api/internal-browser`);
    assert.equal(await (await fetch(url)).text(), 'w3i');
    assert.equal(await (await fetch(`http://127.0.0.1:${otherPort}`)).text(), 'cortex');
  } finally {
    await close(harness?.state.bridgeServer);
    await close(reservation);
    await close(otherDesktop);
  }
});

test('a taken launch port fails instead of silently changing the Next destination', async () => {
  const occupied = http.createServer();
  try {
    const port = await listen(occupied);
    await assert.rejects(bridgeHarness(port).startBridge({ port }), { code: 'EADDRINUSE' });
    for (const invalid of [-1, 65536, NaN, '41023']) {
      await assert.rejects(bridgeHarness(port).startBridge({ port: invalid }), /valid loopback port/);
    }
  } finally {
    await close(occupied);
  }
});

test('a packaged bridge can bind an operating-system-assigned port', async () => {
  const harness = bridgeHarness(3221);
  try {
    const url = await harness.startBridge({ port: 0 });
    const port = Number(new URL(url).port);
    assert.ok(Number.isInteger(port) && port > 0);
    assert.equal(await (await fetch(url)).text(), 'w3i');
  } finally {
    await close(harness.state.bridgeServer);
  }
});

test('the coordinated launcher passes its browser address before spawning either sibling', () => {
  const launcher = fs.readFileSync(path.join(__dirname, '../scripts/electron-dev.js'), 'utf8');
  const assignment = launcher.indexOf('baseEnv.ELECTRON_INTERNAL_BROWSER_URL =');
  assert.ok(assignment > 0 && assignment < launcher.lastIndexOf('  if (startNext()) waitForPort();'));
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.match(main, /internalBrowser\.startBridge\(\{\s*port: isDev \? internalBrowserBridgePort\(process\.env\.ELECTRON_INTERNAL_BROWSER_URL\) : 0/);
  assert.match(main, /if \(isDev && process\.env\.ELECTRON_INTERNAL_BROWSER_URL\) \{\s*app\.exit\(1\);\s*return;/);
});
