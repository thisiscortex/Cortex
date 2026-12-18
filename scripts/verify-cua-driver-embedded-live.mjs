#!/usr/bin/env node
// Live acceptance test for the embedded-host path: drives Cortex's own
// createCuaDriverController against the REAL installed driver, through the
// real EmbeddedCuaDriverHost, with only the Electron utilityProcess faked out
// (this runs under plain node, not Electron).
//
// Complements scripts/verify-cua-driver-tools.mjs, which checks the tool-name
// contract, and scripts/verify-cua-driver-service.mjs, which checks the same
// controller against a fake host. This one is the only check that proves the
// SDK, the pinned binary, and Cortex's wiring actually work together.
//
// Usage: node scripts/verify-cua-driver-embedded-live.mjs

import { createRequire } from 'node:module';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { createCuaDriverController } = require('../electron/cua-driver-main.js');
const { resolveCuaDriverInstall } = require('../electron/cua-driver-resolve.js');

let failures = 0;
function check(label, ok, detail) {
  process.stdout.write(`${ok ? 'ok' : 'FAIL'} - ${label}${detail ? ` (${detail})` : ''}\n`);
  if (!ok) failures += 1;
}

/**
 * Electron's utilityProcess.fork, approximated with child_process.fork. The
 * service module talks over `process.parentPort`, so bridge that to the child
 * process message channel here rather than changing the service for testing.
 */
function forkServiceLikeUtilityProcess(modulePath, args, options) {
  const shimPath = path.join(os.tmpdir(), `cua-parentport-shim-${process.pid}.mjs`);
  fs.writeFileSync(shimPath, `
    // Queue IPC received while the service imports its MCP dependencies.
    // Dropping the first call here produces a spurious 20s status timeout.
    const pending = [];
    let listener;
    process.on('message', (data) => {
      if (listener) listener({ data });
      else pending.push(data);
    });
    process.parentPort = {
      postMessage: (message) => process.send(message),
      on: (event, handler) => {
        if (event !== 'message') return;
        listener = handler;
        for (const data of pending.splice(0)) handler({ data });
      },
    };
    await import(${JSON.stringify(pathToFileURL(modulePath).href)});
  `);
  const child = fork(shimPath, args, {
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  child.once('exit', () => fs.rmSync(shimPath, { force: true }));
  return {
    postMessage: (message) => child.send(message),
    on: (event, handler) => child.on(event, handler),
    kill: () => child.kill(),
    pid: child.pid,
  };
}

const dataDir = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i');
const driverRoot = path.join(dataDir, 'apps', 'cua-driver');
const install = resolveCuaDriverInstall({
  driverRoot,
  receiptKeyFile: path.join(dataDir, 'security', 'cua-driver', 'cua-driver-install-receipts.key'),
  descriptorFile: path.join(process.cwd(), 'addons', 'cua-driver', 'runtime-descriptor.json'),
});

if (!install.installed) {
  process.stdout.write('SKIP verify-cua-driver-embedded-live: no verified driver install found\n');
  process.exit(0);
}

check('the resolver picks the bare CLI binary for the embedded host', !install.driverBinary.includes('.app/'), install.driverBinary);

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-embedded-live-'));
const controller = createCuaDriverController({
  resolveInstall: () => install,
  // Mirrors electron/main.js: a filesystem socket path off Windows, and no
  // socketPath at all on Windows, where the daemon listens on a named pipe and
  // rejects a `.sock` path outright ("Windows socket_path must be a named pipe
  // path"). The SDK mints its own per-launch pipe name when this is omitted.
  ...(process.platform === 'win32'
    ? {}
    : { socketPath: path.join(stateRoot, 'run', 'cua-driver.sock') }),
  // No session-policy.json in this temp root: standard mode, so the check
  // below exercises an ordinary read against a real desktop.
  driverRoot: stateRoot,
  hostBundleId: 'com.github.Electron',
  logger: (entry, extra) => process.stdout.write(`  [cua] ${entry} ${extra ? JSON.stringify(extra) : ''}\n`),
  forkUtilityProcess: forkServiceLikeUtilityProcess,
  resolveMutationEnabled: () => false,
});

const identity = { provider: 'claude', slug: 'embedded-live', sessionId: 'session' };
try {
  const status = await controller.call(identity, { action: 'status' });
  check('status reaches the real driver through the embedded host', status?.driverTool === 'health_report');

  const windows = await controller.call(identity, { action: 'list_windows' });
  const list = windows?.result?.structuredContent?.windows;
  check('list_windows returns a real window list', Array.isArray(list) && list.length > 0, `${list?.length} windows`);

  const targetId = process.env.CORTEX_CUA_TEST_WINDOW_ID;
  const captureCandidates = list
    .filter((entry) => !targetId || String(entry.window_id) === targetId)
    .filter((entry) => entry.pid > 0 && entry.window_id > 0 && entry.is_on_screen)
    // Real desktop discovery also returns untitled helper and system windows.
    // Prefer user-facing windows, but retain all valid targets as fallbacks.
    .sort((left, right) => {
      const score = (entry) => Number(Boolean(entry.title)) + Number(Boolean(entry.app_name));
      return score(right) - score(left);
    });
  let target = null;
  let ax = null;
  const rejectedCandidates = [];
  for (const candidate of captureCandidates.slice(0, 20)) {
    try {
      const candidateAx = await controller.call(identity, {
        action: 'capture',
        mode: 'ax',
        pid: candidate.pid,
        windowId: candidate.window_id,
      });
      if (typeof candidateAx?.result?.structuredContent?.tree_markdown === 'string') {
        target = candidate;
        ax = candidateAx;
        break;
      }
      rejectedCandidates.push(`${candidate.app_name || candidate.pid}:${candidate.window_id}:no-tree`);
    } catch (error) {
      rejectedCandidates.push(`${candidate.app_name || candidate.pid}:${candidate.window_id}:${error.code || error.message}`);
    }
  }
  if (target) {
    const structured = ax?.result?.structuredContent || {};
    // The whole point of include_screenshot:false on the ax path: no image
    // bytes should cross the IPC boundary for a text-only capture.
    const hasImage = (ax?.result?.content || []).some((block) => block?.type === 'image');
    check('capture mode=ax returns an AX tree', typeof structured.tree_markdown === 'string');
    check('capture mode=ax retains structured elements for semantic actions',
      Array.isArray(structured.elements) && (!structured.elements.length
        || structured.elements.some((item) => typeof item.element_token === 'string' && item.element_token.length > 0)));
    check('capture mode=ax carries no screenshot payload', !hasImage && !structured.screenshot_png_b64);

    const som = await controller.call(identity, { action: 'capture', mode: 'som', pid: target.pid, windowId: target.window_id })
      .then((value) => value, (error) => ({ _error: error.code || error.message }));
    const somStructured = som?.result?.structuredContent || {};
    const somImage = somStructured.screenshot_png_b64;
    if (somStructured.screenshot_error || somStructured.screenshot_frame_valid === false) {
      // Expected on a host that has not been granted Screen Recording yet.
      // What matters is that this degrades to a truthful AX-only response
      // rather than failing the call outright.
      check('capture mode=som degrades cleanly when the host lacks screen capture',
        !som._error && typeof somStructured.tree_markdown === 'string',
        JSON.stringify(somStructured.screenshot_error) || 'frame not provable');
    } else {
      check('capture mode=som normalizes a downscaled image into structuredContent', typeof somImage === 'string' && somImage.length > 0,
        somImage ? `${Math.round((somImage.length * 3) / 4 / 1024)} KB` : 'missing');
      const png = Buffer.from(somImage || '', 'base64');
      check('native PNG dimensions match the action coordinate space', png.length >= 24
        && png.readUInt32BE(16) === somStructured.cortex_screenshot_width
        && png.readUInt32BE(20) === somStructured.cortex_screenshot_height
        && Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) <= 1280
        && somStructured.cortex_coordinate_scale_x === 1 && somStructured.cortex_coordinate_scale_y === 1);
      check('capture mode=som drops the driver\'s oversized raw image block',
        !(som?.result?.content || []).some((block) => block?.type === 'image'));
    }
  } else if (!targetId && captureCandidates.length === 0) {
    process.stdout.write('  (no on-screen window available to capture; skipping capture checks)\n');
  } else {
    check('at least one user-facing window supports AX capture', false, rejectedCandidates.join(', '));
  }

  const mutation = await controller.call(identity, { action: 'click', pid: 1, windowId: 1, x: 0, y: 0 }).then(() => null, (error) => error);
  check('mutation stays refused while the flag is off', mutation?.code === 'mutation_disabled', mutation?.code);
} finally {
  await controller.dispose();
  fs.rmSync(stateRoot, { recursive: true, force: true });
}

process.stdout.write(failures ? `\ncua-driver embedded live FAIL (${failures})\n` : '\ncua-driver embedded live PASS\n');
process.exit(failures ? 1 : 0);
