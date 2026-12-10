import assert from 'node:assert/strict';
import {
  publishSessionCompletion,
  publishSessionNotification,
  consumeSessionNotificationAction,
  readSessionNotifications,
  sanitizeSessionCompletionLabel,
  sanitizeSessionCompletionBody,
  SESSION_COMPLETION_FEED_LIMITS,
} from '@/lib/session-completion-feed';
import { GET } from '@/app/api/session/notifications/route';
import { createSessionEventSink } from '@/lib/session-event-sink';

const FEED_KEY = Symbol.for('cortex.sessionNotificationFeed');
function resetFeed(): void { Reflect.deleteProperty(globalThis, FEED_KEY); }
const target = { type: 'durable' as const, provider: 'codex' as const, slug: 'project', sessionId: 'session' };

function assertDotMessages(): void {
  resetFeed();
  const dot = { type: 'dot' as const, dotId: 'dot-1' };
  const shown = publishSessionNotification({ kind: 'dot_message', activation: dot, label: 'Orbit', body: 'Done.\n\nDetails follow.', dedupKey: 'dot:m1' });
  assert.deepEqual(shown?.activation, dot, 'a dot message carries its dot');
  assert.equal(shown?.body, 'Done.', 'only the first paragraph is previewed');
  assert.equal(publishSessionNotification({ kind: 'dot_message', activation: target, label: 'Orbit', dedupKey: 'dot:m2' }), null, 'a dot message never opens a session');
  assert.equal(publishSessionNotification({ kind: 'task_completed', activation: dot, dedupKey: 'dot:m3' }), null, 'a session kind never targets a dot');
  assert.equal(publishSessionNotification({ kind: 'dot_message', activation: { ...dot, extra: 1 } as unknown as typeof dot, dedupKey: 'dot:m4' }), null, 'a dot target has exactly its two fields');
  assert.equal(publishSessionNotification({ kind: 'dot_message', activation: dot, label: 'Orbit', body: 'again', dedupKey: 'dot:m1' }), null, 'one notification per dot message');
  resetFeed();
}

function assertAppAlerts(): void {
  resetFeed();
  const alert = { appId: 'fomo', title: 'STONK\tup 12%', body: `Liquidity ${'x'.repeat(400)}` };
  const shown = publishSessionNotification({ kind: 'app_alert', activation: target, label: 'fomo', alert, dedupKey: 'alert-1' });
  assert.equal(shown?.alert?.title, 'STONK up 12%', 'alert text is one clean line');
  assert.equal(shown?.alert?.body.length, SESSION_COMPLETION_FEED_LIMITS.maxAlertBodyLength, 'alert body is bounded');
  assert.equal(publishSessionNotification({ kind: 'app_alert', activation: target, label: 'fomo', dedupKey: 'alert-2' }), null, 'an app alert needs its text');
  assert.equal(publishSessionNotification({ kind: 'app_alert', activation: target, label: 'fomo', alert: { ...alert, title: ' \n ' }, dedupKey: 'alert-3' }), null, 'an alert with no visible title is dropped');
  const completion = publishSessionNotification({ kind: 'task_completed', activation: target, alert, dedupKey: 'alert-4' });
  assert.equal(completion?.alert, undefined, 'only app alerts carry app text');
  const [read] = readSessionNotifications(0).events;
  assert.deepEqual(read.alert, shown?.alert, 'the alert text reaches readers');
  read.alert!.title = 'changed';
  assert.equal(readSessionNotifications(0).events[0].alert?.title, 'STONK up 12%', 'readers get copies');
  resetFeed();
}

async function assertRouteContract(): Promise<void> {
  resetFeed();
  publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'route-approval' });
  const baseline = await GET(new Request('http://localhost:3100/api/session/notifications'));
  assert.equal(baseline.status, 200);
  assert.equal(baseline.headers.get('cache-control'), 'no-store');
  const { epoch: routeEpoch, ...routeBaseline } = await baseline.json();
  assert.equal(typeof routeEpoch, 'string', 'the route returns the feed epoch');
  assert.deepEqual(routeBaseline, { latestSeq: 1, reset: false, events: [] });
  for (const value of ['-1', '1.5', 'x', '1&after=2']) {
    const response = await GET(new Request(`http://localhost:3100/api/session/notifications?after=${value}`));
    assert.equal(response.status, 400, `reject malformed cursor ${value}`);
  }
  const previousToken = process.env.ELECTRON_TASK_NOTIFICATION_TOKEN;
  process.env.ELECTRON_TASK_NOTIFICATION_TOKEN = 'notification-host-token';
  try {
    assert.equal((await GET(new Request('http://localhost:3100/api/session/notifications'))).status, 403);
    assert.equal((await GET(new Request('http://localhost:3100/api/session/notifications', {
      headers: { 'x-cortex-task-notification-token': 'notification-host-token' },
    }))).status, 200);
  } finally {
    if (previousToken === undefined) delete process.env.ELECTRON_TASK_NOTIFICATION_TOKEN;
    else process.env.ELECTRON_TASK_NOTIFICATION_TOKEN = previousToken;
  }
}

function assertEventSinkAttentionPublication(): void {
  resetFeed();
  const emitted: Uint8Array[] = [];
  const sink = createSessionEventSink({
    controller: { enqueue(value: Uint8Array) { emitted.push(value); } } as unknown as ReadableStreamDefaultController<Uint8Array>,
    encoder: new TextEncoder(),
    liveTurn: { current: null },
    notification: {
      provider: 'codex',
      activation: () => target,
      turnScope: () => 'turn-scope',
    },
  });
  sink({ type: 'approval', id: 'approval-1', kind: 'command', title: 'private command', command: 'private command' });
  sink({ type: 'tool', id: 'ask-1', name: 'AskUserQuestion', input: { questions: [{ question: 'private question', options: [{ label: 'private option' }] }] } });
  sink({ type: 'tool', id: 'bad-ask', name: 'AskUserQuestion', input: { questions: [] } });
  const events = readSessionNotifications(0).events;
  assert.deepEqual(events.map((event) => event.kind), ['approval_required', 'question_required']);
  assert.equal(events[0].action?.type, 'allow_once');
  assert.equal(consumeSessionNotificationAction(events[0].action?.token), 'approval-1');
  assert.equal(consumeSessionNotificationAction(events[0].action?.token), null, 'approval action is one-use');
  assert.equal(events[1].action, undefined, 'questions cannot be answerless-approved from a notification');
  assert.equal(emitted.length, 3, 'notification publication never blocks the owner stream');
}

/**
 * The feed lives in server memory. A reader that outlives the server (Electron
 * main) must be able to tell a recreated feed, numbered from 1 again, apart
 * from one it is merely caught up with.
 */
function assertFeedEpoch(): void {
  resetFeed();
  const baseline = readSessionNotifications(null);
  assert.match(baseline.epoch, /^[0-9a-f-]{36}$/, 'every feed read carries its epoch');
  assert.ok(publishSessionNotification({
    kind: 'task_completed',
    activation: { type: 'durable', provider: 'codex', slug: 'epoch-slug', sessionId: 'epoch-session' },
    dedupKey: 'epoch-dedup',
  }));
  assert.equal(readSessionNotifications(0).epoch, baseline.epoch, 'the epoch is stable while the feed lives');
  assert.equal(readSessionNotifications(0).epoch, readSessionNotifications(1).epoch);
  resetFeed();
  assert.notEqual(readSessionNotifications(null).epoch, baseline.epoch, 'a recreated feed has a new epoch');
  resetFeed();
  // A feed left on globalThis by a module version that predates epochs gains one.
  (globalThis as Record<symbol, unknown>)[FEED_KEY] = { latestSeq: 4, events: [], dedup: new Map() };
  assert.match(readSessionNotifications(null).epoch, /^[0-9a-f-]{36}$/, 'a pre-epoch feed is given an epoch');
  assert.equal(readSessionNotifications(null).latestSeq, 4, 'without losing its position');
  resetFeed();
}

async function main(): Promise<void> {
  const originalNow = Date.now;
  let now = 1_000;
  (Date as unknown as { now: () => number }).now = () => now;
  try {
    resetFeed();
    const completion = publishSessionCompletion({ provider: 'codex', slug: 'project', sessionId: 'session-1', label: '  Session\n\u0000name  ', body: ' First paragraph.\n\nSecond paragraph.', outcome: 'done' });
    assert.deepEqual(completion && { ...completion, emittedAt: undefined }, {
      seq: 1, kind: 'task_completed', activation: { type: 'durable', provider: 'codex', slug: 'project', sessionId: 'session-1' }, label: 'Session name', body: 'First paragraph.', emittedAt: undefined,
    });
    assert.equal(publishSessionCompletion({ provider: 'codex', slug: 'project', sessionId: 'session-1', outcome: 'error' }), null);
    assert.equal(Buffer.byteLength(sanitizeSessionCompletionLabel('越'.repeat(999))), SESSION_COMPLETION_FEED_LIMITS.maxLabelBytes - 2);
    assert.ok(Buffer.byteLength(sanitizeSessionCompletionBody('越'.repeat(999))) <= SESSION_COMPLETION_FEED_LIMITS.maxBodyBytes);
    const approval = publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'approval-id' });
    const question = publishSessionNotification({ kind: 'question_required', activation: { type: 'draft', provider: 'claude', draftId: 'draft-1' }, dedupKey: 'turn:tool-id' });
    assert.equal(approval?.seq, 2);
    assert.equal(question?.seq, 3);
    assert.equal(publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'approval-id' }), null, 'stable approval deduplicates');
    const { epoch: baselineEpoch, ...baselineRead } = readSessionNotifications(null);
    assert.equal(typeof baselineEpoch, 'string');
    assert.deepEqual(baselineRead, { latestSeq: 3, reset: false, events: [] });
    const firstRead = readSessionNotifications(0);
    assert.equal(firstRead.events.length, 3);
    assert.ok(firstRead.events.every((event) => !('prompt' in event) && !('reply' in event) && !('question' in event) && !('options' in event) && !('command' in event) && !('cwd' in event) && !('reason' in event) && !('approval' in event) && !('toolInput' in event) && !('turnId' in event) && !('token' in event)));

    for (let index = 0; index < SESSION_COMPLETION_FEED_LIMITS.maxEvents + 8; index += 1) {
      publishSessionNotification({ kind: 'question_required', activation: target, dedupKey: `retained-${index}` });
    }
    const retained = readSessionNotifications(11);
    assert.equal(retained.events.length, SESSION_COMPLETION_FEED_LIMITS.maxEvents);
    assert.equal(readSessionNotifications(0).reset, true, 'a cursor older than retention resets instead of replaying a storm');

    now += SESSION_COMPLETION_FEED_LIMITS.eventTtlMs + 1;
    assert.equal(readSessionNotifications(retained.latestSeq).events.length, 0, 'TTL removes stale metadata');
    assert.equal(readSessionNotifications(0).reset, true, 'expired cursor resets explicitly');

    // Feed retention is smaller than the dedup window, but a retry of an
    // already-delivered edge must still be suppressed for the full TTL.
    resetFeed();
    assert.ok(publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'ttl-dedup' }));
    for (let index = 0; index <= SESSION_COMPLETION_FEED_LIMITS.maxEvents * 2; index += 1) {
      publishSessionNotification({ kind: 'question_required', activation: target, dedupKey: `ttl-other-${index}` });
    }
    assert.equal(
      publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'ttl-dedup' }),
      null,
      'a dedup key survives feed eviction for the entire TTL',
    );
    now += SESSION_COMPLETION_FEED_LIMITS.eventTtlMs + 1;
    assert.ok(
      publishSessionNotification({ kind: 'approval_required', activation: target, dedupKey: 'ttl-dedup' }),
      'the same key may publish again after TTL expiry',
    );
  } finally {
    (Date as unknown as { now: () => number }).now = originalNow;
    resetFeed();
  }
  await assertRouteContract();
  assertAppAlerts();
  assertDotMessages();
  assertEventSinkAttentionPublication();
  assertFeedEpoch();
  console.log('verify-session-completion-feed: PASS');
}

void main().catch((error) => { console.error('verify-session-completion-feed: FAIL', error); process.exitCode = 1; });
