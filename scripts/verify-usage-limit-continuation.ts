import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isUsageLimitError,
  resetAtFromUsageLimitMessage,
  runWithUsageLimitAutoContinue,
  USAGE_LIMIT_CONTINUATION_PROMPT,
  supersedeUsageLimitWait,
  usageLimitWaitForSession,
} from '../lib/usage-limit-continuation';
import { isStopInterruptError } from '../lib/interrupt-registry';
import { sessionTurnOwner, tryAcquireSessionTurn } from '../lib/session-turn-gate';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureNow = new Date(2026, 8, 18, 12, 0, 0, 0);

assert.equal(isUsageLimitError('claude', new Error("You've hit your weekly limit · resets 11pm (Asia/Saigon)")), true);
assert.equal(isUsageLimitError('codex', new Error("You've hit your usage limit. Try again at 8:24 PM.")), true);
assert.equal(isUsageLimitError('claude', new Error("You're out of usage credits")), true);
assert.equal(isUsageLimitError('codex', new Error('HTTP 429: temporarily limiting requests')), false);
assert.equal(isUsageLimitError('antigravity', new Error("You've hit your usage limit")), false);

const claudeReset = resetAtFromUsageLimitMessage("You've hit your weekly limit · resets 11pm (Asia/Saigon)", fixtureNow);
assert.equal(claudeReset, Math.floor(new Date(2026, 8, 18, 23, 0, 0, 0).getTime() / 1000));
const codexReset = resetAtFromUsageLimitMessage("You've hit your usage limit; try again at 8:24 PM.", fixtureNow);
assert.equal(codexReset, Math.floor(new Date(2026, 8, 18, 20, 24, 0, 0).getTime() / 1000));
const nextDayReset = resetAtFromUsageLimitMessage('resets 8am', fixtureNow);
assert.equal(nextDayReset, Math.floor(new Date(2026, 8, 19, 8, 0, 0, 0).getTime() / 1000));

const statuses: string[] = [];
const prompts: string[] = [];
let attempt = 0;
const result = await runWithUsageLimitAutoContinue({
  provider: 'codex',
  initialPrompt: 'finish the task',
  send: (event) => statuses.push(event.status),
  resolveResetAt: async () => Math.floor(Date.now() / 1000) + 60,
  waitForReset: async () => {},
  runAttempt: async (prompt, markActivity) => {
    prompts.push(prompt);
    attempt += 1;
    if (attempt === 1) {
      markActivity();
      throw new Error("You've hit your usage limit. Try again at 8:24 PM.");
    }
    return 'done';
  },
});
assert.equal(result, 'done');
assert.deepEqual(statuses, ['waiting', 'retrying']);
assert.deepEqual(prompts, ['finish the task', USAGE_LIMIT_CONTINUATION_PROMPT]);

const noActivityPrompts: string[] = [];
let noActivityAttempt = 0;
await runWithUsageLimitAutoContinue({
  provider: 'claude',
  initialPrompt: 'safe original prompt',
  send: () => {},
  resolveResetAt: async () => Math.floor(Date.now() / 1000) + 60,
  waitForReset: async () => {},
  runAttempt: async (prompt) => {
    noActivityPrompts.push(prompt);
    noActivityAttempt += 1;
    if (noActivityAttempt === 1) throw new Error("You've hit your weekly limit · resets 11pm");
    return 'done';
  },
});
assert.deepEqual(noActivityPrompts, ['safe original prompt', 'safe original prompt']);

let releaseRestoredWait!: () => void;
let restoredAttempt = 0;
const restoredResetAt = Math.floor(Date.now() / 1000) + 60;
const restoredRun = runWithUsageLimitAutoContinue({
  provider: 'claude',
  initialPrompt: 'survive renderer navigation',
  send: () => {},
  waitScope: {
    turnId: 'turn-reopen',
    getSessionId: () => 'session-reopen',
  },
  resolveResetAt: async () => restoredResetAt,
  waitForReset: async () => new Promise<void>((resolve) => { releaseRestoredWait = resolve; }),
  runAttempt: async () => {
    restoredAttempt += 1;
    if (restoredAttempt === 1) throw new Error("You've hit your weekly limit · resets 11pm");
    return 'continued';
  },
});
for (let tick = 0; tick < 20 && !usageLimitWaitForSession('claude', 'session-reopen'); tick += 1) {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
assert.deepEqual(usageLimitWaitForSession('claude', 'session-reopen'), {
  type: 'usage_limit',
  status: 'waiting',
  provider: 'claude',
  resetsAt: restoredResetAt,
  attempt: 1,
  message: "You've hit your weekly limit · resets 11pm",
  sessionId: 'session-reopen',
  turnId: 'turn-reopen',
});
releaseRestoredWait();
assert.equal(await restoredRun, 'continued');
assert.equal(usageLimitWaitForSession('claude', 'session-reopen'), null, 'completed retry must clear reopen state');

const stopController = new AbortController();
setTimeout(() => stopController.abort(), 5);
await assert.rejects(
  runWithUsageLimitAutoContinue({
    provider: 'codex',
    initialPrompt: 'wait then continue',
    signal: stopController.signal,
    send: () => {},
    waitScope: {
      turnId: 'turn-stop',
      getSessionId: () => 'session-stop',
    },
    resolveResetAt: async () => Math.floor(Date.now() / 1000) + 60,
    runAttempt: async () => { throw new Error("You've hit your usage limit. Try again at 8:24 PM."); },
  }),
  isStopInterruptError,
  'Stop must remain abortable while waiting for reset',
);
assert.equal(usageLimitWaitForSession('codex', 'session-stop'), null, 'Stop must clear reopen state');

// A new message supersedes a parked wait: the wait is interrupted and its
// session lease is released before the new turn claims the session.
{
  const parkedLease = tryAcquireSessionTurn('codex', 'session-supersede', 'typed:turn-supersede');
  assert.ok(parkedLease);
  const parkedController = new AbortController();
  const parkedTurn = registerActiveTurn({ turnId: 'turn-supersede', provider: 'codex', sessionId: 'session-supersede' });
  parkedTurn.beginRun(parkedController, 'session-supersede');
  const parkedRun = runWithUsageLimitAutoContinue({
    provider: 'codex',
    initialPrompt: 'parked',
    signal: parkedController.signal,
    send: () => {},
    waitScope: { turnId: 'turn-supersede', getSessionId: () => 'session-supersede' },
    resolveResetAt: async () => Math.floor(Date.now() / 1000) + 3600,
    runAttempt: async () => { throw new Error("You've hit your usage limit. Try again at 8:24 PM."); },
  }).finally(() => {
    parkedTurn.endRun(parkedController);
    unregisterActiveTurn('turn-supersede');
    parkedLease!.release();
  });
  const parkedOutcome = parkedRun.then(() => 'resolved', (error) => error);
  for (let tick = 0; tick < 20 && !usageLimitWaitForSession('codex', 'session-supersede'); tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.ok(usageLimitWaitForSession('codex', 'session-supersede'), 'wait must be parked before supersede');
  assert.equal(await supersedeUsageLimitWait('codex', 'session-supersede', { timeoutMs: 2_000 }), true);
  assert.equal(sessionTurnOwner('codex', 'session-supersede'), null, 'supersede must return the parked lease');
  assert.ok(isStopInterruptError(await parkedOutcome), 'supersede must stop the parked turn, not retry it');
  assert.equal(usageLimitWaitForSession('codex', 'session-supersede'), null);
  assert.equal(await supersedeUsageLimitWait('codex', 'session-supersede'), false, 'no wait means nothing to supersede');
}

for (const relative of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  assert.match(source, /runWithUsageLimitAutoContinue\(/, `${relative} must wrap provider turns`);
  assert.match(source, /waitScope:\s*\{/, `${relative} must bind waits to the active turn/session`);
}
const sessionRoute = fs.readFileSync(path.join(root, 'app/api/session/[slug]/[sessionId]/route.ts'), 'utf8');
assert.match(sessionRoute, /url\.searchParams\.get\('runtime'\) === '1'/, 'session GET must expose process-owned runtime wait state');
assert.match(sessionRoute, /usageLimitWaitForSession\(providerKind, sessionId\)/, 'runtime readback must be scoped to the exact provider session');
assert.match(sessionRoute, /activeTurn: !usageLimit && hasActiveTurnForSession/, 'a parked wait must not read back as an active turn');
assert.match(sessionRoute, /await supersedeUsageLimitWait\(providerKind, sessionId\);\s*const sessionTurnLease = tryAcquireSessionTurn/, 'a new message must supersede a parked wait before claiming the session');
assert.match(sessionRoute, /usageLimit: usageLimitWaitForSession\(providerKind, waitSessionId\)/, 'parking must end the owner stream with the wait snapshot');
const activityRoute = fs.readFileSync(path.join(root, 'app/api/session/activity/route.ts'), 'utf8');
assert.match(activityRoute, /!usageLimitWaitForSession\(activity\.provider, activity\.sessionId\)/, 'the sidebar must not mark a parked session as working');
const renderer = fs.readFileSync(path.join(root, 'components/SessionsApp.tsx'), 'utf8');
const turnRenderer = fs.readFileSync(path.join(root, 'components/session-workspace/hooks/useLocalTurnRenderer.ts'), 'utf8');
assert.match(turnRenderer, /msg\.type === 'usage_limit'/, 'renderer hook must surface the wait state');
assert.match(renderer, /useLocalTurnRenderer/, 'coordinator must mount the live renderer hook');
assert.match(renderer, /setGoalLiveStatus\(null\);[\s\S]*setSteeringState\('idle'\)/, 'Stop must clear the visible usage-limit state');
assert.match(renderer, /restoreUsageLimitWait/, 'reopening a session must restore its confirmed live wait');
assert.match(renderer, /if \(parkedUsageLimit && sendTargetStillActive\(\) && startKey\) \{\s*restoreUsageLimitWait\(startKey, sendUrl, parkedUsageLimit\)/, 'a parked send must hand the view to the runtime wait');
const runtimeHook = fs.readFileSync(path.join(root, 'components/chat/useUsageLimitRuntimeWait.ts'), 'utf8');
assert.match(runtimeHook, /usage-limit:\$\{wait\.turnId\}/, 'restored waits must retain the turn id needed by Stop');
assert.match(runtimeHook, /else if \(!confirmed && Date\.now\(\) - startedAt < USAGE_LIMIT_UNCONFIRMED_SNAPSHOT_MS\) return;/, 'a snapshot read before the park must not end a just-parked wait');
assert.match(runtimeHook, /setResponding\(false\);\s*setStreamingReply\(false\);\s*streamControlRef\.current = \{/, 'a parked wait must leave the composer idle');
assert.match(runtimeHook, /subscribeSessionRuntime\(currentWatch\.runtimeUrl, 5_000,/, 'restored waits must retain five-second reconciliation through the shared owner');

const statusBubble = fs.readFileSync(path.join(root, 'components/chat/primitives/ThinkingBubble.tsx'), 'utf8');
assert.match(statusBubble, /defaultChecked/, 'usage-limit auto-continue must default to enabled');
assert.match(statusBubble, /if \(!event\.currentTarget\.checked\) onDisableAutoContinue\(\)/, 'clearing auto-continue must cancel the wait');

const chatShell = fs.readFileSync(path.join(root, 'components/chat/ChatShell.tsx'), 'utf8');
assert.match(chatShell, /onDisableAutoContinue=\{goalLiveStatus\.status === 'usage_limited' && !goalLiveStatus\.stopped \? onStopStreaming : undefined\}/, 'usage-limit checkbox must use the active Stop path only while the wait is active');

const styles = fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8');
assert.match(styles, /\.goal-status-usage_limited \.goal-status-headline\s*\{\s*color: var\(--cortex-danger\)/, 'usage-limit headline must use the semantic danger color');

console.log('Usage-limit continuation verifier passed.');
