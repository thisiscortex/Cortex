import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { frameIsFresh } from './screen-stream-cache.mjs';
import { appendChainedLine, verifyChain } from './audit-chain.mjs';

test('a frame captured before the last input is not fresh', () => {
  assert.equal(frameIsFresh({ capturedAt: 1_000 }, 0), true, 'no input yet');
  assert.equal(frameIsFresh({ capturedAt: 1_000 }, 900, 250), false, 'inside the capture lag');
  assert.equal(frameIsFresh({ capturedAt: 1_149 }, 900, 250), false);
  assert.equal(frameIsFresh({ capturedAt: 1_150 }, 900, 250), true);
  assert.equal(frameIsFresh({}, 900, 250), false, 'unknown capture time is not trusted');
});

test('cached audit hash keeps the chain valid, including a second writer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-cache-'));
  const log = path.join(dir, 'a.log');
  for (let i = 0; i < 5; i += 1) appendChainedLine(log, { tool: 'click', i });
  assert.deepEqual(verifyChain(log), { ok: true, lines: 5 });
  // Another process appends behind this one's back: the size changes, so the
  // cache must be dropped rather than forking the chain.
  const other = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').pop());
  assert.ok(other.hash);
  fs.appendFileSync(log, `${appendChainedLineText(log)}\n`);
  appendChainedLine(log, { tool: 'type', i: 99 });
  assert.equal(verifyChain(log).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Builds a valid line from a fresh module state, as a second process would.
function appendChainedLineText(log) {
  const tmp = `${log}.other`;
  fs.copyFileSync(log, tmp);
  const line = appendChainedLine(tmp, { tool: 'key', other: true });
  fs.rmSync(tmp);
  return line;
}
