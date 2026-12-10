import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-notification-sounds-'));
try {
  execFileSync(process.execPath, [path.resolve('scripts/generate-notification-sounds.mjs'), '--out', temp]);
  const fingerprints = new Set();
  for (const name of ['chime', 'pulse', 'bell']) {
    const expected = fs.readFileSync(path.resolve('public', 'sounds', `${name}.wav`));
    const generated = fs.readFileSync(path.join(temp, `${name}.wav`));
    assert(expected.equals(generated), `${name} must match its generator`);
    assert.equal(expected.toString('ascii', 0, 4), 'RIFF');
    assert.equal(expected.readUInt32LE(24), 44_100);
    assert.equal(expected.readUInt16LE(22), 1);
    assert.equal(expected.readUInt16LE(34), 16);
    const duration = expected.readUInt32LE(40) / 2 / 44_100;
    assert(duration >= 0.25 && duration <= 0.9, `${name} duration ${duration}`);
    let peak = 0;
    for (let offset = 44; offset < expected.length; offset += 2) peak = Math.max(peak, Math.abs(expected.readInt16LE(offset)));
    assert(peak >= 22_500 && peak <= 23_500, `${name} peak ${peak} is not near -3 dBFS`);
    fingerprints.add(expected.subarray(44).toString('base64'));
  }
  assert.equal(fingerprints.size, 3, 'built-in sounds must be distinct');
  console.log('notification sounds: ok');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
