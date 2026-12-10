#!/usr/bin/env node
// Windows live end-to-end acceptance for computer use: drives Cortex's own
// createCuaDriverController -- the same object electron/main.js builds -- against
// the real installed driver, through a real read *and* a real mutation.
//
// Complements the other cua-driver verifiers: -service uses a fake driver,
// -tools checks the schema contract, -embedded-live covers the read path. This
// one is the only check that proves a keystroke actually lands in a window.
//
// The target is a disposable WinForms window this script creates, identified by
// an exact unique title. That precaution is load-bearing: an earlier revision
// used Notepad and matched on /notepad|untitled/, which on Windows 11 (where
// Notepad is single-instance, so a freshly spawned pid never owns the window)
// selected a document the user already had open. Nothing here ever falls back
// to a fuzzy title match -- if the window is not found, the run aborts.
//
// Usage: node scripts/verify-cua-driver-windows-e2e.mjs

import { createRequire } from 'node:module';
import { fork, spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { createCuaDriverController } = require('../electron/cua-driver-main.js');
const { resolveCuaDriverInstall } = require('../electron/cua-driver-resolve.js');

if (process.platform !== 'win32') {
  process.stdout.write('SKIP verify-cua-driver-windows-e2e: Windows only\n');
  process.exit(0);
}

let failures = 0;
const check = (label, ok, detail) => {
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} - ${label}${detail ? ` (${detail})` : ''}\n`);
  if (!ok) failures += 1;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Electron's utilityProcess.fork, approximated with child_process.fork. */
function forkServiceLikeUtilityProcess(modulePath, args, options) {
  const shimPath = path.join(os.tmpdir(), `cua-win-e2e-shim-${process.pid}.mjs`);
  fs.writeFileSync(shimPath, `
    const listeners = [];
    process.parentPort = {
      postMessage: (message) => process.send(message),
      on: (event, handler) => { if (event === 'message') listeners.push(handler); },
    };
    process.on('message', (data) => { for (const handler of listeners) handler({ data }); });
    await import(${JSON.stringify(pathToFileURL(modulePath).href)});
  `);
  const child = fork(shimPath, args, { env: { ...process.env, ...options.env }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  child.once('exit', () => fs.rmSync(shimPath, { force: true }));
  return { postMessage: (m) => child.send(m), on: (e, h) => child.on(e, h), kill: () => child.kill(), pid: child.pid };
}

const TARGET_WINDOW_SCRIPT = `
param([Parameter(Mandatory = $true)][string]$Marker)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = $Marker
$form.Width = 700
$form.Height = 400
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$box = New-Object System.Windows.Forms.TextBox
$box.Multiline = $true
$box.Dock = 'Fill'
$box.Font = New-Object System.Drawing.Font('Segoe UI', 14)
$form.Controls.Add($box)
$form.Add_Shown({ $form.Activate(); $box.Focus() })
[System.Windows.Forms.Application]::Run($form)
`;

/**
 * Launched through `Start-Process` rather than spawned directly: a
 * powershell.exe started detached with its stdio ignored never shows the
 * WinForms window at all.
 */
function launchTargetWindow(scriptPath, title) {
  spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${scriptPath}','-Marker','${title}'`,
  ], { stdio: 'ignore' });
}

const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-win-e2e-'));
const evidenceDir = process.env.CORTEX_CUA_EVIDENCE_DIR
  ? path.resolve(process.env.CORTEX_CUA_EVIDENCE_DIR)
  : null;
if (evidenceDir) fs.mkdirSync(evidenceDir, { recursive: true });
const dataDir = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i');
const install = resolveCuaDriverInstall({
  driverRoot: process.env.CORTEX_CUA_DRIVER_ROOT || path.join(dataDir, 'apps', 'cua-driver'),
  receiptKeyFile: path.join(dataDir, 'security', 'cua-driver', 'cua-driver-install-receipts.key'),
  descriptorFile: path.join(import.meta.dirname, '..', 'addons', 'cua-driver', 'runtime-descriptor.json'),
});
if (!install.installed) {
  process.stdout.write('SKIP verify-cua-driver-windows-e2e: no verified driver install found\n');
  fs.rmSync(workRoot, { recursive: true, force: true });
  process.exit(0);
}

const controller = createCuaDriverController({
  resolveInstall: () => install,
  driverRoot: workRoot,
  hostBundleId: 'com.local.cortex',
  logger: (entry, extra) => process.stdout.write(`  [cua] ${entry} ${extra ? JSON.stringify(extra) : ''}\n`),
  forkUtilityProcess: forkServiceLikeUtilityProcess,
  resolveMutationEnabled: () => true,
});
const identity = { provider: 'claude', slug: 'windows-e2e', sessionId: 'session' };

const title = `CortexE2E-${randomUUID().slice(0, 8)}`;
const marker = `cortex-win-e2e-${Date.now()}`;
const scriptPath = path.join(workRoot, 'target-window.ps1');
fs.writeFileSync(scriptPath, TARGET_WINDOW_SCRIPT);

const readTree = async (scope) => {
  const result = await controller.call(identity, { action: 'capture', mode: 'ax', ...scope });
  return JSON.stringify(result?.result?.structuredContent || result?.result?.content || {});
};

let targetPid = null;
try {
  launchTargetWindow(scriptPath, title);

  let target = null;
  let seen = [];
  for (let attempt = 0; attempt < 20 && !target; attempt += 1) {
    await sleep(1000);
    const windows = await controller.call(identity, { action: 'list_windows' });
    seen = windows?.result?.structuredContent?.windows || [];
    target = seen.find((w) => String(w.title) === title) || null;
  }
  check('the driver finds the disposable window by exact title', !!target,
    target ? `${target.pid}:${target.window_id}` : `absent; saw ${seen.length} windows`);
  if (!target) throw new Error('target window not found; refusing to touch any other window');
  targetPid = target.pid;

  const scope = { pid: target.pid, windowId: target.window_id };
  // Geometry is reported under `bounds`; read it rather than assuming flat keys
  // (flat `width`/`height` yield NaN coordinates, which Cortex's own request
  // validation then rejects as invalid_request before the driver ever sees it).
  const geometry = target.bounds || target;
  const clickX = Math.round((geometry.width ?? 0) / 2);
  const clickY = Math.round((geometry.height ?? 0) / 2);
  check('window geometry yields valid window-local coordinates', clickX > 0 && clickY > 0, `${clickX},${clickY}`);

  const captured = await controller.call(identity, { action: 'capture', mode: 'som', ...scope });
  const image = captured?.result?.structuredContent?.screenshot_png_b64;
  check('capture returns a downscaled image for the target window', !!image,
    image ? `${Math.round(image.length / 1024)} KB base64` : 'no image');
  if (image && evidenceDir) {
    fs.writeFileSync(path.join(evidenceDir, 'window.png'), Buffer.from(image, 'base64'));
  }

  const clicked = await controller.call(identity, { action: 'click', ...scope, x: clickX, y: clickY, button: 'left', count: 1 })
    .catch((error) => ({ error: error.message, code: error.code }));
  check('click reaches the target window', !clicked?.error && !clicked?.result?.isError,
    clicked?.error ? `${clicked.code}: ${clicked.error}` : '');

  const typed = await controller.call(identity, { action: 'type', ...scope, text: marker })
    .catch((error) => ({ error: error.message, code: error.code }));
  check('type reaches the target window', !typed?.error && !typed?.result?.isError,
    typed?.error ? `${typed.code}: ${typed.error}` : '');

  await sleep(1200);
  // The real proof: read the text back out of the window's own UIA tree rather
  // than trusting the call's return value, which reports effect "unverifiable".
  const typedTree = await readTree(scope);
  check('the typed text is readable back from the window UIA tree', typedTree.includes(marker), marker);
  if (evidenceDir) {
    fs.writeFileSync(path.join(evidenceDir, 'window-ax.json'), `${typedTree}\n`, 'utf8');
  }

  // Plain keys apply. Verified in both delivery modes because background
  // (PostMessage) and foreground (synthesized global input) are different
  // delivery paths in the driver, and only one of them is exercised above.
  for (const deliveryMode of ['background', 'foreground']) {
    const before = await readTree(scope);
    await controller.call(identity, { action: 'key', ...scope, deliveryMode, keyCombo: 'backspace' });
    await sleep(700);
    check(`a plain key applies with ${deliveryMode} delivery`, (await readTree(scope)) !== before);
  }

  // A modifier combination, which has a prerequisite the other actions do not:
  // the target *control* must hold keyboard focus, not merely belong to the
  // foreground window. Ordinary Windows input semantics, but easy to misread --
  // a combo sent after only background-delivered input is accepted and reported
  // delivered while having no effect, and `bring_to_front` alone does not fix
  // it, because raising a window does not move focus within it. The foreground
  // keystroke above is what establishes that focus, so this must run after it.
  const beforeCombo = await readTree(scope);
  await controller.call(identity, { action: 'key', ...scope, deliveryMode: 'foreground', keyCombo: 'ctrl+a' });
  await sleep(600);
  await controller.call(identity, { action: 'key', ...scope, deliveryMode: 'foreground', keyCombo: 'delete' });
  await sleep(900);
  const afterCombo = await readTree(scope);
  check('a modifier combo (ctrl+a then delete) applies once the control has focus',
    afterCombo !== beforeCombo && !afterCombo.includes(marker));
} catch (error) {
  process.stderr.write(`ERROR: ${error?.message || error}\n`);
  failures += 1;
} finally {
  if (targetPid) {
    try { execFileSync('taskkill', ['/PID', String(targetPid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  }
  await controller.dispose().catch(() => {});
  fs.rmSync(workRoot, { recursive: true, force: true });
}

process.stdout.write(failures === 0 ? '\ncua-driver Windows e2e PASS\n' : `\ncua-driver Windows e2e FAIL (${failures})\n`);
if (failures === 0 && evidenceDir) process.stdout.write(`evidence=${evidenceDir}\n`);
process.exit(failures === 0 ? 0 : 1);
