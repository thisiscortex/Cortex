#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { qualifiedPythonForVerifier } from '../lib/verification-platform.mjs';

const root = process.cwd();
const python = qualifiedPythonForVerifier();
const daemon = spawn(python.command, [...python.args, path.join(root, 'scripts/voice_conversion_daemon.py'), '--daemon', '--fake'], {
  cwd: root,
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});
let stderr = '';
let exited = null;
daemon.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-16_384); });
const exitPromise = new Promise((resolve, reject) => {
  daemon.once('error', (error) => reject(new Error(`Could not start qualified Python ${python.command}: ${error.message}`)));
  daemon.once('exit', (code, signal) => {
    exited = { code, signal };
    resolve(exited);
  });
});
let buffered = Buffer.alloc(0);
const nextChunk = () => new Promise((resolve, reject) => {
  if (exited) {
    reject(new Error(`Voice conversion daemon exited early (${exited.code ?? exited.signal}): ${stderr.trim() || 'no diagnostics'}`));
    return;
  }
  const timer = setTimeout(() => finish(new Error(`Voice conversion daemon produced no frame for 10s: ${stderr.trim() || 'no diagnostics'}`)), 10_000);
  const onData = (chunk) => finish(null, chunk);
  const onError = (error) => finish(new Error(`Voice conversion daemon stdout failed: ${error.message}`));
  const onExit = (code, signal) => finish(new Error(`Voice conversion daemon exited early (${code ?? signal}): ${stderr.trim() || 'no diagnostics'}`));
  function finish(error, chunk) {
    clearTimeout(timer);
    daemon.stdout.off('data', onData);
    daemon.stdout.off('error', onError);
    daemon.off('exit', onExit);
    if (error) reject(error);
    else resolve(chunk);
  }
  daemon.stdout.once('data', onData);
  daemon.stdout.once('error', onError);
  daemon.once('exit', onExit);
});
const readFrame = async () => {
  while (true) {
    if (buffered.length >= 4) {
      const headerBytes = buffered.readUInt32BE(0);
      if (buffered.length >= 4 + headerBytes) {
        const header = JSON.parse(buffered.subarray(4, 4 + headerBytes).toString('utf8'));
        const total = 4 + headerBytes + header.payloadBytes;
        if (buffered.length >= total) {
          const payload = buffered.subarray(4 + headerBytes, total);
          buffered = buffered.subarray(total);
          return { header, payload };
        }
      }
    }
    const chunk = await nextChunk();
    buffered = Buffer.concat([buffered, chunk]);
  }
};
const send = (header, payload = Buffer.alloc(0)) => {
  const body = Buffer.from(JSON.stringify({ version: 1, payloadBytes: payload.length, ...header }));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(body.length);
  daemon.stdin.write(Buffer.concat([prefix, body, payload]));
};
const ready = await readFrame();
assert.equal(ready.header.op, 'ready');
const pcm = Buffer.from([0, 0, 255, 127, 0, 128, 1, 0]);
send({ id: 'one', op: 'convert', streamId: 'bench', generation: 0, sequence: 0, sampleRate: 24000, channels: 1 }, pcm);
const converted = await readFrame();
assert.equal(converted.header.op, 'result');
assert.deepEqual(converted.payload, pcm);
send({ id: 'bad', op: 'convert', streamId: 'bench', generation: 0, sequence: 2, sampleRate: 24000, channels: 1 }, pcm);
const rejected = await readFrame();
assert.equal(rejected.header.code, 'stale-or-skipped-sequence');
send({ id: 'reset', op: 'reset', streamId: 'bench', generation: 0 });
assert.equal((await readFrame()).header.op, 'result');
send({ id: 'after-reset', op: 'convert', streamId: 'bench', generation: 1, sequence: 0, sampleRate: 24000, channels: 1 }, pcm);
assert.deepEqual((await readFrame()).payload, pcm);
send({ id: 'shutdown', op: 'shutdown' });
assert.equal((await readFrame()).header.op, 'result');
const terminal = await exitPromise;
assert.equal(terminal.code, 0, `Voice conversion daemon failed: ${stderr}`);
console.log('voice-conversion-bench: fake protocol pass');
