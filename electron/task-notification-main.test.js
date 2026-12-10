'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createTaskNotificationController } = require('./task-notification-main');
const { defaultPreferences } = require('./task-notification-preferences-main');

const TARGET = { type: 'durable', provider: 'codex', slug: 'project', sessionId: 'session-1' };

class FakeNotification extends EventEmitter {
  static supported = true;
  static instances = [];
  static isSupported() { return FakeNotification.supported; }
  constructor(options) { super(); this.options = options; this.shown = false; FakeNotification.instances.push(this); }
  show() { this.shown = true; }
}

function event(overrides = {}) {
  return { seq: 1, kind: 'task_completed', activation: TARGET, label: 'Session name', body: 'Finished the requested work.', emittedAt: Date.now(), ...overrides };
}
function response(payload) { return { ok: true, status: 200, json: async () => payload }; }
function settle() { return new Promise((resolve) => setImmediate(resolve)); }

function makeController({
  payloads,
  permission = () => 'granted',
  preferences = () => defaultPreferences(),
  focused = () => ({ chatFocused: false, surface: null, activation: null, pendingKind: null }),
  inAppResult = true,
  openSession = async () => {},
  playSound = null,
  approveAction = async () => false,
  reportActivity = null,
}) {
  const requests = []; const timers = []; const failures = []; const inApp = []; const sounds = []; const activities = [];
  const controller = createTaskNotificationController({
    Notification: FakeNotification, getAppUrl: () => 'http://localhost:3100/', openSession,
    canDeliver: async () => permission() === 'granted', getFocusedAttention: focused, onDeliveryFailure: (state) => failures.push(state),
    getPreferences: preferences, presentInApp: (value) => { inApp.push(value); return inAppResult; }, playSound: (value) => { sounds.push(value); if (playSound) playSound(value); },
    reportActivity: (value) => { activities.push(value); if (reportActivity) reportActivity(value); },
    approveAction,
    fetchImpl: async (url) => { requests.push(url); const next = payloads.shift(); if (!next) throw new Error('unexpected poll'); return response(next); },
    setTimeoutImpl: (callback) => { const timer = { callback, unref() {} }; timers.push(timer); return timer; },
    clearTimeoutImpl: (timer) => { timer.cleared = true; }, logger: { warn() {} },
  });
  return { controller, requests, timers, failures, inApp, sounds, activities };
}

test('reports sidebar activity once even when notification delivery is suppressed', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    preferences: () => ({ ...defaultPreferences(), whenFocused: 'off' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
      { latestSeq: 2, reset: false, events: [] },
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll(); await ctx.controller.poll();
  assert.equal(ctx.activities.length, 1);
  assert.equal(ctx.activities[0].body, 'Finished the requested work.');
  assert.equal(ctx.inApp.length, 0);
  assert.equal(FakeNotification.instances.length, 0);
  ctx.controller.dispose();
});

test('approval action allows once without opening the session', async () => {
  FakeNotification.instances = [];
  let approved = null; let opened = false;
  const action = { type: 'allow_once', token: '00000000-0000-0000-0000-000000000001' };
  const ctx = makeController({
    approveAction: async (value) => { approved = value; return true; },
    openSession: async () => { opened = true; },
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, kind: 'approval_required', action })] },
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.deepEqual(FakeNotification.instances[0].options.actions, [{ type: 'button', text: 'Allow once' }]);
  FakeNotification.instances[0].emit('action', { actionIndex: 0 }); await settle();
  assert.deepEqual(approved, action);
  assert.equal(opened, false);
  ctx.controller.dispose();
});

test('baselines first, then shows fixed completion copy and activates only the bounded target', async () => {
  FakeNotification.instances = [];
  let opened = null;
  const ctx = makeController({
    payloads: [{ latestSeq: 5, reset: false, events: [] }, { latestSeq: 6, reset: false, events: [event({ seq: 6 })] }],
    openSession: async (activation, pendingKind) => { opened = { activation, pendingKind }; },
  });
  ctx.controller.start(); await settle();
  assert.equal(FakeNotification.instances.length, 0, 'historical notifications are baseline only');
  await ctx.controller.poll();
  assert.deepEqual(FakeNotification.instances[0].options, { title: 'Session name', body: 'Finished the requested work.', silent: true });
  assert.equal(ctx.sounds.length, 1, 'native delivery plays renderer-owned sound once');
  FakeNotification.instances[0].emit('click'); await settle();
  assert.deepEqual(opened, { activation: TARGET, pendingKind: null });
  assert.match(ctx.requests[1], /api\/session\/notifications\?after=5/);
  ctx.controller.dispose();
});

test('requires current granted permission and applies target-aware attention suppression', async () => {
  FakeNotification.instances = [];
  let permission = 'default';
  let focused = { chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: 'approval' };
  const ctx = makeController({
    permission: () => permission,
    preferences: () => ({ ...defaultPreferences(), focusedStyle: 'system' }),
    focused: () => focused,
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
      { latestSeq: 3, reset: false, events: [event({ seq: 3, kind: 'approval_required', label: '' })] },
      { latestSeq: 4, reset: false, events: [event({ seq: 4, kind: 'approval_required', activation: { ...TARGET, sessionId: 'other' }, label: '' })] },
      { latestSeq: 5, reset: false, events: [event({ seq: 5, kind: 'question_required', label: '' })] },
    ],
  });
  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 0, 'default permission never shows native delivery');
  permission = 'granted';
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 0, 'same session visible approval is suppressed');
  await ctx.controller.poll();
  assert.deepEqual(FakeNotification.instances[0].options, { title: 'Codex session', body: 'Open Codex to review the pending action', silent: true });
  await ctx.controller.poll();
  assert.deepEqual(FakeNotification.instances[1].options, { title: 'Codex session', body: 'Open Codex to answer the pending question', silent: true });
  FakeNotification.instances[1].emit('failed');
  assert.deepEqual(ctx.failures, ['failed']);
  ctx.controller.dispose();
});

test('suppresses a completion only when its exact session is the focused chat', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    preferences: () => ({ ...defaultPreferences(), focusedStyle: 'system' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
      { latestSeq: 3, reset: false, events: [event({ seq: 3, activation: { ...TARGET, sessionId: 'session-2' } })] },
    ],
  });

  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 0, 'viewing A suppresses A completion');
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 1, 'viewing A must not suppress B completion');
  ctx.controller.dispose();
});

test('focused preference matrix routes only allowed events to in-app delivery', async () => {
  for (const whenFocused of ['off', 'other-sessions', 'all']) {
    for (const sameSession of [true, false]) {
      for (const kind of ['task_completed', 'approval_required', 'question_required']) {
        FakeNotification.instances = [];
        const activation = sameSession ? TARGET : { ...TARGET, sessionId: 'session-2' };
        const pendingKind = kind === 'approval_required' ? 'approval' : kind === 'question_required' ? 'question' : null;
        const ctx = makeController({
          preferences: () => ({ ...defaultPreferences(), whenFocused }),
          focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind }),
          payloads: [
            { latestSeq: 1, reset: false, events: [] },
            { latestSeq: 2, reset: false, events: [event({ seq: 2, kind, activation, label: '' })] },
          ],
        });
        ctx.controller.start(); await settle(); await ctx.controller.poll();
        const expected = whenFocused === 'all' || (whenFocused === 'other-sessions' && !sameSession);
        assert.equal(ctx.inApp.length, expected ? 1 : 0, `${whenFocused}/${sameSession ? 'same' : 'other'}/${kind}`);
        assert.equal(FakeNotification.instances.length, 0, 'in-app style never constructs a native notification');
        assert.equal(ctx.sounds.length, expected ? 1 : 0, 'sound follows delivered notifications exactly once');
        ctx.controller.dispose();
      }
    }
  }
});

test('in-app completion payload keeps the bounded label without formatted copy', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    preferences: () => ({ ...defaultPreferences(), whenFocused: 'all' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, label: 'Project/claude-sessions' })] },
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.equal(ctx.inApp[0].label, 'Project/claude-sessions');
  assert.equal('title' in ctx.inApp[0], false);
  assert.equal(ctx.inApp[0].body, 'Finished the requested work.');
  ctx.controller.dispose();
});

test('popup and HUD focus never lose an allowed notification behind the workspace', async () => {
  FakeNotification.instances = [];
  const popup = makeController({
    focused: () => ({ chatFocused: true, surface: 'popup', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, activation: { ...TARGET, sessionId: 'other' } })] },
    ],
  });
  popup.controller.start(); await settle(); await popup.controller.poll();
  assert.equal(popup.inApp.length, 0);
  assert.equal(FakeNotification.instances.length, 1, 'popup-focused other-session event falls back to native');
  popup.controller.dispose();

  FakeNotification.instances = [];
  const hud = makeController({
    focused: () => ({ chatFocused: true, surface: 'hud', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
    ],
  });
  hud.controller.start(); await settle(); await hud.controller.poll();
  assert.equal(hud.inApp.length, 0);
  assert.equal(FakeNotification.instances.length, 0, 'same-session HUD event remains suppressed');
  hud.controller.dispose();
});

test('failed in-app presentation falls back to native delivery and one sound', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    inAppResult: false,
    preferences: () => ({ ...defaultPreferences(), whenFocused: 'all' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.equal(ctx.inApp.length, 1);
  assert.equal(FakeNotification.instances.length, 1);
  assert.equal(ctx.sounds.length, 1);
  ctx.controller.dispose();
});

test('a sound failure after native delivery is not recorded as an OS delivery failure', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    playSound: () => { throw new Error('audio unavailable'); },
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 1);
  assert.equal(FakeNotification.instances[0].shown, true);
  assert.equal(ctx.sounds.length, 1);
  assert.deepEqual(ctx.failures, []);
  ctx.controller.dispose();
});

test('native permission is read once per batch and never for an in-app-only batch', async () => {
  FakeNotification.instances = [];
  let nativeReads = 0;
  const native = makeController({
    permission: () => { nativeReads += 1; return 'granted'; },
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 4, reset: false, events: [
        event({ seq: 2 }),
        event({ seq: 3, kind: 'approval_required' }),
        event({ seq: 4, kind: 'question_required' }),
      ] },
    ],
  });
  native.controller.start(); await settle(); await native.controller.poll();
  assert.equal(nativeReads, 1);
  assert.equal(FakeNotification.instances.length, 3);
  native.controller.dispose();

  nativeReads = 0;
  const inApp = makeController({
    permission: () => { nativeReads += 1; return 'granted'; },
    preferences: () => ({ ...defaultPreferences(), whenFocused: 'all' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2 })] },
    ],
  });
  inApp.controller.start(); await settle(); await inApp.controller.poll();
  assert.equal(nativeReads, 0);
  assert.equal(inApp.inApp.length, 1);
  inApp.controller.dispose();
});

test('one failing event is dropped without replaying earlier deliveries', async () => {
  FakeNotification.instances = [];
  let focusReads = 0;
  const batch = { latestSeq: 4, reset: false, events: [
    event({ seq: 2, activation: { ...TARGET, sessionId: 'one' } }),
    event({ seq: 3, activation: { ...TARGET, sessionId: 'two' } }),
    event({ seq: 4, activation: { ...TARGET, sessionId: 'three' } }),
  ] };
  const ctx = makeController({
    preferences: () => ({ ...defaultPreferences(), whenFocused: 'all' }),
    focused: () => {
      focusReads += 1;
      if (focusReads === 2) throw new Error('fixture focus failure');
      return { chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null };
    },
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      batch,
      batch,
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.equal(ctx.inApp.length, 2, 'events before and after the failing event are delivered');
  await ctx.controller.poll();
  assert.equal(ctx.inApp.length, 2, 'the same batch is not replayed');
  ctx.controller.dispose();
});

test('native permission rejection fails closed and advances the cursor', async () => {
  FakeNotification.instances = [];
  const batch = { latestSeq: 2, reset: false, events: [event({ seq: 2 })] };
  const ctx = makeController({
    permission: () => { throw new Error('fixture permission failure'); },
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      batch,
      batch,
    ],
  });
  ctx.controller.start(); await settle(); await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 0);
  assert.equal(ctx.controller.status().cursor, 2);
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 0);
  ctx.controller.dispose();
});

test('a recreated server feed is re-read from its start instead of silently skipped', async () => {
  // Electron main keeps its cursor while the Next server restarts, and the new
  // server's feed numbers from 1 again. A cursor-only protocol filters the new
  // events against the old cursor, gets nothing back, and jumps past them.
  FakeNotification.instances = [];
  const ctx = makeController({
    payloads: [
      { epoch: 'feed-a', latestSeq: 57, reset: false, events: [] },
      // A turn completed on the restarted server before this poll; the server
      // filtered its events against the stale cursor 57 and returned none.
      { epoch: 'feed-b', latestSeq: 1, reset: false, events: [] },
      { epoch: 'feed-b', latestSeq: 1, reset: false, events: [event({ seq: 1 })] },
    ],
  });
  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  await ctx.controller.poll();
  assert.match(ctx.requests[2], /after=0(?:&|$)/, 'the new feed is re-read from its start');
  assert.equal(FakeNotification.instances.length, 1, 'the completion that landed after the restart is delivered');
  ctx.controller.dispose();
});

test('an unchanged feed epoch keeps normal cursor delivery without replays', async () => {
  FakeNotification.instances = [];
  const ctx = makeController({
    payloads: [
      { epoch: 'feed-a', latestSeq: 3, reset: false, events: [] },
      { epoch: 'feed-a', latestSeq: 4, reset: false, events: [event({ seq: 4 })] },
      { epoch: 'feed-a', latestSeq: 4, reset: false, events: [] },
    ],
  });
  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 1);
  assert.match(ctx.requests[2], /after=4(?:&|$)/);
  ctx.controller.dispose();
});

test('app alerts show the app text under its name, even in the chat they belong to', async () => {
  FakeNotification.instances = [];
  let opened = null;
  const alert = { appId: 'fomo', title: 'STONK liquidity pulled', body: 'Liquidity fell to $40,000.' };
  const ctx = makeController({
    preferences: () => ({ ...defaultPreferences(), focusedStyle: 'system' }),
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, kind: 'app_alert', label: 'fomo', alert })] },
    ],
    openSession: async (activation, pendingKind) => { opened = { activation, pendingKind }; },
  });
  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  assert.deepEqual(FakeNotification.instances[0].options, { title: 'fomo: STONK liquidity pulled', body: 'Liquidity fell to $40,000.', silent: true });
  FakeNotification.instances[0].emit('click'); await settle();
  assert.deepEqual(opened, { activation: TARGET, pendingKind: null }, 'clicking opens the bound session');
  ctx.controller.dispose();
});

test('app alerts reach the in-app toast with their text, honour the kind switch, and malformed ones are dropped', async () => {
  FakeNotification.instances = [];
  const alert = { appId: 'fomo', title: 'Holders up', body: '' };
  const on = makeController({
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: null, pendingKind: null }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 4, reset: false, events: [
        event({ seq: 2, kind: 'app_alert', label: 'fomo', alert }),
        event({ seq: 3, kind: 'app_alert', label: 'fomo', alert: { appId: 'fomo', title: '', body: 'x' } }),
        event({ seq: 4, kind: 'task_completed', alert }),
      ] },
    ],
  });
  on.controller.start(); await settle();
  await on.controller.poll();
  assert.equal(on.inApp.length, 1, 'an empty title or text on another kind is refused');
  assert.equal(on.inApp[0].kind, 'app_alert');
  assert.deepEqual(on.inApp[0].alert, { title: 'Holders up', body: '' });
  on.controller.dispose();

  const off = makeController({
    preferences: () => ({ ...defaultPreferences(), kinds: { ...defaultPreferences().kinds, app_alert: false } }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, kind: 'app_alert', label: 'fomo', alert })] },
    ],
  });
  off.controller.start(); await settle();
  await off.controller.poll();
  assert.equal(FakeNotification.instances.length + off.inApp.length, 0, 'switching app alerts off silences them');
  off.controller.dispose();
});

test('ChatGPT dot messages show the dot and its text, open the dot, and never pass for a session', async () => {
  FakeNotification.instances = [];
  let opened = null;
  const DOT = { type: 'dot', dotId: 'dot-1' };
  const ctx = makeController({
    focused: () => ({ chatFocused: true, surface: 'workspace', activation: TARGET, pendingKind: null }),
    preferences: () => ({ ...defaultPreferences(), focusedStyle: 'system' }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 4, reset: false, events: [
        event({ seq: 2, kind: 'dot_message', activation: DOT, label: 'Orbit', body: 'Your Codex task finished.' }),
        event({ seq: 3, kind: 'task_completed', activation: DOT }),
        event({ seq: 4, kind: 'dot_message', activation: TARGET, label: 'Orbit', body: 'x' }),
      ] },
    ],
    openSession: async (activation, pendingKind) => { opened = { activation, pendingKind }; },
  });
  ctx.controller.start(); await settle();
  await ctx.controller.poll();
  assert.equal(FakeNotification.instances.length, 1, 'a dot target on a session kind, or a session target on a dot kind, is refused');
  assert.deepEqual(FakeNotification.instances[0].options, { title: 'Orbit', body: 'Your Codex task finished.', silent: true });
  FakeNotification.instances[0].emit('click'); await settle();
  assert.deepEqual(opened, { activation: DOT, pendingKind: null });
  ctx.controller.dispose();

  const off = makeController({
    preferences: () => ({ ...defaultPreferences(), kinds: { ...defaultPreferences().kinds, dot_message: false } }),
    payloads: [
      { latestSeq: 1, reset: false, events: [] },
      { latestSeq: 2, reset: false, events: [event({ seq: 2, kind: 'dot_message', activation: DOT, label: 'Orbit', body: 'hi' })] },
    ],
  });
  off.controller.start(); await settle();
  await off.controller.poll();
  assert.equal(FakeNotification.instances.length + off.inApp.length, 1, 'switching dot messages off silences them');
  off.controller.dispose();
});

test('app alert hints shape presentation only while the user allows it', () => {
  const { presentationFor } = require('./task-notification-main');
  const preferences = { sound: { id: 'builtin:chime', volume: 0.5 }, placement: 'auto', alertDurationSec: 12, allowAppStyling: true };
  const alert = (hints) => ({ kind: 'app_alert', alert: { appId: 'fomo', title: 't', body: '', hints } });
  assert.deepEqual(presentationFor(alert({ placement: 'top-left', sound: 'bell', durationSec: 20 }), preferences), {
    sound: { id: 'builtin:bell', volume: 0.5 }, placement: 'top-left', durationSec: 20,
  });
  assert.deepEqual(presentationFor(alert({ placement: 'top-left', sound: 'bell' }), { ...preferences, allowAppStyling: false }), {
    sound: { id: 'builtin:chime', volume: 0.5 }, placement: 'auto', durationSec: 12,
  }, 'styling off: the user settings apply');
  assert.equal(presentationFor(alert({ sound: 'bell' }), { ...preferences, sound: { id: 'none', volume: 0.5 } }).sound.id, 'none', 'a hint never un-mutes');
  assert.equal(presentationFor(alert({ sound: 'none' }), preferences).sound.id, 'none', 'an app may ask for silence');
  assert.deepEqual(presentationFor(alert({ placement: 'middle', sound: 'file:///x.wav', durationSec: 999 }), preferences), {
    sound: { id: 'builtin:chime', volume: 0.5 }, placement: 'auto', durationSec: 12,
  }, 'unknown hint values are ignored');
  assert.deepEqual(presentationFor({ kind: 'task_completed' }, { ...preferences, placement: 'top-right' }), {
    sound: { id: 'builtin:chime', volume: 0.5 }, placement: 'top-right',
  }, 'other kinds follow the user placement and keep their fixed duration');
});
