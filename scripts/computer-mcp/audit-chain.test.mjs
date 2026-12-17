import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { appendChainedLine, elapsedMs, verifyChain } from './audit-chain.mjs';

function tmpLog() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-chain-')), 'audit.jsonl');
}

test('appended lines verify clean', () => {
  const log = tmpLog();
  appendChainedLine(log, { tool: 'click', ok: true });
  appendChainedLine(log, { tool: 'type_text', ok: true });
  assert.deepEqual(verifyChain(log), { ok: true, lines: 2 });
});

test('missing log verifies as empty', () => {
  assert.deepEqual(verifyChain(tmpLog()), { ok: true, lines: 0 });
});

test('deleting a line breaks the chain', () => {
  const log = tmpLog();
  appendChainedLine(log, { tool: 'a', ok: true });
  appendChainedLine(log, { tool: 'b', ok: true });
  appendChainedLine(log, { tool: 'c', ok: true });
  const lines = fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.trim());
  fs.writeFileSync(log, `${lines[0]}\n${lines[2]}\n`);
  assert.deepEqual(verifyChain(log), { ok: false, brokenAt: 1 });
});

test('editing a line breaks the chain', () => {
  const log = tmpLog();
  appendChainedLine(log, { tool: 'click', ok: true });
  const tampered = fs.readFileSync(log, 'utf8').replace('"click"', '"type_text"');
  fs.writeFileSync(log, tampered);
  assert.deepEqual(verifyChain(log), { ok: false, brokenAt: 0 });
});

test('elapsedMs measures whole milliseconds floored at zero', () => {
  assert.equal(elapsedMs(1000, 1250), 250);
  assert.equal(elapsedMs(1000, 1000), 0);
  assert.equal(elapsedMs(2000, 1000), 0);
  assert.equal(elapsedMs(Number.NaN, 1000), 0);
  assert.ok(elapsedMs(Date.now() - 5) >= 0);
});

test('chain fields stay JSON readable alongside payload', () => {
  const log = tmpLog();
  const line = appendChainedLine(log, { tool: 'screenshot', ok: true });
  const parsed = JSON.parse(line);
  assert.equal(parsed.tool, 'screenshot');
  assert.ok(typeof parsed.prevHash === 'string' && parsed.prevHash.length > 0);
  assert.ok(typeof parsed.hash === 'string' && parsed.hash.length === 64);
});
