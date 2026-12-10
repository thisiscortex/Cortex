import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChildTurnError, runChildTurn } from '../lib/child-turn/run';
import { cleanupCouncilSessions, stage1CollectResponses, type CouncilRunContext } from '../lib/council/run';
import type { CouncilMember } from '../lib/council/types';
import type { Engine, RunTurnInput } from '../lib/engines/types';
import { ensureCortexSessionMetadata, readCortexSessionMetadata } from '../lib/session-metadata/store';
import { tryAcquireSessionTurn } from '../lib/session-turn-gate';
import { activeRunningTurnSnapshot, hasActiveTurnForProvider } from '../lib/turn-control-registry';

const running = () => activeRunningTurnSnapshot();
const opts = (turnId: string, draftId = `draft:${turnId}`, controller = new AbortController()) =>
  ({ provider: 'claude' as const, turnId, draftId, label: `Test ${turnId}`, controller });

// Lifecycle: listed as running (and blocking CLI updates) only while it runs.
{
  let during = 0; let blocked = false;
  const out = await runChildTurn(opts('t-life'), async (child) => {
    child.begin();
    during = running().filter((item) => item.label === 'Test t-life').length;
    blocked = hasActiveTurnForProvider('claude');
    return 'done';
  });
  assert.equal(out, 'done');
  assert.equal(during, 1, 'turn is listed as running while it runs');
  assert.equal(blocked, true, 'a running child blocks provider CLI updates');
  assert.equal(running().filter((item) => item.label === 'Test t-life').length, 0, 'unregistered afterwards');
  assert.equal(hasActiveTurnForProvider('claude'), false);
  const lease = tryAcquireSessionTurn('claude', 'draft:t-life', 'again');
  assert.ok(lease, 'lease released after success');
  lease.release();
}

// A busy draft id refuses before the provider is ever asked.
{
  const held = tryAcquireSessionTurn('claude', 'draft:busy', 'holder');
  assert.ok(held);
  let called = false;
  await assert.rejects(
    runChildTurn(opts('t-busy', 'draft:busy'), async () => { called = true; return 1; }),
    (error: unknown) => error instanceof ChildTurnError && error.code === 'session_busy',
  );
  assert.equal(called, false);
  assert.equal(running().length, 0, 'a refused turn never registers');
  held.release();
}

// The lease follows the provider's canonical id, and is freed on failure too.
{
  let collided = true;
  await assert.rejects(runChildTurn(opts('t-adopt'), async (child) => {
    child.engineControl.onSessionIdentified('canonical-1');
    collided = tryAcquireSessionTurn('claude', 'canonical-1', 'other') === null;
    throw new Error('provider failed');
  }), /provider failed/);
  assert.equal(collided, true, 'canonical id is leased while the turn runs');
  const free = tryAcquireSessionTurn('claude', 'canonical-1', 'later');
  assert.ok(free, 'canonical lease released after a failure');
  free.release();
  assert.equal(running().length, 0);
}

// A canonical id already owned by another turn is a collision, never a success.
{
  const other = tryAcquireSessionTurn('claude', 'canonical-2', 'other');
  assert.ok(other);
  await assert.rejects(
    runChildTurn(opts('t-collide'), async (child) => { child.engineControl.onSessionResumable('canonical-2'); return 'late'; }),
    (error: unknown) => error instanceof ChildTurnError && error.code === 'session_busy',
  );
  other.release();
  assert.equal(running().length, 0);
}

// A collision that stops the turn is reported as session_busy, not as a cancellation.
{
  const other = tryAcquireSessionTurn('claude', 'canonical-3', 'other');
  assert.ok(other);
  const controller = new AbortController();
  await assert.rejects(runChildTurn(opts('t-collide-abort', 'draft:t-collide-abort', controller), async (child) => {
    child.begin();
    child.engineControl.onSessionResumable('canonical-3'); // collides: the host stops this turn
    // The collision already aborted the signal, as it would for a real engine that then rejects with an interrupt.
    assert.equal(controller.signal.aborted, true, 'the collision stops the turn');
    throw new Error('interrupted by stop');
  }), (error: unknown) => error instanceof ChildTurnError && error.code === 'session_busy');
  other.release();
  assert.equal(running().length, 0);
}

// Council members go through the same runner.
{
  const members: CouncilMember[] = [
    { id: 'm1', provider: 'claude', model: 'm-claude' },
    { id: 'm2', provider: 'codex', model: 'm-codex' },
  ];
  const seen: RunTurnInput[] = [];
  const labelsDuring: string[] = [];
  const engine = (name: string): Engine => ({
    runTurn: async (input: RunTurnInput) => {
      seen.push(input);
      labelsDuring.push(...running().map((item) => item.label));
      input.control?.onSessionIdentified?.(`${name}-session`);
      return { reply: `reply from ${name}`, slug: `${name}-slug`, sessionId: `${name}-session` };
    },
  } as unknown as Engine);
  const ctx: CouncilRunContext = {
    cwd: os.tmpdir(), signal: new AbortController().signal, emit: () => {}, createdSessions: [],
    engineFor: (provider) => engine(provider),
  };
  const results = await stage1CollectResponses('q', members, ctx);
  assert.deepEqual(results.map((item) => item.response).sort(), ['reply from claude', 'reply from codex']);
  assert.ok(labelsDuring.includes('Council: claude') && labelsDuring.includes('Council: codex'), 'members are listed as running turns');
  for (const input of seen) {
    assert.deepEqual(input.sessionMetadataOrigin, { kind: 'council' });
    assert.equal(input.providerBrowserAccess, 'disabled');
    assert.equal(input.computerControl, false);
    assert.equal(input.obsidian, false);
  }
  assert.equal(ctx.createdSessions.length, 2, 'persisted member sessions are recorded for cleanup');
  assert.equal(running().length, 0, 'no member left registered');

  // Council-level Stop reaches every member's provider turn.
  const stop = new AbortController();
  let engineSignalAborted = false;
  const slow: Engine = {
    runTurn: (input: RunTurnInput) => new Promise((_, reject) => {
      input.signal?.addEventListener('abort', () => { engineSignalAborted = true; reject(new Error('aborted')); }, { once: true });
    }),
  } as unknown as Engine;
  const stopCtx: CouncilRunContext = { cwd: os.tmpdir(), signal: stop.signal, emit: () => {}, createdSessions: [], engineFor: () => slow };
  const pending = stage1CollectResponses('q', members.slice(0, 1), stopCtx);
  setTimeout(() => stop.abort(), 20);
  assert.deepEqual(await pending, []);
  assert.equal(engineSignalAborted, true, 'council abort reaches the provider turn');
  assert.equal(running().length, 0);
}

// A member that persists a session and then fails or is stopped still has it deleted.
{
  const deleted: string[] = [];
  const failing: Engine = {
    runTurn: async (input: RunTurnInput) => { input.control?.onSessionIdentified?.('orphan-session'); throw new Error('stopped mid-turn'); },
    listProjects: () => [{ slug: 'the-slug', label: 'x', sessions: [{ sessionId: 'orphan-session', title: 't', mtime: 0 }] }],
    getSessionFilePath: () => null,
    deleteSession: (slug: string, sessionId: string) => { deleted.push(`${slug}/${sessionId}`); },
  } as unknown as Engine;
  const ctx: CouncilRunContext = { cwd: os.tmpdir(), signal: new AbortController().signal, emit: () => {}, createdSessions: [], engineFor: () => failing };
  assert.deepEqual(await stage1CollectResponses('q', [{ id: 'm1', provider: 'claude', model: 'm' }], ctx), []);
  assert.deepEqual(ctx.createdSessions, [{ provider: 'claude', slug: '', sessionId: 'orphan-session' }]);
  cleanupCouncilSessions(ctx.createdSessions, () => failing);
  assert.deepEqual(deleted, ['the-slug/orphan-session'], 'the orphaned session is found by id and deleted');
  assert.equal(running().length, 0);
}

// Every origin a writer can record must be readable back.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-child-turn-meta-'));
  try {
    const cwd = path.join(root, 'project'); fs.mkdirSync(cwd);
    for (const kind of ['delegation', 'council'] as const) {
      const identity = { provider: 'claude' as const, sessionId: `sess-${kind}`, providerHome: path.join(root, 'home'), root: path.join(root, 'meta') };
      const written = ensureCortexSessionMetadata({ ...identity, slug: 'project', cwd, origin: { kind } });
      assert.equal(written?.origin.kind, kind, `${kind} metadata is written`);
      assert.equal(readCortexSessionMetadata(identity)?.origin.kind, kind, `${kind} metadata reads back`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

console.log('child turn verification passed');
