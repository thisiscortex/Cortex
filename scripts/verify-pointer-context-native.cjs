'use strict';
// Qualifies native/pointer-context/pointer.mm.
//
//   node scripts/verify-pointer-context-native.cjs            build + contract + fixture checks
//   node scripts/verify-pointer-context-native.cjs --live X Y  also print what sits under (X, Y)
//
// The secure-field and hung-app checks need Accessibility for the process that
// runs this script; the capture check needs Screen Recording. Missing
// permissions are reported as skipped, never requested.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildPointerContext } = require('./build-pointer-context.cjs');

const SECRET = 'pointer-secret-4417';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function checkSource() {
  const source = fs.readFileSync(path.join(__dirname, '../native/pointer-context/pointer.mm'), 'utf8');
  const forbidden = [
    [/AXUIElementPerformAction|kAXPressAction|kAXRaiseAction/, 'pointer context is read-only: no AX actions'],
    [/CGEventPost|CGEventCreate(Keyboard|Mouse)Event/, 'no synthetic input'],
    [/activateWithOptions:|activateFromApplication:|openApplicationAtURL:|openURL:/, 'never activate an app or open System Settings'],
    [/AXIsProcessTrustedWithOptions|CGRequestScreenCaptureAccess/, 'permission checks are preflight only, never a prompt'],
    [/CGWindowListCreateImage/, 'CGWindowListCreateImage is obsoleted on macOS 15; capture uses ScreenCaptureKit'],
    [/writeToFile:|writeToURL:|CGImageDestinationCreateWithURL|fopen\s*\(/, 'images stay in memory; nothing is written to disk'],
    [/usleep|sleepForTimeInterval/, 'no fixed sleeps; waits are bounded semaphores'],
  ];
  for (const [pattern, message] of forbidden) assert.doesNotMatch(source, pattern, message);
}

async function main() {
  checkSource();
  const output = buildPointerContext();
  if (!output) { console.log('Pointer context native: macOS qualification required.'); return; }
  const addon = require(path.resolve(output));
  const run = async (input) => JSON.parse(await addon.run(typeof input === 'string' ? input : JSON.stringify(input)));
  const skipped = [];

  // Input contract.
  assert.equal((await run('not json')).status, 'invalid_request');
  assert.equal((await run('[]')).status, 'invalid_request');
  assert.equal((await run({ op: 'nope' })).status, 'invalid_request');
  assert.equal((await run({ op: 'elementAt', x: '1', y: 2, pid: 1 })).status, 'invalid_request');
  assert.equal((await run({ op: 'elementAt', x: 1, y: 2, pid: 1.5 })).status, 'invalid_request');
  assert.equal((await run({ op: 'windowAt', x: 1, y: 2, excludeWindowIds: [0] })).status, 'invalid_request');
  assert.equal((await run({ op: 'windowAt', x: 1, y: 2, excludeWindowIds: Array(65).fill(1) })).status, 'invalid_request');
  assert.equal((await run({ op: 'windows' })).status, 'invalid_request');
  assert.equal((await run({ op: 'capture', windowId: 1, x: 0, y: 0, maxEdge: 99999 })).status, 'invalid_request');
  assert.throws(() => addon.run('x'.repeat(5000)), TypeError);
  assert.throws(() => addon.run(), TypeError);

  const permissions = await run({ op: 'permissions' });
  assert.equal(permissions.status, 'ok');
  for (const key of ['accessibility', 'screenRecording', 'captureSupported']) assert.equal(typeof permissions[key], 'boolean', key);
  assert.deepEqual(await run({ op: 'windowAt', x: -100000, y: -100000 }), { status: 'ok', window: null });
  assert.deepEqual(await run({ op: 'windows', windowId: 0xfffffff0 }), { status: 'ok', windows: [] });
  assert.ok(['ok', 'app_gone'].includes((await run({ op: 'appInfo', pid: process.pid })).status));
  // AX aimed at our own process runs in-process on the worker thread and crashed
  // Electron (SIGSEGV in its AXManualAccessibility handler): it must be refused.
  assert.equal((await run({ op: 'elementAt', x: 10, y: 10, pid: process.pid })).status, 'self_process');

  // Fixture: a real NSSecureTextField holding a known secret, owned by osascript.
  const dialog = spawn('/usr/bin/osascript', ['-e',
    `display dialog "Pointer context verifier — closes itself" default answer "${SECRET}" with hidden answer giving up after 30`], { stdio: 'ignore' });
  try {
    let window = null;
    for (let i = 0; i < 50 && !window; i++) {
      await sleep(100);
      window = (await run({ op: 'windows', pid: dialog.pid })).windows?.[0] || null;
    }
    assert.ok(window, 'fixture dialog window did not appear');
    const info = await run({ op: 'appInfo', pid: dialog.pid });
    assert.equal(info.status, 'ok');
    assert.match(info.executable, /osascript$/);

    if (!permissions.accessibility) {
      skipped.push('secure field / hung app (Accessibility not granted to this process)');
      assert.equal((await run({ op: 'elementAt', x: 1, y: 1, pid: dialog.pid })).status, 'accessibility_required');
    } else {
      const { x, y, width, height } = window.bounds;
      let secure = null;
      let readable = 0;
      for (let py = y + 4; py < y + height && !secure; py += 8) {
        for (let px = x + 4; px < x + width && !secure; px += 8) {
          const raw = await addon.run(JSON.stringify({ op: 'elementAt', x: px, y: py, pid: dialog.pid }));
          assert.ok(!raw.includes(SECRET), `secret leaked at (${px}, ${py})`);
          const result = JSON.parse(raw);
          assert.ok(['ok', 'timeout'].includes(result.status), result.status);
          if (result.element) readable++;
          if (result.element?.role === 'AXSecureTextField' || result.element?.subrole === 'AXSecureTextField') secure = result.element;
        }
      }
      assert.ok(readable > 0, 'no AX element was readable inside the fixture window');
      assert.ok(secure, 'secure text field not found in fixture');
      assert.equal(secure.value, '[redacted]');
      assert.equal(secure.redacted, true);
      assert.ok(Array.isArray(secure.ancestors) && secure.ancestors.length > 0, 'ancestors missing');
      assert.ok(secure.ancestors.length <= 4 && secure.siblings.length <= 8, 'ancestor/sibling bounds');

      // A stopped process can never answer AX messages: the read must give up fast.
      const centre = { x: secure.frame.x + secure.frame.width / 2, y: secure.frame.y + secure.frame.height / 2 };
      process.kill(dialog.pid, 'SIGSTOP');
      try {
        const started = Date.now();
        const hung = await run({ op: 'elementAt', ...centre, pid: dialog.pid });
        const elapsed = Date.now() - started;
        assert.ok(elapsed < 600, `hung app read took ${elapsed} ms`);
        assert.ok(['timeout', 'ok'].includes(hung.status));
        if (hung.status === 'ok' && hung.element) assert.equal(hung.complete, false, 'a hung read must not claim completeness');
        console.log(`hung app read: ${hung.status} in ${elapsed} ms`);
      } finally { process.kill(dialog.pid, 'SIGCONT'); }
    }

    if (!permissions.screenRecording || !permissions.captureSupported) {
      skipped.push('capture (Screen Recording not granted or macOS < 14)');
    } else {
      const { x, y, width, height } = window.bounds;
      const point = { x: x + width * 0.3, y: y + height * 0.6 };
      const shot = await run({ op: 'capture', windowId: window.windowId, ...point, cropWidth: 200, cropHeight: 100, maxEdge: 300 });
      assert.equal(shot.status, 'ok', shot.status);
      assert.equal(shot.pointInside, true);
      assert.ok(shot.scale >= 1, 'pixel scale');
      const png = Buffer.from(shot.crop.png, 'base64');
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      // The crosshair sits exactly on the requested point, in crop pixels and in screen points.
      const rect = shot.crop.rect;
      assert.ok(Math.abs(rect.x + shot.crop.point.x / shot.scale - point.x) < 1, 'crop x mapping');
      assert.ok(Math.abs(rect.y + shot.crop.point.y / shot.scale - point.y) < 1, 'crop y mapping');
      assert.ok(shot.crop.point.x >= 0 && shot.crop.point.x <= shot.crop.width && shot.crop.point.y >= 0 && shot.crop.point.y <= shot.crop.height);
      assert.ok(Math.max(shot.window.width, shot.window.height) <= 300, 'window thumbnail respects maxEdge');
      const noWindow = await run({ op: 'capture', windowId: window.windowId, ...point, includeWindow: false });
      assert.equal(noWindow.window, null);
      assert.equal((await run({ op: 'capture', windowId: 0xfffffff0, x: 0, y: 0 })).status, 'window_gone');
    }
  } finally {
    dialog.kill('SIGKILL');
  }

  const liveIndex = process.argv.indexOf('--live');
  if (liveIndex !== -1) {
    const x = Number(process.argv[liveIndex + 1]), y = Number(process.argv[liveIndex + 2]);
    assert.ok(Number.isFinite(x) && Number.isFinite(y), 'usage: --live X Y');
    const hit = await run({ op: 'windowAt', x, y });
    const element = hit.window ? await run({ op: 'elementAt', x, y, pid: hit.window.pid }) : null;
    const app = hit.window ? await run({ op: 'appInfo', pid: hit.window.pid }) : null;
    console.log(JSON.stringify({ window: hit.window, app, element }, null, 2));
  }

  for (const item of skipped) console.log(`skipped: ${item}`);
  console.log('Pointer context native qualification passed. No UI actions were performed.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
