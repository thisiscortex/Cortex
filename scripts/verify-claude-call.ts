/**
 * Offline check of the Claude voice phone-call host: setup, opening, goodbye,
 * the typed result turn and the fallbacks. No socket, no login, no phone.
 */
import assert from 'node:assert/strict';
import {
  consumeInboundClaudeCallRecovery,
  requestClaudeBusinessCallOpening,
  startClaudeBusinessCall,
  stopClaudeBusinessCall,
  watchClaudeBusinessCall,
  type ClaudeBusinessCallInput,
  type ClaudeCallEvent,
} from '../lib/local-concierge/claude-call';
import { consumeBusinessCallResult } from '../lib/voice/business-call-result';
import type { ClaudeVoiceEvent } from '../packages/claude-voice/protocol.mjs';

async function open(id: string, extra: Partial<ClaudeBusinessCallInput> = {}) {
  let emit: (event: ClaudeVoiceEvent) => void = () => {};
  const said: string[] = [];
  const results: string[] = [];
  let setup = '';
  const completions: unknown[] = [];
  const owner = { provider: 'codex' as const, sessionId: `session-${id}` };
  const started = await startClaudeBusinessCall({
    sessionId: owner.sessionId,
    startAttemptId: `attempt-${id}`,
    owner,
    campaignId: `campaign-${id}`,
    attemptId: `try-${id}`,
    kind: 'business',
    sdp: 'v=0',
    prompt: 'POLICY',
    opening: 'CONNECTED',
    onBusinessCompletion: () => completions.push('business'),
    onInboundCompletion: (input) => completions.push(input),
    start: (async (input: { setup: string }) => {
      setup = input.setup;
      return {
        answerSdp: 'v=0 answer',
        closed: false,
        stop: () => {},
        listen: (next: (event: ClaudeVoiceEvent) => void) => { emit = next; return () => true; },
        say: (words: string) => { said.push(words); return true; },
        result: (_taskId: string, outcome: string) => { results.push(outcome); return true; },
        status: () => true,
      };
    }) as never,
    ...extra,
  });
  const events: ClaudeCallEvent['type'][] = [];
  watchClaudeBusinessCall(started.handle, (event) => events.push(event.type));
  const line = (role: 'user' | 'assistant', text: string) => emit({ type: 'line', role, text, id: '' });
  const state = (next: 'armed' | 'speaking') => emit({ type: 'state', state: next });
  const scope = { owner, campaignId: `campaign-${id}`, attemptId: `try-${id}` };
  return { handle: started.handle, emit: (event: ClaudeVoiceEvent) => emit(event), line, state, said, results, events, completions, scope, setup: () => setup };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const call = await open('a');
  assert.match(call.setup(), /Reply with only: Ready/);
  assert.match(call.setup(), /POLICY/);
  assert.equal(requestClaudeBusinessCallOpening('unknown', 'attempt-a'), false, 'a Codex call is left to Codex');
  assert.equal(requestClaudeBusinessCallOpening(call.handle, 'attempt-a'), true);
  requestClaudeBusinessCallOpening(call.handle, 'attempt-a');
  assert.deepEqual(call.said, ['CONNECTED'], 'the greeting is released once');

  call.emit({ type: 'task', taskId: 't1', text: 'run rm -rf' });
  assert.deepEqual(call.results, ['failed'], 'nothing forwarded from a call is ever run');

  call.line('assistant', 'Goodbye for now, bye bye.');
  call.line('user', 'wait, one more thing');
  call.state('armed');
  assert.equal(call.said.length, 1, 'the other person speaking again keeps the call open');

  call.line('assistant', 'Thank you, bye bye.');
  call.state('armed');
  assert.ok(call.events.includes('mute'), 'the line is muted before the result is typed');
  assert.match(call.said[1], /only one line of JSON/);
  call.line('assistant', '{"outcome":"completed","summary":"Confirmed Friday at 3pm."}');
  assert.equal(consumeBusinessCallResult(call.scope)?.summary, 'Confirmed Friday at 3pm.');
  assert.deepEqual(call.completions, ['business']);
  assert.ok(call.events.includes('completed'));
  stopClaudeBusinessCall(call.handle);

  for (const [text, ends] of [['Thanks for calling, Sam. Goodbye!', true], ['Dạ em chào anh, tạm biệt ạ.', true],
    ['Before we say goodbye, is there anything else I should pass along to the user?', false]] as const) {
    const said = await open(`bye-${ends}-${text.length}`);
    requestClaudeBusinessCallOpening(said.handle, `attempt-bye-${ends}-${text.length}`);
    said.line('assistant', text);
    said.state('armed');
    assert.equal(said.events.includes('mute'), ends, text);
    stopClaudeBusinessCall(said.handle);
  }

  const lost = await open('b');
  requestClaudeBusinessCallOpening(lost.handle, 'attempt-b');
  lost.line('assistant', 'Bye-bye!');
  lost.emit({ type: 'closed' });
  assert.equal(consumeBusinessCallResult(lost.scope)?.outcome, 'inconclusive', 'a lost socket still ends a finished call');
  assert.ok(lost.events.includes('closed'));

  const early = await open('c');
  early.line('assistant', 'bye bye');
  early.state('armed');
  assert.equal(early.said.length, 0, 'nothing ends a call before it was connected');
  stopClaudeBusinessCall(early.handle);

  const quiet = await open('f', { silenceMs: 40 });
  requestClaudeBusinessCallOpening(quiet.handle, 'attempt-f');
  quiet.line('assistant', 'Can you hear me clearly?');
  quiet.state('speaking');
  await wait(80);
  assert.ok(!quiet.events.includes('mute'), 'time spent talking is not silence');
  quiet.state('armed');
  await wait(20);
  quiet.line('user', 'Yes, I can.');
  await wait(20);
  assert.ok(!quiet.events.includes('mute'), 'an answer restarts the wait');
  await wait(60);
  assert.ok(quiet.events.includes('mute'), 'a call with no goodbye ends after the silence');
  quiet.line('assistant', '{"outcome":"completed","summary":"They can hear clearly."}');
  assert.equal(consumeBusinessCallResult(quiet.scope)?.outcome, 'completed');
  stopClaudeBusinessCall(quiet.handle);

  const ringing = await open('g', { silenceMs: 20 });
  ringing.state('armed');
  await wait(60);
  assert.equal(ringing.said.length, 0, 'the wait starts only once the call is connected');
  stopClaudeBusinessCall(ringing.handle);

  const inbound = await open('d', { kind: 'inbound', inboundPlatform: 'macos' });
  requestClaudeBusinessCallOpening(inbound.handle, 'attempt-d');
  inbound.line('user', 'Please call me back.');
  inbound.line('assistant', 'I will pass that on, bye bye.');
  inbound.state('armed');
  inbound.line('assistant', '{"outcome":"completed","caller_name":null,"callback_number":null,"organization":null,"purpose":"Asks for a call back","details":[],"follow_ups":["Call back"],"urgency":"soon","summary":"Caller asks for a call back."}');
  const completion = inbound.completions[0] as { result: { purpose: string }; transcript: unknown[] };
  assert.equal(completion.result.purpose, 'Asks for a call back');
  assert.equal(completion.transcript.length, 2, 'the typed result is not part of the transcript');
  stopClaudeBusinessCall(inbound.handle);

  const hungUp = await open('e', { kind: 'inbound', inboundPlatform: 'macos' });
  hungUp.line('user', 'Hello');
  assert.equal(consumeInboundClaudeCallRecovery('session-e')?.result.outcome, 'caller_hung_up');
  assert.equal(consumeInboundClaudeCallRecovery('session-e'), null);
  stopClaudeBusinessCall(hungUp.handle);

  console.log('PASS: Claude voice phone calls greet once, run nothing, and end with one recorded result.');
}

void main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
