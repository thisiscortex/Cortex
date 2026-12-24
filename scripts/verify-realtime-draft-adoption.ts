import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexSessionSlugFromRolloutFile } from '../lib/engines/codex';
import { cwdToSlug } from '../lib/sessions';
import { announceNativeDraftThread, type RealtimeSession } from '../lib/voice/codex-realtime-session';
import { createVoiceConversationIdentity } from '../lib/voice/conversation-identity';
import { realtimeContinuityItems, recordRealtimeContinuityTurn, resetRealtimeContinuity } from '../lib/voice/realtime-continuity';
import { RelayTranscriptHandoff } from '../lib/voice/relay-handoff';
import { DirectDiveLane } from '../lib/voice/direct-dive';

function fixture(overrides: Partial<RealtimeSession> = {}): RealtimeSession {
  return {
    id: 'call-1',
    cortexSessionId: 'draft-voice-1',
    startAttemptId: 'attempt-1',
    businessCall: null,
    sessionId: 'draft-voice-1',
    continuityIdentity: createVoiceConversationIdentity({
      productId: 'cortex',
      provider: 'codex',
      providerHomeKey: 'sch1_fixture',
      sessionId: 'draft-voice-1',
      cwd: '/tmp/cortex-voice-fixture',
    }),
    realtimeThreadId: 'thread-1',
    relayWorkingDirectory: null,
    speechProcessLease: {} as RealtimeSession['speechProcessLease'],
    processOwnershipReleased: false,
    shutdownQuarantine: null,
    nativeTurnGate: null,
    nativeCollisionWatchdog: {} as RealtimeSession['nativeCollisionWatchdog'],
    nativePendingHandoffWatchdog: {} as RealtimeSession['nativePendingHandoffWatchdog'],
    provider: 'codex',
    slug: '',
    cwd: '/tmp/cortex-voice-fixture',
    permissionMode: 'default',
    approvalTurnId: 'approval-1',
    approvalBaseUrl: 'http://127.0.0.1:3000',
    browserBaseUrl: 'http://127.0.0.1:3000',
    computerControl: false,
    dive: false,
    obsidian: false,
    capforge: false,
    cortexBuilder: false,
    voiceExecutorModel: 'balanced',
    onExecutorSessionIdentified: ({ sessionId }) => identified.push(sessionId),
    abortController: new AbortController(),
    executorSessionStarted: false,
    nativeDraftPendingAnnounce: true,
    executorRunning: false,
    activeVoiceTurnId: null,
    activeExecutorAbort: null,
    activeProgress: null,
    progressGeneration: 0,
    relayPumpActive: false,
    pendingRelayRequest: null,
    stopping: false,
    executorDeltaBuffer: '',
    executorDeltaTimer: null,
    relayCalls: new Map(),
    speechChain: Promise.resolve(),
    hostSpeechPending: 0,
    hostSpeechBusyUntil: 0,
    lastTranscriptAt: { user: 0, assistant: 0 },
    lastUserTurnEndedAt: 0,
    client: {} as RealtimeSession['client'],
    realtimeSessionId: null,
    answerSdp: null,
    events: [],
    bufferedEventChars: 0,
    seq: 1,
    waiters: [],
    activeEventReaders: 0,
    closed: false,
    disposed: false,
    removalTimer: null,
    closeReason: null,
    lastSeen: Date.now(),
    ...overrides,
    ponytailMode: overrides.ponytailMode ?? 'off',
    latestRelayResult: overrides.latestRelayResult ?? null,
    pendingRelayResultSpeech: overrides.pendingRelayResultSpeech ?? null,
    lastHostComputerRequest: overrides.lastHostComputerRequest ?? null,
    lastHostComputerRequestAt: overrides.lastHostComputerRequestAt ?? 0,
    userTurnSeq: overrides.userTurnSeq ?? 0,
    freshDraftLocalActionTurnSeq: overrides.freshDraftLocalActionTurnSeq ?? 0,
    relayTranscriptHandoff: overrides.relayTranscriptHandoff ?? new RelayTranscriptHandoff(),
    hostComputerDispatch: overrides.hostComputerDispatch ?? null,
    directDives: new DirectDiveLane(),
  };
}

const identified: string[] = [];
const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-realtime-adoption-'));
const rolloutPath = path.join(fixtureRoot, 'rollout-2026-08-04T00-00-00-000000-thread-1-019fcb1b-9af0-72f3-8e9a-beed5ac3668f.jsonl');
fs.writeFileSync(rolloutPath, JSON.stringify({ cwd: fixtureRoot, type: 'thread.started' }) + '\n');
const persistedSlug = codexSessionSlugFromRolloutFile(rolloutPath);
assert.equal(persistedSlug, cwdToSlug(fixtureRoot));
const session = fixture();
resetRealtimeContinuity();
recordRealtimeContinuityTurn(session.continuityIdentity!, 'user', 'draft context');
announceNativeDraftThread(session, persistedSlug);
announceNativeDraftThread(session, persistedSlug);

assert.equal(session.nativeDraftPendingAnnounce, false);
assert.equal(session.slug, persistedSlug);
assert.deepEqual(identified, ['thread-1']);
assert.equal(session.events.filter((event) => event.method === 'cortex/realtime/executor-session-started').length, 1);
assert.deepEqual(realtimeContinuityItems(session.continuityIdentity!), [{ role: 'user', text: 'draft context' }]);
assert.equal(session.continuityIdentity?.sessionId, 'thread-1');

const missing = fixture({ realtimeThreadId: 'thread-missing' });
announceNativeDraftThread(missing, null);
assert.equal(missing.nativeDraftPendingAnnounce, true);
assert.equal(missing.events.length, 0);
fs.rmSync(fixtureRoot, { recursive: true, force: true });

console.log('Realtime draft adoption verification passed');
