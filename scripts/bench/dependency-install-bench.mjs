// Compare two manifest/lock snapshots without touching the checkout's modules.
// Usage: node scripts/bench/dependency-install-bench.mjs beforeDir afterDir output.json
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const [beforeInput, afterInput, outputInput] = process.argv.slice(2);
assert(beforeInput && afterInput && outputInput, 'Provide beforeDir, afterDir and output.json');
const snapshots = { before: path.resolve(beforeInput), after: path.resolve(afterInput) };
const args = ['install', '--frozen-lockfile', '--ignore-scripts'];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dependency-bench-'));
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const run = (command, arguments_, cwd) => {
  const result = spawnSync(command, arguments_, { cwd, encoding: 'utf8', timeout: 180_000 });
  assert.equal(result.status, 0, `${command} failed: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
  return result;
};
function tree(directory) {
  let bytes = 0, files = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const child = tree(full);
      bytes += child.bytes; files += child.files;
    } else if (entry.isFile()) {
      bytes += fs.statSync(full).size; files += 1;
    }
  }
  return { bytes, files }; // logical bytes, no symlink targets counted twice
}
const result = {
  schemaVersion: 1, timestamp: new Date().toISOString(),
  environment: { node: process.version, bun: run('bun', ['--version']).stdout.trim(), platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model },
  method: { args, warmupsPerVariant: 1, measuredPairs: 5, order: 'alternating AB/BA', cache: 'existing Bun/package and filesystem caches; downloads, if any, are included', limitations: 'dependency materialization only; lifecycle scripts disabled; not application/provider/Python installation or UI speed' },
  inputs: {}, samples: { before: [], after: [] },
};
for (const [variant, directory] of Object.entries(snapshots)) {
  result.inputs[variant] = Object.fromEntries(['package.json', 'bun.lock'].map(name => [name, hash(fs.readFileSync(path.join(directory, name)))]));
}
function sample(variant, round) {
  const destination = path.join(scratch, `${variant}-${round}`);
  fs.mkdirSync(destination);
  for (const name of ['package.json', 'bun.lock']) fs.copyFileSync(path.join(snapshots[variant], name), path.join(destination, name));
  try {
    const started = performance.now();
    const installed = run('bun', args, destination);
    const elapsedMs = performance.now() - started;
    assert.equal(hash(fs.readFileSync(path.join(destination, 'bun.lock'))), result.inputs[variant]['bun.lock'], 'Frozen install modified the input lock');
    const inventory = tree(path.join(destination, 'node_modules'));
    return { elapsedMs, ...inventory, stdout: installed.stdout.trim(), stderr: installed.stderr.trim() };
  } finally { fs.rmSync(destination, { recursive: true, force: true }); }
}
try {
  result.warmups = { before: sample('before', 'warm'), after: sample('after', 'warm') };
  for (let round = 0; round < 5; round++) {
    for (const variant of round % 2 ? ['after', 'before'] : ['before', 'after']) {
      result.samples[variant].push(sample(variant, round));
      console.log(`${variant} ${round + 1}: ${result.samples[variant].at(-1).elapsedMs.toFixed(2)} ms`);
    }
  }
  result.summary = Object.fromEntries(Object.entries(result.samples).map(([variant, samples]) => {
    const times = samples.map(sample => sample.elapsedMs).sort((a, b) => a - b);
    assert(samples.every(sample => sample.bytes === samples[0].bytes && sample.files === samples[0].files), 'Installed inventory changed between rounds');
    return [variant, { medianMs: times[2], minMs: times[0], maxMs: times[4], bytes: samples[0].bytes, files: samples[0].files }];
  }));
  fs.writeFileSync(path.resolve(outputInput), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result.summary));
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
