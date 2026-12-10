#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {};
const timeoutMs = Number(process.env.CORTEX_VERIFY_MATRIX_TIMEOUT_MS || 180_000);
const requested = process.argv.find((value) => value.startsWith('--category='))?.split('=')[1] || 'hermetic';
const requestedNames = process.argv.find((value) => value.startsWith('--names='))?.slice('--names='.length).split(',').filter(Boolean) || null;
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
const outputDir = path.join(root, '.cortex-run', 'docv2-verification', stamp);
fs.mkdirSync(outputDir, { recursive: true });

const explicitArtifact = new Set([
  'verify:bundle-budget', 'verify:macho-arch', 'verify:main-merge-readiness',
  'verify:release-candidate', 'verify:windows-local-release',
  'verify:local-concierge-call-audio-release', 'verify:voice-live-release',
  'verify:callbot-release',
]);

function category(name) {
  if (explicitArtifact.has(name) || /packag(?:ed|ing)|unpacked|:electron$/.test(name)) return 'artifact';
  if (/(?:^|[:-])live(?:$|[:-])|e2e|fullflow|realtime-relay$|external-codex-live/.test(name)) return 'live';
  if (/electron-dev-(?:fast-)?smoke|integrated-titlebar/.test(name)) return 'interactive';
  if (/:soak$|:full$/.test(name)) return 'soak';
  return 'hermetic';
}

function safeName(name) {
  return name.replace(/[^a-zA-Z0-9_.-]+/g, '_');
}

function runVerifier(name) {
  return new Promise((resolve) => {
    const startedAt = new Date().toISOString();
    const logFile = path.join(outputDir, `${safeName(name)}.log`);
    const log = fs.createWriteStream(logFile, { flags: 'wx', mode: 0o600 });
    const child = spawn('bun', ['run', name], {
      cwd: root,
      env: { ...process.env, CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let tail = '';
    const record = (chunk) => {
      log.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32') child.kill();
        else process.kill(-child.pid, 'SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          if (process.platform === 'win32') child.kill('SIGKILL');
          else process.kill(-child.pid, 'SIGKILL');
        } catch {}
      }, 2000).unref();
    }, timeoutMs);
    timer.unref?.();
    child.on('error', (error) => {
      clearTimeout(timer);
      log.end();
      resolve({ name, status: 'failed', code: null, signal: null, timedOut, startedAt, endedAt: new Date().toISOString(), logFile: path.relative(root, logFile), tail: error.message });
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      log.end();
      resolve({ name, status: code === 0 && !timedOut ? 'passed' : timedOut ? 'timeout' : 'failed', code, signal, timedOut, startedAt, endedAt: new Date().toISOString(), logFile: path.relative(root, logFile), tail });
    });
  });
}

const all = Object.keys(scripts).filter((name) => name.startsWith('verify:')).sort();
const selected = requestedNames ? all.filter((name) => requestedNames.includes(name)) : all.filter((name) => category(name) === requested);
const deferred = all.filter((name) => category(name) !== requested).map((name) => ({ name, category: category(name) }));
if (process.argv.includes('--list')) {
  const counts = {};
  for (const name of all) counts[category(name)] = (counts[category(name)] || 0) + 1;
  console.log(JSON.stringify({ total: all.length, counts, selected }, null, 2));
  process.exit(0);
}
const result = { schemaVersion: 1, sourceCommit: '', category: requested, timeoutMs, startedAt: new Date().toISOString(), outputDir: path.relative(root, outputDir), selected: selected.length, total: all.length, results: [], deferred };
try { result.sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch {}
fs.writeFileSync(path.join(outputDir, 'matrix.json'), `${JSON.stringify(result, null, 2)}\n`);

for (let index = 0; index < selected.length; index += 1) {
  const name = selected[index];
  process.stdout.write(`[${index + 1}/${selected.length}] ${name} ... `);
  const row = await runVerifier(name);
  result.results.push(row);
  console.log(row.status.toUpperCase());
  fs.writeFileSync(path.join(outputDir, 'matrix.json'), `${JSON.stringify(result, null, 2)}\n`);
}

result.endedAt = new Date().toISOString();
result.counts = Object.fromEntries(['passed', 'failed', 'timeout'].map((status) => [status, result.results.filter((row) => row.status === status).length]));
fs.writeFileSync(path.join(outputDir, 'matrix.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(`VERIFY_MATRIX_RESULT=${JSON.stringify({ outputDir: result.outputDir, category: requested, ...result.counts })}`);
if (result.counts.failed || result.counts.timeout) process.exitCode = 1;
