import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AppServerClient, isBenignWindowsTaskkillRace } from '../lib/engines/codex-app-server';
import {
  hasSessionTurnForProvider,
  quarantineSessionTurn,
  isSessionTurnQuarantined,
  sessionTurnOwner,
  tryAcquireSessionTurn,
} from '../lib/session-turn-gate';

const deadShutdown = quarantineSessionTurn(
  'codex',
  'codex-shutdown-recovery',
  'realtime-native-shutdown:fixture',
  999_999_999,
);
const recoveredAfterShutdown = tryAcquireSessionTurn(
  'codex',
  'codex-shutdown-recovery',
  'typed-after-dead-shutdown',
);
assert.ok(recoveredAfterShutdown, 'a dead shutdown process must not permanently lock the session');
recoveredAfterShutdown.release();
deadShutdown.release();

assert.equal(isBenignWindowsTaskkillRace(
  { code: 128, message: 'Command failed: taskkill /pid 17780 /T /F' },
  '',
  'ERROR: The process with PID 8820 (child process of PID 17780) could not be terminated.\r\nReason: There is no running instance of the task.',
  true,
), true, 'a vanished taskkill child is benign only after the Windows leader is gone');
assert.equal(isBenignWindowsTaskkillRace(
  { code: 128, message: 'Command failed: taskkill /pid 17780 /T /F' },
  '',
  'ERROR: The process with PID 8820 (child process of PID 17780) could not be terminated.\r\nReason: There is no running instance of the task.',
  false,
), false, 'a still-live Windows leader must keep termination proof fail-closed');
assert.equal(isBenignWindowsTaskkillRace(
  { code: 5, message: 'Command failed: taskkill /pid 17780 /T /F' },
  '',
  'ERROR: The process with PID 8820 could not be terminated. Reason: Access is denied.',
  true,
), false, 'Windows access-denied taskkill failures must remain fail-closed');

// A shutdown quarantine with no recorded pid has nothing to re-verify against,
// so holding it would be exactly the permanent block this recovery exists to
// end. Live processes must still be protected, which the pid case above covers.
const pidlessShutdown = quarantineSessionTurn(
  'codex',
  'codex-shutdown-pidless',
  'realtime-native-shutdown:no-pid',
);
const recoveredWithoutPid = tryAcquireSessionTurn(
  'codex',
  'codex-shutdown-pidless',
  'typed-after-pidless-shutdown',
);
assert.ok(recoveredWithoutPid, 'a shutdown quarantine without a pid must not lock the session forever');
recoveredWithoutPid.release();
pidlessShutdown.release();

// Collision quarantines are a different contract and must stay untouched.
const collision = quarantineSessionTurn('codex', 'codex-collision-holds', 'typed-wins:fixture');
assert.equal(
  tryAcquireSessionTurn('codex', 'codex-collision-holds', 'later-owner'),
  null,
  'a collision quarantine must still block until its owner releases it',
);
collision.release();
import {
  NativeRealtimeTurnGate,
  NativePendingHandoffWatchdog,
  NativeTurnCollisionWatchdog,
} from '../lib/voice/realtime-native-turn-gate';
import {
  canStartRealtimeRelayTask,
  appendBoundedRealtimeDelta,
  boundedRealtimeExecutorEvent,
  hasRealtimeReplayGap,
  isValidRealtimeSdp,
  realtimeRelayRequest,
  realtimeSpeechApprovalHandler,
  shouldReapRealtimeSession,
} from '../lib/voice/codex-realtime-session';
import { usesNativeRealtimeExecutor } from '../lib/voice/types';
import {
  REALTIME_RELAY_CALL_LIMIT,
  RELAY_INSTRUCTIONS,
  realtimeRelayCallKey,
  realtimeRelayProcessEnv,
} from '../lib/voice/realtime-relay-tools';

const typed = tryAcquireSessionTurn('claude', 'session-a', 'typed-a');
assert.ok(typed, 'first typed owner should acquire its provider session');
assert.equal(tryAcquireSessionTurn('claude', 'session-a', 'voice-a'), null,
  'voice must not overlap a typed turn on the same durable provider session');
assert.equal(sessionTurnOwner('claude', 'session-a')?.ownerId, 'typed-a');
assert.equal(hasSessionTurnForProvider('claude'), true, 'provider-wide CLI update guard should see the lease');
assert.equal(hasSessionTurnForProvider('kimi'), false);

assert.equal(realtimeRelayCallKey('turn-1', 'call-1'), 'turn-1');
assert.equal(realtimeRelayCallKey('', 'call-only'), 'call-only');
assert.throws(() => realtimeRelayCallKey('', ''), /no valid id/);
assert.throws(() => realtimeRelayCallKey('x'.repeat(257), 'call'), /1-256/);
assert.equal(REALTIME_RELAY_CALL_LIMIT, 256,
  'the bounded retention map must leave enough room for long voice calls');
assert.match(RELAY_INSTRUCTIONS, /Cortex host may speak a sparse\s+concrete milestone/i,
  'the speech relay must know that progress speech is owned by the host');
assert.match(RELAY_INSTRUCTIONS, /While execute_task is running, stay silent/i,
  'the relay must stay silent while the executor owns progress');
assert.match(RELAY_INSTRUCTIONS, /Do not narrate progress yourself/i,
  'the relay must not duplicate host progress speech');
assert.equal(realtimeRelayRequest({
  namespace: 'cortex_relay',
  tool: 'execute_task',
  arguments: { request: ' inspect the current session ' },
}), 'inspect the current session');
assert.throws(() => realtimeRelayRequest({
  namespace: 'x'.repeat(4 * 1024 * 1024),
  tool: 'y'.repeat(4 * 1024 * 1024),
  arguments: {},
}), (error: unknown) => (
  error instanceof Error
  && error.message === 'Unknown realtime relay tool'
), 'untrusted namespace/tool values must never be reflected into speech-model error context');

const otherSession = tryAcquireSessionTurn('claude', 'session-b', 'voice-b');
const otherProvider = tryAcquireSessionTurn('grok', 'session-a', 'voice-grok');
assert.ok(otherSession, 'different sessions should remain independent');
assert.ok(otherProvider, 'provider is part of the ownership key');

typed.release();
typed.release();
const voice = tryAcquireSessionTurn('claude', 'session-a', 'voice-a');
assert.ok(voice, 'release should let the realtime executor acquire next');
assert.equal(tryAcquireSessionTurn('claude', 'session-a', 'typed-b'), null,
  'typed turns must not overlap an active realtime executor');
assert.equal(tryAcquireSessionTurn('claude', 'session-a', 'context-a'), null,
  'context compaction must share the same durable-session gate');

voice.release();
const context = tryAcquireSessionTurn('claude', 'session-a', 'context-a');
assert.ok(context, 'context compaction should acquire after the provider turn releases');
assert.equal(tryAcquireSessionTurn('claude', 'session-a', 'voice-after-context'), null,
  'realtime execution must not start during context compaction');
context.release();
otherSession.release();
otherProvider.release();
assert.equal(sessionTurnOwner('claude', 'session-a'), null);
assert.equal(hasSessionTurnForProvider('claude'), false);

// A long-lived realtime app-server must remain visible to the provider-wide
// CLI update guard without occupying the durable Codex thread between spoken
// handoffs. The speech-process lease therefore uses its own synthetic key,
// while each native delegated turn claims/releases the canonical session key.
const speechProcess = tryAcquireSessionTurn(
  'codex',
  'realtime-speech:attempt-a',
  'realtime-speech:attempt-a',
);
assert.ok(speechProcess);
const nativeVoiceTurn = tryAcquireSessionTurn('codex', 'codex-thread-a', 'realtime-native:turn-a');
assert.ok(nativeVoiceTurn, 'speech hosting and one native durable turn need independent keys');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-a', 'typed-during-native'), null,
  'typed work must be rejected while native delegated work owns the durable thread');
nativeVoiceTurn.release();
const typedBetweenHandoffs = tryAcquireSessionTurn('codex', 'codex-thread-a', 'typed-between-handoffs');
assert.ok(typedBetweenHandoffs,
  'typed work must remain available while the realtime call is open but no native handoff is running');
typedBetweenHandoffs.release();
speechProcess.release();
assert.equal(hasSessionTurnForProvider('codex'), false);

const startupGate = NativeRealtimeTurnGate.claimStartup('codex-thread-start', 'native-start');
assert.ok(startupGate, 'native realtime must claim the durable thread before resume/arming');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-start', 'typed-during-arming'), null);
startupGate.releaseStartupIfIdle();
const typedAfterArming = tryAcquireSessionTurn('codex', 'codex-thread-start', 'typed-after-arming');
assert.ok(typedAfterArming, 'an armed but idle call must not occupy the durable thread');
typedAfterArming.release();
startupGate.releaseAll();

const voiceWins = NativeRealtimeTurnGate.claimStartup('codex-thread-voice-wins', 'native-voice-wins');
assert.ok(voiceWins);
voiceWins.releaseStartupIfIdle();
assert.equal(voiceWins.handoff('handoff-a'), true);
assert.equal(voiceWins.turnStarted('turn-a'), 'owned');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-voice-wins', 'typed-loses'), null,
  'voice-started-first must reject a racing typed turn');
assert.equal(voiceWins.turnStarted('turn-a'), 'duplicate');
voiceWins.turnCompleted('turn-a');
const typedAfterVoice = tryAcquireSessionTurn('codex', 'codex-thread-voice-wins', 'typed-after-voice');
assert.ok(typedAfterVoice, 'turn/completed must release the native delegation lease');
typedAfterVoice.release();

const unprovenCompletionGate = NativeRealtimeTurnGate.claimStartup(
  'codex-thread-unproven-completion',
  'native-unproven-completion',
);
assert.ok(unprovenCompletionGate);
unprovenCompletionGate.releaseStartupIfIdle();
assert.equal(unprovenCompletionGate.handoff('handoff-unproven'), true);
assert.equal(unprovenCompletionGate.turnStarted('turn-owned'), 'owned');
unprovenCompletionGate.turnCompleted('');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-unproven-completion', 'typed-after-empty'), null,
  'turn/completed without an id must not release an owned native turn');
unprovenCompletionGate.turnCompleted('turn-other');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-unproven-completion', 'typed-after-mismatch'), null,
  'turn/completed for a different id must not release an owned native turn');
unprovenCompletionGate.turnCompleted('turn-owned');
const typedAfterProvenCompletion = tryAcquireSessionTurn(
  'codex',
  'codex-thread-unproven-completion',
  'typed-after-proven-completion',
);
assert.ok(typedAfterProvenCompletion,
  'only a matching non-empty terminal id may release the native turn');
typedAfterProvenCompletion.release();

const distinctTurnGate = NativeRealtimeTurnGate.claimStartup(
  'codex-thread-distinct-native-turns',
  'native-distinct-turns',
);
assert.ok(distinctTurnGate);
distinctTurnGate.releaseStartupIfIdle();
assert.equal(distinctTurnGate.handoff('handoff-a'), true);
assert.equal(distinctTurnGate.turnStarted('turn-a'), 'owned');
assert.equal(distinctTurnGate.handoff('handoff-b'), true);
assert.equal(distinctTurnGate.turnStarted('turn-b'), 'fatal-collision',
  'a second distinct native turn must close the child instead of sharing one lease');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-distinct-native-turns', 'typed-before-close'), null);
distinctTurnGate.releaseAll(); // mirrors immediate markClosed() disposal
const typedAfterDistinctClose = tryAcquireSessionTurn(
  'codex',
  'codex-thread-distinct-native-turns',
  'typed-after-close',
);
assert.ok(typedAfterDistinctClose);
typedAfterDistinctClose.release();

const typedWins = tryAcquireSessionTurn('codex', 'codex-thread-typed-wins', 'typed-wins');
assert.ok(typedWins);
const collisionGate = NativeRealtimeTurnGate.claimStartup('codex-thread-typed-wins', 'native-collision');
assert.equal(collisionGate, null,
  'native resume/arming must fail before touching a thread already owned by typed/context work');
const laterGate = NativeRealtimeTurnGate.claimStartup('codex-thread-typed-wins-armed', 'native-collision-later');
assert.ok(laterGate);
laterGate.releaseStartupIfIdle();
const laterTyped = tryAcquireSessionTurn('codex', 'codex-thread-typed-wins-armed', 'typed-wins-later');
assert.ok(laterTyped);
assert.equal(laterGate.handoff('handoff-collision'), false);
laterTyped.release();
assert.equal(isSessionTurnQuarantined('codex', 'codex-thread-typed-wins-armed'), true,
  'a typed-wins collision must quarantine the durable thread before its owner releases');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-typed-wins-armed', 'typed-third-writer'), null,
  'a third writer must not enter while the unsafe native turn is being interrupted');
assert.equal(laterGate.turnStarted('turn-collision'), 'collision',
  'a handoff collision must stay latched even if typed work releases before turn/started');
assert.equal(sessionTurnOwner('codex', 'codex-thread-typed-wins-armed'), null,
  'the latched voice collision must not acquire the now-free durable thread');
laterGate.turnCompleted('turn-collision');
assert.equal(isSessionTurnQuarantined('codex', 'codex-thread-typed-wins-armed'), false,
  'the native terminal event must release collision quarantine');
const typedAfterCollisionTerminal = tryAcquireSessionTurn(
  'codex',
  'codex-thread-typed-wins-armed',
  'typed-after-collision-terminal',
);
assert.ok(typedAfterCollisionTerminal);
typedAfterCollisionTerminal.release();
typedWins.release();
laterGate.releaseAll();

const pendingGate = NativeRealtimeTurnGate.claimStartup('codex-thread-pending', 'native-pending');
assert.ok(pendingGate);
pendingGate.releaseStartupIfIdle();
assert.equal(pendingGate.handoff('handoff-without-turn'), true);
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-pending', 'typed-before-timeout'), null);
pendingGate.releasePendingHandoff();
const typedAfterPendingTimeout = tryAcquireSessionTurn('codex', 'codex-thread-pending', 'typed-after-timeout');
assert.ok(typedAfterPendingTimeout, 'a handoff without turn/started must not strand the durable lease');
typedAfterPendingTimeout.release();
pendingGate.releaseAll();

const timedOutPendingGate = NativeRealtimeTurnGate.claimStartup(
  'codex-thread-pending-timeout',
  'native-pending-timeout',
);
assert.ok(timedOutPendingGate);
timedOutPendingGate.releaseStartupIfIdle();
assert.equal(timedOutPendingGate.handoff('handoff-may-be-late'), true);
let pendingHandoffFailedClosed = false;
const pendingHandoffWatchdog = new NativePendingHandoffWatchdog(5);
pendingHandoffWatchdog.arm(() => {
  pendingHandoffFailedClosed = true;
  // Mirrors markClosed() -> disposeSession(): release only as part of closing
  // the dedicated child, never as an optimistic idle transition.
  timedOutPendingGate.releaseAll();
});
await new Promise((resolve) => setTimeout(resolve, 15));
assert.equal(pendingHandoffFailedClosed, true,
  'a handoff without turn/started must fail closed after its safety boundary');
const typedAfterFailedClosedHandoff = tryAcquireSessionTurn(
  'codex',
  'codex-thread-pending-timeout',
  'typed-after-child-close',
);
assert.ok(typedAfterFailedClosedHandoff,
  'disposal after the fail-closed timeout must release the durable lease');
typedAfterFailedClosedHandoff.release();

const watchdogTimeouts: string[] = [];
const watchdog = new NativeTurnCollisionWatchdog(5);
assert.equal(watchdog.arm('completed-collision', (turnId) => watchdogTimeouts.push(turnId)), true);
assert.equal(watchdog.arm('completed-collision', (turnId) => watchdogTimeouts.push(turnId)), false,
  'duplicate turn/started must issue exactly one interrupt/watchdog');
watchdog.complete('completed-collision');
assert.equal(watchdog.arm('lost-completion', (turnId) => watchdogTimeouts.push(turnId)), true);
await new Promise((resolve) => setTimeout(resolve, 15));
assert.deepEqual(watchdogTimeouts, ['lost-completion'],
  'an accepted interrupt without turn/completed must fail closed through its watchdog');
watchdog.clear();

const missingIdFailures: string[] = [];
assert.equal(watchdog.arm('', (turnId) => missingIdFailures.push(turnId)), false);
assert.deepEqual(missingIdFailures, [''],
  'a collision with no interruptable turn id must fail closed immediately');

const errorCollisionOwner = tryAcquireSessionTurn('codex', 'codex-thread-error-collision', 'typed-error-owner');
assert.ok(errorCollisionOwner);
const errorCollisionGate = NativeRealtimeTurnGate.claimStartup(
  'codex-thread-error-collision-armed',
  'native-error-collision',
);
assert.ok(errorCollisionGate);
errorCollisionGate.releaseStartupIfIdle();
const externalErrorOwner = tryAcquireSessionTurn(
  'codex',
  'codex-thread-error-collision-armed',
  'typed-error-owner-armed',
);
assert.ok(externalErrorOwner);
assert.equal(errorCollisionGate.handoff('handoff-error-collision'), false);
externalErrorOwner.release();
assert.equal(errorCollisionGate.hasPendingHandoff(), true,
  'a realtime error after collision must be treated as fail-close, not proof of terminal completion');
assert.equal(tryAcquireSessionTurn('codex', 'codex-thread-error-collision-armed', 'typed-after-error'), null,
  'collision quarantine must survive until terminal disposal');
errorCollisionGate.releaseAll(); // mirrors error path markClosed() disposal
errorCollisionOwner.release();

let relayApprovalCalls = 0;
const approvalHandler = async () => {
  relayApprovalCalls += 1;
  return 'allow' as const;
};
assert.equal(realtimeSpeechApprovalHandler('claude', approvalHandler), undefined,
  'the read-only relay speech shell must never surface an approval to the real UI callback');
assert.equal(realtimeSpeechApprovalHandler('codex', approvalHandler), undefined,
  'the Codex speech relay must not surface approvals; only its durable executor may ask');
assert.equal(usesNativeRealtimeExecutor('codex'), false,
  'Codex realtime must route durable work through the host relay');
assert.equal(relayApprovalCalls, 0);
assert.equal(canStartRealtimeRelayTask({ closed: false, stopping: false, aborted: false }), true);
assert.equal(canStartRealtimeRelayTask({ closed: false, stopping: true, aborted: true }), false,
  'a Stop must block a late relay tool call before it acquires provider ownership');
const boundedDelta = appendBoundedRealtimeDelta('1234', '567890abcdef', 8);
assert.deepEqual(boundedDelta, { completed: ['12345678', '90abcdef'], pending: '' },
  'one oversized provider delta must be split before entering the replay buffer');
const boundedEvent = boundedRealtimeExecutorEvent({
  type: 'tool',
  name: 'large-tool',
  input: { payload: 'x'.repeat(10_000) },
});
assert.equal(boundedEvent.type, 'tool');
assert.ok(JSON.stringify(boundedEvent).length < 5_000,
  'provider tool inputs must be bounded before entering the replay buffer');

const oldSession = { activeEventReaders: 0, closed: false, lastSeen: 1_000 };
assert.equal(shouldReapRealtimeSession(oldSession, 11_001, 10_000), true,
  'a disconnected session older than the idle limit should be reaped');
assert.equal(shouldReapRealtimeSession({ ...oldSession, activeEventReaders: 1 }, 11_001, 10_000), false,
  'an open replay reader must keep a quiet healthy call alive');
assert.equal(shouldReapRealtimeSession({ ...oldSession, closed: true }, 11_001, 10_000), false,
  'closed replay tombstones use their own bounded removal timer');
assert.equal(hasRealtimeReplayGap(10, 200), true,
  'a cursor older than the byte/count-bounded replay window must fail closed');
assert.equal(hasRealtimeReplayGap(199, 200), false,
  'the immediately preceding cursor can consume the oldest retained event');
assert.equal(isValidRealtimeSdp('v=0\r\n'), true);
assert.equal(isValidRealtimeSdp('not-sdp'), false,
  'a bounded but malformed app-server SDP answer must fail before HTTP 200');

const relayEnv = realtimeRelayProcessEnv({
  PATH: '/safe/bin',
  HOME: '/safe/home',
  CODEX_HOME: '/safe/codex',
  OPENAI_API_KEY: 'must-not-leak',
  CORTEX_RELAY_ENV_CANARY: 'must-not-leak',
});
assert.deepEqual(relayEnv, {
  PATH: '/safe/bin',
  HOME: '/safe/home',
  CODEX_HOME: '/safe/codex',
}, 'the speech relay must inherit only its explicit process allowlist');

const approvalStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-approval-rebind-'));
try {
  const approvalFixture = spawnSync(process.execPath, ['-e', `
    import assert from 'node:assert/strict';
    import {
      registerApprovalTurn,
      rebindApprovalTurnSession,
      requestApproval,
      resolvePending,
      unregisterApprovalTurn,
    } from './lib/approval-registry.ts';
    import { isAllowed } from './lib/approvals.ts';

    const draftId = 'draft-voice-approval-fixture';
    const canonicalId = 'claude-canonical-approval-fixture';
    const signature = 'fixture-signature';
    const turnId = 'fixture-turn';
    let pendingId = '';
    registerApprovalTurn({
      turnId,
      sessionId: draftId,
      send: (event) => { pendingId = String(event?.id || ''); },
    });
    const decision = requestApproval(turnId, {
      kind: 'tool',
      title: 'Fixture approval',
      signature,
    });
    assert.ok(pendingId);
    assert.equal(rebindApprovalTurnSession(turnId, canonicalId), true);
    assert.equal(resolvePending(pendingId, 'allow_always'), true);
    assert.equal(await decision, 'allow_always');
    assert.equal(isAllowed(canonicalId, signature), true);
    assert.equal(isAllowed(draftId, signature), false);
    unregisterApprovalTurn(turnId);
  `], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, CORTEX_PROJECT_DIR: approvalStateDir },
  });
  assert.equal(approvalFixture.status, 0, approvalFixture.stderr || approvalFixture.stdout);
} finally {
  fs.rmSync(approvalStateDir, { recursive: true, force: true });
}

// A Codex turn is "active" only while something is actually driving it. The
// rollout alone cannot prove that: a client killed mid-turn never writes the
// terminal row, which used to leave the session rejecting every send for a day.
const rolloutStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-turn-claims-'));
const rolloutSessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-rollouts-'));
try {
  const rolloutFixture = spawnSync(process.execPath, ['-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    import { createCodexRolloutReader } from './lib/engines/codex.ts';
    import { claimCodexTurn, releaseCodexTurn } from './lib/codex-turn-claims.ts';

    const sessionsDir = ${JSON.stringify(rolloutSessionsDir)};
    const sessionId = '019fcac8-b262-73b1-9c5a-ac260860c199';
    const turnId = '019fcad2-f9ae-73e0-ad2e-b615e0a026bd';
    const dir = path.join(sessionsDir, '2026', '08', '04');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'rollout-2026-08-04T10-19-38-' + sessionId + '.jsonl');

    // An unfinished turn: task_started with no task_complete/turn_aborted.
    const writeUnfinishedRollout = () => fs.writeFileSync(file, [
      JSON.stringify({ type: 'session_meta', payload: { session_id: sessionId, cwd: sessionsDir } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turnId } }),
      '',
    ].join('\\n'));
    const ageRollout = (ms) => {
      const at = (Date.now() - ms) / 1000;
      fs.utimesSync(file, at, at);
    };
    const activeTurn = () => {
      const reader = createCodexRolloutReader(sessionsDir);
      return reader.readSession('slug', sessionId).activeTurn;
    };

    writeUnfinishedRollout();
    assert.equal(activeTurn(), true,
      'a rollout still being written by another client keeps owning the session');

    claimCodexTurn(sessionId);
    ageRollout(6 * 60 * 60 * 1000);
    assert.equal(activeTurn(), true,
      'a turn this live process started stays active however quiet its rollout goes');
    releaseCodexTurn(sessionId);

    // The owner died before Codex could close the turn on disk.
    fs.writeFileSync(
      path.join(${JSON.stringify(rolloutStateDir)}, '.codex-turn-claims.json'),
      JSON.stringify({ [sessionId]: { pid: 0x7ffffffe, startedAt: Date.now() } }),
    );
    assert.equal(activeTurn(), false,
      'a turn whose owning process is gone must not keep blocking the session');
    assert.match(fs.readFileSync(file, 'utf8'), /"turn_aborted"/,
      'the abandoned turn must be settled in the rollout so every reader agrees');
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp(turnId),
      'the terminal row must close the turn that actually opened');

    // No claim at all — an external client that died, or a turn from an older
    // build. Silence past the lease is the only available proof.
    writeUnfinishedRollout();
    ageRollout(31 * 60 * 1000);
    assert.equal(activeTurn(), false,
      'an unclaimed turn whose rollout went silent past the lease must be released');

    writeUnfinishedRollout();
    // Give this fixture a distinct revision from the successfully repaired
    // rollout above; otherwise the process-local recovery cache correctly
    // short-circuits before the injected append failure is exercised.
    fs.appendFileSync(file, JSON.stringify({ type: 'event_msg', payload: { type: 'fixture_marker' } }) + '\\n');
    const appendFileSync = fs.appendFileSync;
    fs.appendFileSync = (target, ...args) => {
      if (path.resolve(String(target)) === path.resolve(file)) {
        throw Object.assign(new Error('fixture append denied'), { code: 'EACCES' });
      }
      return appendFileSync.call(fs, target, ...args);
    };
    try {
      ageRollout(31 * 60 * 1000);
      assert.equal(activeTurn(), true,
        'a rollout that cannot be settled must stay blocked rather than let two clients drive it');
    } finally {
      fs.appendFileSync = appendFileSync;
    }
  `], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, CORTEX_PROJECT_DIR: rolloutStateDir },
  });
  assert.equal(rolloutFixture.status, 0, rolloutFixture.stderr || rolloutFixture.stdout);
} finally {
  fs.rmSync(rolloutStateDir, { recursive: true, force: true });
  fs.rmSync(rolloutSessionsDir, { recursive: true, force: true });
}

if (process.platform !== 'win32') {
  const fixture = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'fake-app-server-lingering-group.sh',
  );
  const client = new AppServerClient(fixture, process.cwd());
  let terminated = false;
  void client.whenTerminated().then(() => { terminated = true; }).catch(() => {});
  // Let the fixture create its TERM-resistant descendant before teardown so
  // this test exercises the process-group backstop, not only leader shutdown.
  await new Promise((resolve) => setTimeout(resolve, 100));
  client.close();
  await client.whenExited();
  assert.equal(terminated, false,
    'provider/session ownership must survive leader exit while its process group lingers');
  try {
    await client.whenTerminated();
    assert.equal(terminated, true,
      'a successful bounded process-group reap must release termination proof');
  } catch (error) {
    // Codex's own command sandbox can forbid negative-PID signaling even for a
    // child it spawned. That platform refusal must be bounded and fail closed,
    // never optimistically release the provider/session ownership proof.
    assert.match(error instanceof Error ? error.message : String(error), /termination could not be proven/);
    assert.equal(terminated, false);
  }
}

if (process.platform !== 'win32') {
  // macOS reports EPERM instead of ESRCH while the only remaining process-group
  // member is an unreaped zombie. That transient must not fail the proof, but a
  // persistent EPERM must still fail closed.
  const fixture = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'fake-app-server-lingering-group.sh',
  );
  const realKill = process.kill;
  const stubGroupKill = (code: (call: number) => string | null) => {
    let call = 0;
    process.kill = ((pid: number, signal?: string | number) => {
      if (pid === -424242) {
        const failure = code(call++);
        if (failure) throw Object.assign(new Error(`kill ${failure}`), { code: failure });
        return true;
      }
      return realKill.call(process, pid, signal);
    }) as typeof process.kill;
  };
  try {
    const reaped = new AppServerClient(fixture, process.cwd());
    stubGroupKill((call) => (call < 3 ? 'EPERM' : 'ESRCH'));
    (reaped as unknown as { reapProcessGroup(pid: number): void }).reapProcessGroup(424242);
    await reaped.whenTerminated();
    process.kill = realKill;
    reaped.close();

    const refused = new AppServerClient(fixture, process.cwd());
    stubGroupKill(() => 'EPERM');
    (refused as unknown as { reapProcessGroup(pid: number): void }).reapProcessGroup(424242);
    await assert.rejects(refused.whenTerminated(), /termination could not be proven: kill EPERM/);
    process.kill = realKill;
    refused.close();
  } finally {
    process.kill = realKill;
  }
}

console.log('Session turn gate verification passed.');
