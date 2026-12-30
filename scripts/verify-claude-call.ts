/**
 * Offline check of the Claude voice phone-call host: setup, opening, goodbye,
 * the typed result turn and the fallbacks. No socket, no login, no phone.
 */
import { claudeCallTaskArgs } from '../lib/local-concierge/claude-call-task';
import { callTaskFolder, callTaskScope, setCallTaskWrite } from '../lib/voice/call-voice-setting';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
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
  const answers: string[][] = [];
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
        result: (taskId: string, outcome: string, text: string) => { results.push(outcome); answers.push([taskId, outcome, text]); return true; },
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
  return { handle: started.handle, emit: (event: ClaudeVoiceEvent) => emit(event), line, state, said, results, answers, events, completions, scope, setup: () => setup };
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

  const asked: { request: string; sessionId: string | null }[] = [];
  let answer!: (reply: string) => void;
  const tasks = { folder: '/tmp/call-folder', shared: null, allowWrite: false };
  const helper = await open('h', {
    tasks,
    silenceMs: 40,
    runTask: async (input) => {
      asked.push({ request: input.request, sessionId: input.sessionId });
      return { reply: await new Promise<string>((resolve) => { answer = resolve; }), sessionId: 'task-session' };
    },
  });
  helper.emit({ type: 'task', taskId: 't1', text: 'How much is a case?' });
  assert.equal(helper.results.at(-1), 'failed', 'nothing runs before the call is connected');
  requestClaudeBusinessCallOpening(helper.handle, 'attempt-h');
  helper.emit({ type: 'task', taskId: 't2', text: 'How much is a case?' });
  await wait(80);
  assert.ok(!helper.events.includes('mute'), 'waiting for a task is not silence');
  helper.emit({ type: 'task', taskId: 't3', text: 'And a charger?' });
  assert.deepEqual(helper.answers.at(-1)?.slice(0, 2), ['t3', 'failed'], 'one task at a time');
  answer('A case is 120000 dong.');
  await wait(10);
  assert.deepEqual(helper.answers.at(-1), ['t2', 'done', 'A case is 120000 dong.']);
  helper.emit({ type: 'task', taskId: 't4', text: 'Anything else?' });
  assert.equal(asked.at(-1)?.sessionId, 'task-session', 'follow-ups resume the same session');
  stopClaudeBusinessCall(helper.handle);
  answer('Too late.');
  await wait(10);
  assert.ok(!helper.answers.some(([id]) => id === 't4'), 'a stopped call gets no answer');

  const flags = () => true;
  const readOnly = claudeCallTaskArgs(tasks, null, flags).args;
  assert.equal(readOnly[readOnly.indexOf('--tools') + 1], 'Read,Grep,Glob');
  for (const flag of ['--restricted', '--strict-mcp-config']) assert.ok(readOnly.includes(flag), flag);
  const writing = claudeCallTaskArgs({ ...tasks, allowWrite: true }, 'task-session', flags).args;
  assert.equal(writing[writing.indexOf('--tools') + 1], 'Read,Write,Edit,Grep,Glob');
  assert.ok(!writing.join(' ').includes('Bash'), 'a call never gets a shell');
  assert.throws(() => claudeCallTaskArgs(tasks, null, () => false), /too old/);

  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'call-home-')));
  fs.mkdirSync(path.join(home, '.ssh'));
  const fixed = path.join(home, 'call-assistant');
  assert.deepEqual(callTaskFolder(fixed), { folder: fixed, allowWrite: false }, 'read only until the owner allows notes');
  assert.ok(fs.statSync(path.join(fixed, 'shared')).isDirectory());
  setCallTaskWrite(true, fixed);
  assert.equal(callTaskFolder(fixed)?.allowWrite, true);
  const root = path.join(home, 'shop');
  fs.mkdirSync(root);
  const own = callTaskScope({ folder: root, allowWrite: true }, '+84919000111')!;
  assert.deepEqual(own, { folder: path.join(root, 'contacts', '+84919000111'), shared: path.join(root, 'shared'), allowWrite: true });
  for (const unknown of [null, '../shared', '0919000111']) {
    assert.deepEqual(callTaskScope({ folder: root, allowWrite: true }, unknown), { folder: path.join(root, 'shared'), shared: null, allowWrite: false }, String(unknown));
  }
  fs.symlinkSync(path.join(home, '.ssh'), path.join(root, 'contacts', '+84919000222'));
  assert.equal(callTaskScope({ folder: root, allowWrite: true }, '+84919000222'), null, 'a linked contact folder is refused');
  const scoped = claudeCallTaskArgs(own, null, flags).args;
  assert.equal(scoped[scoped.indexOf('--add-dir') + 1], own.shared);
  assert.equal(scoped[scoped.indexOf('--disallowedTools') + 1], `Edit(/${own.shared}/**)`);
  fs.rmSync(home, { recursive: true, force: true });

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
