#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const asar = require('@electron/asar');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const APP_DIR = path.resolve(
  process.env.CORTEX_PACKAGED_APP ||
    path.join(ROOT, 'dist-electron', 'mac-arm64', 'Cortex.app'),
);
const RESOURCES_DIR = path.join(APP_DIR, 'Contents', 'Resources');
const APP_ASAR = path.join(RESOURCES_DIR, 'app.asar');
const STANDALONE_DIR = path.join(RESOURCES_DIR, 'standalone');

const asarFiles = [
  'electron/main.js',
  'electron/computer-control-main.js',
  'electron/macro-hud.html',
  'electron/macro-hud-preload.js',
];

const standaloneFiles = [
  'scripts/computer-mcp/recorder.mjs',
  'scripts/computer-mcp/server.mjs',
  'scripts/verify-macro-hud-smoke.mjs',
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function extractAsarFile(file) {
  try {
    return asar.extractFile(APP_ASAR, file);
  } catch (err) {
    throw new Error(`Missing ${file} in app.asar: ${err.message || err}`);
  }
}

function assertContains(buffer, needle, file) {
  const text = buffer.toString('utf8');
  assert(text.includes(needle), `${file} does not include expected text: ${needle}`);
}

function main() {
  assert(fs.existsSync(APP_DIR), `Packaged app not found: ${APP_DIR}`);
  assert(fs.existsSync(APP_ASAR), `app.asar not found: ${APP_ASAR}`);
  assert(fs.existsSync(STANDALONE_DIR), `standalone resources not found: ${STANDALONE_DIR}`);

  for (const file of asarFiles) {
    const buffer = extractAsarFile(file);
    assert(buffer.length > 0, `${file} in app.asar is empty`);
    console.log(`app.asar:${file} ${buffer.length} bytes`);
  }

  assertContains(extractAsarFile('electron/main.js'), 'macro-hud.html', 'electron/main.js');
  assertContains(extractAsarFile('electron/main.js'), '.macro-live.json', 'electron/main.js');
  assertContains(extractAsarFile('electron/main.js'), 'Replay complete', 'electron/main.js');
  assertContains(extractAsarFile('electron/main.js'), 'macro-hud:stop-recording', 'electron/main.js');
  assertContains(extractAsarFile('electron/macro-hud.html'), 'window.macroHud?.onStatus', 'electron/macro-hud.html');
  assertContains(extractAsarFile('electron/macro-hud.html'), 'Stop</button>', 'electron/macro-hud.html');
  assertContains(extractAsarFile('electron/macro-hud-preload.js'), 'macro-hud:status', 'electron/macro-hud-preload.js');
  assertContains(extractAsarFile('electron/macro-hud-preload.js'), 'macro-hud:stop-recording', 'electron/macro-hud-preload.js');

  for (const file of standaloneFiles) {
    const target = path.join(STANDALONE_DIR, file);
    assert(fs.existsSync(target), `Missing packaged standalone file: ${target}`);
    const size = fs.statSync(target).size;
    assert(size > 0, `Packaged standalone file is empty: ${target}`);
    console.log(`standalone:${file} ${size} bytes`);
  }

  const recorder = fs.readFileSync(path.join(STANDALONE_DIR, 'scripts/computer-mcp/recorder.mjs'), 'utf8');
  const server = fs.readFileSync(path.join(STANDALONE_DIR, 'scripts/computer-mcp/server.mjs'), 'utf8');
  assert(recorder.includes('.macro-live.json'), 'packaged recorder does not include live status writer');
  assert(server.includes('.replay-state.json'), 'packaged server does not include replay state writer');
  assert(server.includes('describeStepForHud'), 'packaged server does not include HUD step descriptions');

  console.log('Packaged macro HUD verification passed.');
}

try {
  main();
} catch (err) {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
}
