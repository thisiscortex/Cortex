import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { GET as getSessionActivity } from '@/app/api/session/activity/route';
import {
  SESSION_ACTIVITY_MAX_ITEMS,
  nextUnseenFinishedKeys,
  sessionActivityKey,
} from '@/lib/session-activity';
import {
  activeSessionActivitySnapshot,
  quarantineSessionTurn,
  tryAcquireSessionTurn,
} from '@/lib/session-turn-gate';
import { registerActiveTurn, unregisterActiveTurn } from '@/lib/turn-control-registry';
import { __setTurnEndingsFileForTests } from '@/lib/turn-endings';

// Keep durable turn markers written by these fixtures out of the repo's state.
__setTurnEndingsFileForTests(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-turn-endings-')), 'turn-endings.json'));

async function readActivity(url = 'http://localhost:3100/api/session/activity') {
  return getSessionActivity(new Request(url));
}

async function main(): Promise<void> {
  const first = tryAcquireSessionTurn('codex', 'same-id', 'activity-first');
  const second = tryAcquireSessionTurn('grok', 'same-id', 'activity-second');
  const quarantine = quarantineSessionTurn('claude', 'quarantined-id', 'activity-quarantine');
  assert.ok(first && second);
  try {
    const snapshot = activeSessionActivitySnapshot();
    assert.deepEqual(snapshot.map((entry) => sessionActivityKey(entry.provider, entry.sessionId)), [
      sessionActivityKey('codex', 'same-id'),
      sessionActivityKey('grok', 'same-id'),
    ], 'snapshot keeps active owners in acquisition order and separates providers');
    assert.ok(snapshot.every((entry) => !('ownerId' in entry) && !('processId' in entry)), 'snapshot omits owner/process authority');
    assert.ok(!snapshot.some((entry) => entry.sessionId === 'quarantined-id'), 'quarantines are not working activity');

    const response = await readActivity();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(body.active, snapshot);
    assert.equal(typeof body.observedAt, 'number');
    assert.ok(body.active.every((entry: Record<string, unknown>) => !('ownerId' in entry) && !('processId' in entry)));

    const malformedQuery = await readActivity('http://localhost:3100/api/session/activity?provider=codex');
    assert.equal(malformedQuery.status, 400, 'activity route accepts no selector/query');
  } finally {
    first?.release();
    second?.release();
    quarantine.release();
  }

  const overflowLeases = Array.from({ length: SESSION_ACTIVITY_MAX_ITEMS + 4 }, (_, index) => {
    const lease = tryAcquireSessionTurn('local', `activity-overflow-${index}`, `activity-overflow-owner-${index}`);
    assert.ok(lease);
    return lease;
  });
  try {
    const response = await readActivity();
    const body = await response.json();
    assert.equal(body.active.length, SESSION_ACTIVITY_MAX_ITEMS, 'route defensively bounds active entries');
  } finally {
    for (const lease of overflowLeases) lease.release();
  }

  assert.deepEqual(activeSessionActivitySnapshot(), [], 'releasing leases clears the activity projection');

  // A brand-new session's first turn never takes a durable-session lease, but
  // it must still read as working once its provider id is known.
  const firstTurn = registerActiveTurn({ turnId: 'activity-first-turn', provider: 'claude' });
  try {
    let body = await (await readActivity()).json();
    assert.equal(body.active.length, 0, 'a first turn without a provider id is not listed');
    firstTurn.markSessionResumable('first-turn-session');
    const duplicate = tryAcquireSessionTurn('claude', 'first-turn-session', 'activity-duplicate');
    assert.ok(duplicate);
    try {
      body = await (await readActivity()).json();
      assert.deepEqual(
        body.active.map((entry: { provider: string; sessionId: string }) => sessionActivityKey(entry.provider as 'claude', entry.sessionId)),
        [sessionActivityKey('claude', 'first-turn-session')],
        'a running first turn is working activity, listed once',
      );
    } finally {
      duplicate.release();
    }
  } finally {
    unregisterActiveTurn('activity-first-turn');
  }
  assert.equal((await (await readActivity()).json()).active.length, 0, 'an ended first turn stops reading as working');

  // The finished dot: a turn ending off screen marks the row until it is viewed.
  const none: ReadonlySet<string> = new Set();
  const a = new Set(['a']);
  const step = (unseen: ReadonlySet<string>, previousWorking: ReadonlySet<string>, working: ReadonlySet<string>, seenKey: string | null) => (
    nextUnseenFinishedKeys({ unseen, previousWorking, working, seenKey })
  );
  assert.deepEqual([...step(none, a, none, null)], ['a'], 'a turn ending off screen is unseen');
  assert.deepEqual([...step(none, a, none, 'b')], ['a'], 'looking at another session does not count');
  assert.equal(step(none, a, none, 'a'), none, 'a turn ending on screen was seen');
  assert.equal(step(none, a, a, null), none, 'a running session is not finished');
  assert.equal(step(none, none, none, null), none, 'a session never seen working gains no dot');
  assert.equal(step(a, none, none, 'b'), a, 'an unrelated change keeps the same set');
  assert.equal(step(a, none, none, 'a').size, 0, 'opening the session clears its dot');
  assert.equal(step(a, none, a, null).size, 0, 'working again replaces the dot');
  console.log('verify-session-sidebar-activity: PASS');
}

void main().catch((error) => {
  console.error('verify-session-sidebar-activity: FAIL', error);
  process.exitCode = 1;
});
