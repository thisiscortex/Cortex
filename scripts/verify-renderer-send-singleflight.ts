import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CODEX_EXTERNAL_TURN_ACTIVE_CODE,
  CODEX_THREAD_WRITER_CONFLICT_CODE,
  sessionHeldElsewhere,
} from '../lib/codex-external-turn';
import { EXTERNAL_SESSION_ACTIVE_CODE } from '../lib/external-session-observation';

declare const Bun: {
  Transpiler: new (options: { loader: 'ts' }) => {
    transformSync(sourceText: string): string;
  };
};

const sourcePath = path.resolve(process.cwd(), 'components/SessionsApp.tsx');
const source = fs.readFileSync(sourcePath, 'utf8');
const composerSource = fs.readFileSync(path.resolve(process.cwd(), 'components/chat/composer/ChatComposer.tsx'), 'utf8');

function sourceSection(startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

function assertBefore(section: string, before: string, after: string, message: string): void {
  const beforeIndex = section.indexOf(before);
  const afterIndex = section.indexOf(after);
  assert.notEqual(beforeIndex, -1, `missing ordered marker: ${before}`);
  assert.notEqual(afterIndex, -1, `missing ordered marker: ${after}`);
  assert.ok(beforeIndex < afterIndex, message);
}

function functionSource(name: string): string {
  const start = source.indexOf(`function ${name}`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const bodyStart = source.indexOf('{', start);
  assert.notEqual(bodyStart, -1, `missing body for ${name}`);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

// Execute the actual gate implementation from SessionsApp. This keeps the
// regression behavioral without making the renderer component importable in a
// Node-only verifier.
const transpiler = new Bun.Transpiler({ loader: 'ts' });
const gateFactorySource = transpiler.transformSync(functionSource('createRendererMessageSendGate'));
const createGate = new Function(`${gateFactorySource}\nreturn createRendererMessageSendGate;`)() as () => {
  tryAcquire(kind: 'existing' | 'draft', startKey: string | null): {
    token: string;
    kind: 'existing' | 'draft';
    startKey: string | null;
  } | null;
  owns(lease: object): boolean;
  release(lease: object): boolean;
  detach(): object | null;
};

const gate = createGate();
const first = gate.tryAcquire('existing', 'codex:local:fixture:first');
assert.ok(first, 'the first sender must acquire synchronously');
assert.equal(gate.tryAcquire('existing', first.startKey), null, 'a second ordinary send must be rejected');
assert.equal(gate.tryAcquire('draft', 'draft:fixture'), null, 'draft/welcome/Ask dispatch must share the same gate');

const lookalike = { ...first };
assert.equal(gate.owns(lookalike), false, 'token-shaped copies must not own renderer cleanup');
assert.equal(gate.release(lookalike), false, 'token-shaped copies must not release the writer');
assert.equal(gate.owns(first), true);
assert.equal(gate.release(first), true);

const newer = gate.tryAcquire('draft', 'draft:newer');
assert.ok(newer, 'a later send may start only after the current lease releases');
assert.equal(gate.release(first), false, 'an older finally must not release a newer operation');
assert.equal(gate.owns(newer), true, 'the newer operation must remain active after stale cleanup');
assert.equal(gate.release(newer), true);

// Opening another conversation detaches the in-flight send: the next view can
// send at once, and the detached send's own cleanup can no longer reset it.
const leftBehind = gate.tryAcquire('existing', 'codex:local:fixture:left');
assert.ok(leftBehind);
assert.equal(gate.detach(), leftBehind, 'detach must hand back the lease it dropped');
assert.equal(gate.owns(leftBehind), false, 'a detached send must stop owning the view');
const nextView = gate.tryAcquire('existing', 'codex:local:fixture:next');
assert.ok(nextView, 'the next conversation must be able to send while the detached one still runs');
assert.equal(gate.release(leftBehind), false, 'the detached send must not release the next view\'s lease');
assert.equal(gate.owns(nextView), true);
assert.equal(gate.release(nextView), true);
assert.equal(gate.detach(), null, 'detach with no send in flight is a no-op');

const draftSend = sourceSection(
  'draftSendRef.current = async (text, files, voiceOptions) => {',
  '\n  const stopStreaming = useCallback',
);
const existingSend = sourceSection(
  'const sendMessage = useCallback(async (text: string, files?: File[], options?: VoiceTurnOptions) => {',
  '\n  const reconcileBrowserWebRecovery = useCallback',
);
const remoteResumePoll = fs.readFileSync(path.resolve('components/session-workspace/hooks/useRemoteResumeSync.ts'), 'utf8');
assert.match(source, /useRemoteResumeSync\(\{/);

assertBefore(
  draftSend,
  "tryAcquire('draft', key)",
  'setChatForOwner(draftOwner, (c) =>',
  'draft actions must acquire before their optimistic bubble',
);
assertBefore(
  existingSend,
  "tryAcquire('existing', startKey)",
  'setChatForOwner(startOwner, (current) => {',
  'ordinary sends must acquire before their optimistic bubble',
);
assert.match(draftSend, /sendToken: sendLease\.token/);
assert.match(existingSend, /sendToken: sendLease\.token/);
assert.match(draftSend, /if \(messageSendGateRef\.current!\.release\(sendLease\)\) \{[\s\S]*?setResponding\(false\)/);
assert.match(existingSend, /if \(messageSendGateRef\.current!\.release\(sendLease\)\) \{[\s\S]*?setResponding\(false\)/);
assert.match(existingSend, /streamControlRef\.current\?\.sendToken === sendLease\.token/);
assert.doesNotMatch(existingSend, /if \(!sendLease\) return;/, 'a refused send must throw so the composer keeps the draft');
assertBefore(
  existingSend,
  'if (!ownsView()) {',
  'sendingRef.current = true;',
  'a send detached during preparation must be delivered without claiming the next view',
);
assert.match(
  source,
  /if \(sendPrepStopRequestedRef\.current\) stoppedDetachedSendTokenRef\.current = lease\.token;/,
  'a Stop pressed while preparing must survive the switch that detaches the send',
);
assert.match(existingSend, /if \(stoppedDetachedSendTokenRef\.current === sendLease\.token\)/);
assert.equal(
  existingSend.match(/returnUndeliveredDraft\(startKey, text, !!files\?\.length, /g)?.length,
  4,
  'preparation, detached and streamed failures after a switch must return the draft to their own chat',
);
assert.match(existingSend, /\} else if \(!isBrowserWeb && !turnAccepted\) \{\s*returnUndeliveredDraft\(/);
assert.match(source, /if \(!key \|\| isSendStoppedBeforeDelivery\(error\)\) return;/);
assert.match(composerSource, /if \(textCommand\.held\) setHeldNotice\(textCommand\.held\);\s*else if \(textCommand\.notice\) setBusyNotice\(textCommand\.notice\);/);
assert.match(source, /held: sessionHeldElsewhere\(error\) \?\? undefined/, 'a returned draft keeps why another app holds its chat');
assert.match(composerSource, /const held = sessionHeldElsewhere\(e\);\s*if \(held\) setHeldNotice\(held\);/, 'a send another app turned away shows the held card');
assert.equal(sessionHeldElsewhere({ code: CODEX_THREAD_WRITER_CONFLICT_CODE }), 'open');
assert.equal(sessionHeldElsewhere({ code: CODEX_EXTERNAL_TURN_ACTIVE_CODE }), 'running');
assert.equal(sessionHeldElsewhere({ code: EXTERNAL_SESSION_ACTIVE_CODE }), 'running');
assert.equal(sessionHeldElsewhere({ code: 'session_turn_in_progress' }), null, 'Cortex\'s own turn is not another app');
assert.equal(sessionHeldElsewhere(new Error('boom')), null);
assert.match(existingSend, /const control = streamControl;/, 'the turn id must reach this send\'s own control after a switch');
assert.match(
  source,
  /const localTurnStream = [\s\S]*?if \(!localTurnStream\) streamAbortRef\.current\?\.abort\(\);/,
  'a switch must leave a local CLI stream to learn whether its turn was accepted (pending Stop, rejection)',
);
assert.match(
  existingSend,
  /if \(marksTurnAccepted\(msg\)\) \{\s*turnAccepted = true;[\s\S]*?if \(!sendTargetStillActive\(\)\) \{\s*controller\.abort\(\);/,
  'a stream kept past a switch must let go once its turn is accepted',
);
assert.match(source, /if \(closeAfterTurn && marksTurnAccepted\(msg\)\) throw DETACHED_TURN_ACCEPTED;/);
assert.match(
  source,
  /function marksTurnAccepted\(msg: any\): boolean \{[\s\S]*?msg\?\.type !== 'turn'[\s\S]*?msg\?\.type !== 'error'/,
  'the turn id and a rejection must not count as acceptance',
);

assert.match(
  existingSend,
  /e\?\.code === CODEX_EXTERNAL_TURN_ACTIVE_CODE/,
  'in-process durable-writer conflicts must use the rollback path',
);
assert.match(existingSend, /e\?\.code === 'session_turn_in_progress'/);
assert.match(
  existingSend,
  /e\?\.code === CODEX_THREAD_WRITER_CONFLICT_CODE/,
  'provider thread-store writer conflicts must use the same rollback path',
);
assert.match(existingSend, /if \(turnConflictRejected && messages\?\.length\)/);
assert.match(existingSend, /if \(turnConflictFailure\) throw turnConflictFailure;/);

assert.match(remoteResumePoll, /remoteResumeObservationRef\.current = observation/);
assert.doesNotMatch(
  remoteResumePoll,
  /setResponding\(/,
  'subscriber-owned work must not expose Cortex-owned Stop/steer state',
);
assert.match(existingSend, /observedRemoteResume\?\.sessionId === localIds\.sessionId/);
assert.match(existingSend, /\{ code: 'session_turn_in_progress' \}/);
const observingExternalTurnSource = source.match(/const observingExternalTurn = !responding && \([\s\S]*?\n  \);/)?.[0] || '';
assert.match(observingExternalTurnSource, /\|\| observingRemoteResume/);
assert.doesNotMatch(
  observingExternalTurnSource,
  /workerReadError/,
  'a transcript read failure must not be presented as an externally-owned provider turn',
);

console.log('Renderer send single-flight verification passed.');
