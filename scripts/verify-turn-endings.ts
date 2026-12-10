import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  __setTurnEndingsFileForTests,
  persistedTurnEndedAt,
  recordTurnEnded,
  recordTurnRunning,
} from '../lib/turn-endings';
import { readCliSession } from '../lib/sessions';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-turn-endings-'));
const store = path.join(dir, 'turn-endings.json');
__setTurnEndingsFileForTests(store);
const writeStore = (records: Record<string, unknown>) => fs.writeFileSync(store, JSON.stringify({ version: 1, records }));

try {
  // Ended markers are durable: another process (or this one after a restart) reads them from disk.
  recordTurnEnded('claude', 'ended-session', 1_000);
  assert.equal(persistedTurnEndedAt('claude', 'ended-session'), 1_000);
  assert.deepEqual(JSON.parse(fs.readFileSync(store, 'utf8')).records['claude:ended-session'], { state: 'ended', endedAt: 1_000 });
  const child = spawnSync(process.execPath, ['-e', `
    const { __setTurnEndingsFileForTests, persistedTurnEndedAt } = require(${JSON.stringify(path.resolve('lib/turn-endings.ts'))});
    __setTurnEndingsFileForTests(${JSON.stringify(store)});
    process.stdout.write(String(persistedTurnEndedAt('claude', 'ended-session')));
  `], { encoding: 'utf8' });
  assert.equal(child.stdout, '1000', `a fresh process reads the marker (${child.stderr})`);

  // Only transcript-observed providers are persisted.
  recordTurnEnded('codex', 'codex-session', 2_000);
  assert.equal(persistedTurnEndedAt('codex', 'codex-session'), null);

  // A running marker of a live foreign process is still running.
  writeStore({ 'claude:foreign': { state: 'running', ownerPid: 999_999, since: 1 } });
  assert.equal(persistedTurnEndedAt('claude', 'foreign', () => true), null, 'a live owner keeps its turn running');

  // A running marker whose owner exited (crash/quit/restart) becomes "ended now" once, durably.
  const before = Date.now();
  const crashedEnd = persistedTurnEndedAt('claude', 'foreign', () => false);
  assert.ok(crashedEnd !== null && crashedEnd >= before, 'a dead owner settles the turn');
  assert.equal(persistedTurnEndedAt('claude', 'foreign', () => true), crashedEnd, 'the settlement is persisted, not recomputed');

  // A running marker left by this process (with no live registry turn) is stale.
  recordTurnRunning('claude', 'own-stale');
  assert.ok(persistedTurnEndedAt('claude', 'own-stale', () => true) !== null);

  // Corrupt or foreign-version files are tolerated and replaced on the next write.
  fs.writeFileSync(store, '{not json');
  assert.equal(persistedTurnEndedAt('claude', 'ended-session'), null);
  recordTurnEnded('claude', 'after-corrupt', 3_000);
  assert.equal(persistedTurnEndedAt('claude', 'after-corrupt'), 3_000);

  // Bounded: the newest 512 records are kept.
  const records: Record<string, unknown> = {};
  for (let index = 0; index < 600; index += 1) records[`claude:bulk-${index}`] = { state: 'ended', endedAt: index };
  writeStore(records);
  recordTurnEnded('claude', 'newest', 9_999);
  const kept = Object.keys(JSON.parse(fs.readFileSync(store, 'utf8')).records);
  assert.equal(kept.length, 512);
  assert.equal(kept.at(-1), 'claude:newest');
  assert.ok(!kept.includes('claude:bulk-0'), 'the oldest records are dropped');

  // End to end: a Claude transcript Cortex left mid-turn in a process that has
  // since exited reads as settled, while a later external write is observed.
  const sessionId = 'crashed-claude-session';
  const transcript = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'hi' } })}\n`);
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(transcript, past, past);
  writeStore({ [`claude:${sessionId}`]: { state: 'running', ownerPid: 2_147_483_000, since: past.getTime() } });
  assert.equal(readCliSession(transcript).activeTurn, false, 'a crashed Cortex turn does not lock the session');
  const later = new Date(Date.now() + 10_000);
  fs.appendFileSync(transcript, `${JSON.stringify({ type: 'user', uuid: 'u2', message: { role: 'user', content: 'external' } })}\n`);
  fs.utimesSync(transcript, later, later);
  assert.equal(readCliSession(transcript).activeTurn, true, 'a later external write is still observed');

  // The registry writes running and ended markers for Claude turns.
  const turn = registerActiveTurn({ turnId: 'turn-endings-registry', provider: 'claude' });
  turn.markSessionResumable('registry-session');
  assert.equal(JSON.parse(fs.readFileSync(store, 'utf8')).records['claude:registry-session'].state, 'running');
  unregisterActiveTurn('turn-endings-registry');
  assert.equal(JSON.parse(fs.readFileSync(store, 'utf8')).records['claude:registry-session'].state, 'ended');
} finally {
  __setTurnEndingsFileForTests(null);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Turn endings verification passed.');
