import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GET as live } from '@/app/api/session/live-turn/route';
import { POST as postQuestionRequest } from '@/app/api/questions/request/route';
import { POST as postNewSessionApproval } from '@/app/api/session/new/approval/route';
import { POST as postExistingSessionApproval } from '@/app/api/session/[slug]/[sessionId]/approval/route';
import { POST as postNotificationAction } from '@/app/api/session/notifications/route';
import {
  registerApprovalTurn,
  requestApproval,
  requestUserQuestion,
  resolveTurnApprovals,
  unregisterApprovalTurn,
} from '@/lib/approval-registry';
import { registerLiveTurn, snapshotBySession } from '@/lib/live-turn-broker';
import { createSessionEventSink } from '@/lib/session-event-sink';
import {
  adoptNotificationDraft,
  publishSessionCompletion,
  resolveNotificationDraft,
  readSessionNotifications,
} from '@/lib/session-completion-feed';
import { sessionNotificationsEnabled } from '@/lib/session-notification-policy';
import { registerActiveTurn, requestActiveTurnStop, unregisterActiveTurn } from '@/lib/turn-control-registry';
import { mergeTurnTranscript } from '@/components/secondary-chat/mergeTurnTranscript';
import { applySecondaryTurnEvent } from '@/components/secondary-chat/turn-state';
import { createInitialSessionStreamState } from '@/lib/session-stream-reducer';
import type { AskQuestion } from '@/lib/types';
import {
  applySessionAttention,
  clearSessionAttention,
  type SessionAttention,
} from '@/components/session-workspace/hooks/useSessionAttention';

const FEED_KEY = Symbol.for('cortex.sessionNotificationFeed');
const questionText = 'Which private color should the fake engine use?';
const questions: AskQuestion[] = [{
  question: questionText,
  options: [{ label: 'Blue' }, { label: 'Green' }],
}];

type QuestionApprovalEvent = {
  type: 'approval';
  id: string;
  kind: 'question';
  questions: AskQuestion[];
};

function resetNotificationFeed(): void {
  Reflect.deleteProperty(globalThis, FEED_KEY);
}

function isQuestionApprovalEvent(event: unknown): event is QuestionApprovalEvent {
  if (!event || typeof event !== 'object') return false;
  const value = event as Partial<QuestionApprovalEvent>;
  return value.type === 'approval' && value.kind === 'question' && typeof value.id === 'string';
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function registerFakeQuestionTurn(turnId: string, publishNotifications = false) {
  const events: unknown[] = [];
  let resolveQuestionApproval!: (event: QuestionApprovalEvent) => void;
  const questionApproval = new Promise<QuestionApprovalEvent>((resolve) => {
    resolveQuestionApproval = resolve;
  });
  const sink = publishNotifications
    ? createSessionEventSink({
      controller: { enqueue() {} } as ReadableStreamDefaultController<Uint8Array>,
      encoder: new TextEncoder(),
      liveTurn: { current: null },
      notification: {
        provider,
        activation: () => ({ type: 'durable', provider, slug: 'fixture', sessionId: 'question-session' }),
        turnScope: () => turnId,
      },
    })
    : null;
  const send = (event: unknown) => {
    events.push(event);
    sink?.(event);
    if (isQuestionApprovalEvent(event)) resolveQuestionApproval(event);
  };
  registerApprovalTurn({ turnId, sessionId: 'question-session', send });
  return { events, questionApproval };
}

function assertResponseDisconnectDoesNotDenyPendingInput(): void {
  for (const routePath of [
    'app/api/session/new/route.ts',
    'app/api/session/[slug]/[sessionId]/route.ts',
  ]) {
    const source = fs.readFileSync(routePath, 'utf8');
    const start = source.indexOf('const onAbort = () => {');
    const end = source.indexOf('const turnControl = registerActiveTurn', start);
    assert.ok(start >= 0 && end > start, `${routePath} retains its response-disconnect boundary`);
    assert.doesNotMatch(
      source.slice(start, end),
      /unregisterApprovalTurn\(turnId, 'deny'\)/,
      `${routePath} must not turn a passive client disconnect into a denied approval/question`,
    );
  }
}

const provider = 'codex';
const attentionTarget = { type: 'durable' as const, provider, slug: 'fixture', sessionId: 'attention-session' };
let sidebarAttention: ReadonlyMap<string, SessionAttention> = new Map();
sidebarAttention = applySessionAttention(sidebarAttention, {
  kind: 'task_completed', activation: attentionTarget, body: 'Implemented the requested feature.', emittedAt: 1,
}, 'codex:local:other:active-session');
const attentionKey = 'codex:local:fixture:attention-session';
assert.equal(sidebarAttention.get(attentionKey)?.excerpt, 'Implemented the requested feature.');
sidebarAttention = applySessionAttention(sidebarAttention, {
  kind: 'approval_required', activation: attentionTarget, body: '', emittedAt: 2,
}, 'codex:local:other:active-session');
assert.equal(sidebarAttention.get(attentionKey)?.excerpt, 'Permission required');
assert.equal(applySessionAttention(sidebarAttention, {
  kind: 'task_completed', activation: attentionTarget, body: 'Already visible', emittedAt: 3,
}, attentionKey), sidebarAttention, 'the focused session does not gain unread activity');
assert.equal(clearSessionAttention(sidebarAttention, attentionKey).has(attentionKey), false,
  'opening a session clears its unread activity');
const publisher = registerLiveTurn({ turnId:'goal-request', provider, slug:'fixture',sessionId:'fixture-session' });
publisher.publish({ type:'turn',turnId:'goal-request' });
publisher.publish({ type:'delta',text:'first' });
publisher.publish({ type:'done',reply:'first' });
const response = await live(new Request('http://localhost/api/session/live-turn?provider=codex&slug=fixture&sessionId=fixture-session', {
  headers:{Accept:'application/x-ndjson'},
}));
const reader=response.body!.getReader();
let events: any[]=[];
const reading=(async()=>{
  const decoder=new TextDecoder(); let buffer='';
  for (;;) { const chunk=await reader.read(); if(chunk.done)break;buffer+=decoder.decode(chunk.value);let index;while((index=buffer.indexOf('\n'))>=0){events.push(JSON.parse(buffer.slice(0,index)).event);buffer=buffer.slice(index+1);} }
})();
await new Promise(resolve=>setTimeout(resolve,5));
assert.equal(snapshotBySession(provider,'fixture','fixture-session')?.active,true);
publisher.publish({type:'message'});
publisher.publish({type:'delta',text:'second'});
publisher.publish({type:'approval',id:'later-approval',kind:'command',title:'review'});
publisher.publish({type:'approval_resolved',id:'later-approval'});
publisher.publish({type:'done',reply:'second'});
publisher.finish('done');
await reading;
assert(events.some(event=>event.text==='second'), 'intermediate done must not cut off continuation');
assert(events.some(event=>event.id==='later-approval'), 'later iteration approval is observable');
assert.equal(events.at(-1).type,'turn_finished');

let state=createInitialSessionStreamState();
state=applySecondaryTurnEvent(state,{type:'user_message',text:'prompt',timestamp:'2026-09-18T00:00:00.000Z'},'/session');
state=applySecondaryTurnEvent(state,{type:'delta',text:'answer'},'/session');
const merged=mergeTurnTranscript([
  {role:'user',text:'previous',timestamp:'2026-09-17T00:00:00.000Z'},
  {role:'assistant',text:'answer',timestamp:'2026-09-17T00:00:01.000Z'},
  {role:'user',text:'prompt',timestamp:'2026-09-18T00:00:00.100Z'},
  {role:'assistant',text:'answer',timestamp:'2026-09-18T00:00:00.200Z'},
],state);
assert.equal(merged.length,4);
assert.equal(merged.filter(message=>message.text==='answer').length,2,'preserve old identical content while replacing current live tail');

for (const headers of [
  {'x-cortex-native-automation':'1'},
  {'x-cortex-notification-owner':'remote-resume'},
  {'x-cortex-notification-owner':'messenger'},
  {'x-cortex-notification-owner':'product'},
] as Array<Record<string, string>>) {
  const enabled=sessionNotificationsEnabled(new Request('http://localhost/api/session/new',{headers}));
  assert.equal(enabled,false);
  const before=readSessionNotifications(null).latestSeq;
  const sink=createSessionEventSink({
    encoder:new TextEncoder(),controller:{enqueue(){}} as any,liveTurn:{current:null},
    notification:enabled?{provider,activation:()=>({type:'durable',provider,slug:'fixture',sessionId:'s'}),turnScope:()=>crypto.randomUUID()}:undefined,
  });
  sink({type:'approval',id:'excluded',kind:'command'});
  sink({type:'tool',id:'excluded-question',name:'AskUserQuestion',input:{questions:[{question:'secret',options:[{label:'answer'}]}]}});
  assert.equal(readSessionNotifications(null).latestSeq,before);
}
const draftId=crypto.randomUUID();
adoptNotificationDraft(draftId,{provider,slug:'fixture',sessionId:'new-id'});
assert.deepEqual(resolveNotificationDraft(draftId),{type:'durable',provider,slug:'fixture',sessionId:'new-id'});

async function verifyQuestionNotificationFlow(): Promise<void> {
  resetNotificationFeed();
  const validTurnId = 'fake-question-valid';
  const validTurn = registerFakeQuestionTurn(validTurnId, true);
  const fakeEngine = () => requestUserQuestion(validTurnId, questions);
  const engineAnswers = fakeEngine();
  const questionApproval = await validTurn.questionApproval;
  assert.equal(questionApproval.kind, 'question', 'a fake question uses the approval pipeline');
  assert.deepEqual(questionApproval.questions, questions);

  const questionNotifications = readSessionNotifications(0).events;
  const serializedQuestionNotifications = JSON.stringify(questionNotifications);
  assert.equal(questionNotifications.filter((event) => event.kind === 'question_required').length, 1,
    'one question approval creates exactly one attention event');
  assert.equal(serializedQuestionNotifications.includes(questionText), false,
    'the notification feed never contains question text');
  assert.equal(serializedQuestionNotifications.includes('Blue') || serializedQuestionNotifications.includes('Green'), false,
    'the notification feed never contains offered option labels');
  assert.equal('questions' in questionNotifications[0], false,
    'the notification feed contains metadata only');

  const validAnswerResponse = await postNewSessionApproval(jsonRequest(
    'http://localhost/api/session/new/approval',
    { id: questionApproval.id, answers: { 0: ['Green'] } },
  ));
  assert.equal(validAnswerResponse.status, 200);
  assert.deepEqual(await validAnswerResponse.json(), { ok: true });
  assert.deepEqual(await engineAnswers, { 0: ['Green'] }, 'validated answers reach the fake engine');
  unregisterApprovalTurn(validTurnId);

  const bridgedTurnId = 'fake-question-route';
  const bridgedTurn = registerFakeQuestionTurn(bridgedTurnId);
  const questionRequest = postQuestionRequest(jsonRequest(
    'http://localhost/api/questions/request',
    { turnId: bridgedTurnId, questions },
  ));
  const bridgedApproval = await bridgedTurn.questionApproval;
  const bridgedAnswerResponse = await postExistingSessionApproval(jsonRequest(
    'http://localhost/api/session/fixture/question-session/approval',
    { id: bridgedApproval.id, answers: { 0: ['Blue'] } },
  ));
  assert.equal(bridgedAnswerResponse.status, 200);
  assert.deepEqual(await (await questionRequest).json(), { answers: { 0: ['Blue'] } },
    'the loopback question route returns the selected answers to its caller');
  unregisterApprovalTurn(bridgedTurnId);

  const abortedCallerTurnId = 'fake-question-aborted-caller';
  const abortedCallerTurn = registerFakeQuestionTurn(abortedCallerTurnId);
  const callerAbort = new AbortController();
  const abortedQuestionRequest = postQuestionRequest(new Request(
    'http://localhost/api/questions/request',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turnId: abortedCallerTurnId, questions }),
      signal: callerAbort.signal,
    },
  ));
  await abortedCallerTurn.questionApproval;
  callerAbort.abort();
  assert.deepEqual(await (await abortedQuestionRequest).json(), { answers: null },
    'an abandoned MCP caller dismisses only its pending question');
  assert.ok(abortedCallerTurn.events.some((event) => (event as { type?: string }).type === 'approval_resolved'),
    'caller cancellation clears the visible question card');
  unregisterApprovalTurn(abortedCallerTurnId);

  const invalidTurnId = 'fake-question-invalid';
  const invalidTurn = registerFakeQuestionTurn(invalidTurnId);
  const invalidEngineAnswers = requestUserQuestion(invalidTurnId, questions);
  const invalidApproval = await invalidTurn.questionApproval;
  const invalidAnswerResponse = await postExistingSessionApproval(jsonRequest(
    'http://localhost/api/session/fixture/question-session/approval',
    { id: invalidApproval.id, answers: { 0: ['Purple'] } },
  ));
  assert.equal(invalidAnswerResponse.status, 400, 'answers outside the offered options are rejected');
  resolveTurnApprovals(invalidTurnId, 'deny');
  assert.equal(await invalidEngineAnswers, null);
  unregisterApprovalTurn(invalidTurnId);

  resetNotificationFeed();
  const stoppedTurnId = 'fake-question-stop';
  const stoppedTurn = registerFakeQuestionTurn(stoppedTurnId, true);
  const activeTurn = registerActiveTurn({
    turnId: stoppedTurnId,
    provider,
    sessionId: 'question-session',
    onStopRequested: () => resolveTurnApprovals(stoppedTurnId, 'deny'),
  });
  const abortController = new AbortController();
  activeTurn.beginRun(abortController);
  const stoppedEngineAnswers = requestUserQuestion(stoppedTurnId, questions);
  await stoppedTurn.questionApproval;
  assert.equal(requestActiveTurnStop(stoppedTurnId), true);
  assert.equal(abortController.signal.aborted, true, 'Stop still aborts the active provider turn');
  assert.equal(await stoppedEngineAnswers, null, 'Stop dismisses a pending question');
  assert.equal(publishSessionCompletion({
    provider,
    slug: 'fixture',
    sessionId: 'question-session',
    requestId: stoppedTurnId,
    outcome: 'stopped',
  }), null, 'a stopped turn must not emit task_completed');
  assert.equal(readSessionNotifications(0).events.some((event) => event.kind === 'task_completed'), false);
  unregisterActiveTurn(stoppedTurnId);
  unregisterApprovalTurn(stoppedTurnId);
}

async function verifyNotificationAllowOnce(): Promise<void> {
  resetNotificationFeed();
  const turnId = 'notification-allow-once';
  const sink = createSessionEventSink({
    controller: { enqueue() {} } as ReadableStreamDefaultController<Uint8Array>,
    encoder: new TextEncoder(), liveTurn: { current: null },
    notification: {
      provider,
      activation: () => ({ type: 'durable', provider, slug: 'fixture', sessionId: 'approval-session' }),
      turnScope: () => turnId,
    },
  });
  registerApprovalTurn({ turnId, sessionId: 'approval-session', send: sink });
  const decision = requestApproval(turnId, { kind: 'command', title: 'Fixture', command: 'fixture', signature: 'notification-fixture' });
  const event = readSessionNotifications(0).events.find((item) => item.kind === 'approval_required');
  assert.equal(event?.action?.type, 'allow_once');
  const previousToken = process.env.ELECTRON_TASK_NOTIFICATION_TOKEN;
  process.env.ELECTRON_TASK_NOTIFICATION_TOKEN = 'notification-host-token';
  try {
    const request = () => new Request('http://localhost/api/session/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cortex-task-notification-token': 'notification-host-token' },
      body: JSON.stringify({ token: event?.action?.token }),
    });
    assert.equal((await postNotificationAction(request())).status, 200);
    assert.equal(await decision, 'allow');
    assert.equal((await postNotificationAction(request())).status, 409, 'replayed action is rejected');
  } finally {
    if (previousToken === undefined) delete process.env.ELECTRON_TASK_NOTIFICATION_TOKEN;
    else process.env.ELECTRON_TASK_NOTIFICATION_TOKEN = previousToken;
    unregisterApprovalTurn(turnId);
  }
}

assertResponseDisconnectDoesNotDenyPendingInput();
await verifyQuestionNotificationFlow();
await verifyNotificationAllowOnce();
console.log('Session notification and multi-iteration observer flow: PASS');
