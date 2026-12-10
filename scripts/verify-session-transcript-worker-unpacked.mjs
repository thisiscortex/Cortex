#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function regularFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(directory, entry.name));
}

function macApplications(directory) {
  const found = [];
  const visit = (current, depth) => {
    if (depth > 3 || !fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (!entry.isDirectory()) continue;
      if (entry.name.endsWith('.app')) found.push(candidate);
      else if (entry.name !== 'node_modules' && entry.name !== 'resources') visit(candidate, depth + 1);
    }
  };
  visit(directory, 0);
  return found;
}

function unpackedRoots(directory) {
  const found = [];
  const visit = (current, depth) => {
    if (depth > 4 || !fs.existsSync(current)) return;
    if (fs.existsSync(path.join(current, 'resources', 'standalone'))) {
      found.push(current);
      return;
    }
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'resources') visit(path.join(current, entry.name), depth + 1);
    }
  };
  visit(directory, 0);
  return found;
}

function one(candidates, description) {
  assert.equal(candidates.length, 1, `Expected exactly one ${description}; set CORTEX_UNPACKED_APP to select it.`);
  return candidates[0];
}

const distRoot = path.resolve(process.env.CORTEX_UNPACKED_DIST_DIR || 'dist-electron');
const explicitRoot = process.env.CORTEX_UNPACKED_APP ? path.resolve(process.env.CORTEX_UNPACKED_APP) : null;
let executable;
let standaloneRoot;

if (process.platform === 'darwin') {
  const application = explicitRoot || one(macApplications(distRoot), `macOS app in ${distRoot}`);
  standaloneRoot = path.join(application, 'Contents', 'Resources', 'standalone');
  executable = one(regularFiles(path.join(application, 'Contents', 'MacOS')), `macOS executable in ${application}`);
} else {
  const application = explicitRoot || one(unpackedRoots(distRoot), `unpacked application in ${distRoot}`);
  standaloneRoot = path.join(application, 'resources', 'standalone');
  const candidates = regularFiles(application).filter((candidate) => (
    process.platform === 'win32' ? candidate.toLowerCase().endsWith('.exe') : fs.statSync(candidate).mode & 0o111
  ));
  executable = one(candidates, `Electron executable in ${application}`);
}

const parserVerifier = path.join(standaloneRoot, 'scripts', 'verify-session-transcript-parser-artifact.mjs');
const workerVerifier = path.join(standaloneRoot, 'scripts', 'session-transcripts', 'generated', 'verify-worker-host.mjs');
assert(fs.lstatSync(executable).isFile(), `Unpacked Electron executable is missing: ${executable}`);
assert(fs.lstatSync(parserVerifier).isFile(), `Packaged parser artifact verifier is missing: ${parserVerifier}`);
assert(fs.lstatSync(workerVerifier).isFile(), `Packaged worker host verifier is missing: ${workerVerifier}`);

function runVerifier(verifier, args = []) {
  const result = spawnSync(executable, [verifier, ...args], {
    cwd: standaloneRoot,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Packaged verifier failed (${result.status}): ${verifier}\n${result.stdout || ''}${result.stderr || ''}`);
  }
  console.log(result.stdout.trim());
}

runVerifier(parserVerifier, ['--artifact-only']);
runVerifier(workerVerifier);
console.log(`Unpacked Electron parser and worker verification passed using ${executable}.`);
