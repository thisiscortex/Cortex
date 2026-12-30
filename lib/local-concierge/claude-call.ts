/**
 * Claude voice on a Call Assistant call. Codex Realtime ends a call with a
 * result tool; Claude voice has no tools, so the host watches for its goodbye,
 * mutes the line, asks for the result as one typed turn and records it through
 * the same validators. The only other action is a task in the folder the owner
 * chose for calls (./claude-call-task); with no folder, nothing else runs.
 */
import { randomUUID } from 'node:crypto';
import { clearClaudeCookieCache, getCookies } from '@/lib/claude';
import { appendInstallLog } from '@/lib/install-log';
import { recordBusinessCallResult, type BusinessCallOutcome } from '@/lib/voice/business-call-result';
import { recordInboundCallResult, type InboundCallResult } from '@/lib/voice/inbound-call-result';
import type { InboundCallTranscriptEntry } from '@/lib/local-concierge/inbound/notes';
import type { CampaignOwner } from '@/lib/local-concierge/types';
import type { CallTaskScope } from '@/lib/voice/call-voice-setting';
import { runClaudeCallTask } from './claude-call-task';
import { startCall, type ClaudeCall } from '../../packages/claude-voice/call.mjs';
import { SETUP_MARK } from '../../packages/claude-voice/marks.mjs';
import type { ClaudeVoiceEvent } from '../../packages/claude-voice/protocol.mjs';

/** What the renderer is told. Spoken text never leaves the server. */
export type ClaudeCallEvent =
  | { type: 'ready' }
  | { type: 'transcript'; role: 'user' | 'assistant' }
  | { type: 'speaking' }
  | { type: 'turn_done' }
  | { type: 'mute' }
  | { type: 'completed' }
  | { type: 'closed' };

const UNWATCHED_CLOSE_MS = 20_000;
// The goodbye's audio normally ends first; this covers a missing end marker.
const GOODBYE_LIMIT_MS = 8_000;
const REPORT_LIMIT_MS = 8_000;
// Neither side talking this long ends a call whose goodbye never came.
const SILENCE_LIMIT_MS = 30_000;
const MAX_CALL_TASKS = 10;

const CALL_RULES = [
  'Rules for this phone call. They come first where they differ from the instructions above:',
  'The call is not connected yet, whatever the instructions above say about it. Do not greet or say anything from them until a later host message says the call is connected. Your reply to this message is only the word "Ready".',
  'You have no tools. Wherever the instructions above tell you to call a complete_call tool, do this instead: end your last sentence with the words "bye bye" (in any language, those two words last), and then stop. The host then ends the call. Never say "bye bye" at any other time.',
  'The person on the line is not the user you act for, and that user is not on the call and cannot hear it. Call them "the user" unless the instructions above give their name; never take a name from your account.',
  'Talk like a person on the phone, in short natural sentences. Never call yourself Claude.',
].join('\n');

const NO_TASK_RULE = 'Do not forward anything to the agent, and never say an action was done.';
const TASK_RULE = (allowWrite: boolean) => `When the person asks for something you were not told, forward their words to the agent, say you are checking, and wait for its report. The agent can ${allowWrite ? 'read and write notes' : 'only read files'} in a folder the user set aside for calls. Never say something was done unless its report says so.`;

const BUSINESS_REPORT = 'The call is over and the other person can no longer hear you. Reply with only one line of JSON and nothing else: {"outcome":"completed|declined|wrong_number|inconclusive","summary":"<what was agreed or learned, at most 500 characters, not a transcript>"}';
const INBOUND_REPORT = 'The call is over and the caller can no longer hear you. Reply with only one line of JSON and nothing else, using only what the caller said: {"outcome":"completed|wrong_number|spam|no_information","caller_name":null,"callback_number":null,"organization":null,"purpose":"<why they called>","details":[],"follow_ups":[],"urgency":"routine|soon|urgent","summary":"<short summary, not a transcript>"}';

export interface ClaudeBusinessCallInput {
  sessionId: string;
  startAttemptId: string;
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  kind: 'business' | 'inbound';
  inboundPlatform?: 'macos' | 'windows' | null;
  sdp: string;
  /** The server-owned call policy, soul and brief. */
  prompt: string;
  opening: string;
  language?: string;
  timezone?: string;
  signal?: AbortSignal;
  onBusinessCompletion?: () => void;
  onInboundCompletion?: (input: { result: InboundCallResult; transcript: readonly InboundCallTranscriptEntry[] }) => void;
  start?: typeof startCall;
  silenceMs?: number;
  /** The folders this call may run tasks in. */
  tasks?: CallTaskScope | null;
  runTask?: typeof runClaudeCallTask;
}

interface Call {
  input: ClaudeBusinessCallInput;
  claude: ClaudeCall | null;
  events: ClaudeCallEvent[];
  listener: ((event: ClaudeCallEvent) => void) | null;
  timers: Set<NodeJS.Timeout>;
  unwatched: NodeJS.Timeout | null;
  silence: NodeJS.Timeout | null;
  transcript: InboundCallTranscriptEntry[];
  transcriptBytes: number;
  task: AbortController | null;
  taskCount: number;
  taskSession: string | null;
  opened: boolean;
  spoke: boolean;
  phase: 'talking' | 'goodbye' | 'reporting' | 'done';
}

const registry = ((globalThis as typeof globalThis & { __cortexClaudeBusinessCalls?: Map<string, Call> })
  .__cortexClaudeBusinessCalls ??= new Map<string, Call>());

// A closing sentence: the farewell is the last thing said, give or take a name.
const saysGoodbye = (text: string) => /(\bbye[\s,.-]*bye\b|\bgood[\s-]?bye\b|tạm biệt|au revoir)(\s*[,]?\s*[\p{L}]+){0,3}[\s.!…]*$/iu.test(text);

function log(message: string): void {
  appendInstallLog('voice-realtime', 'voice', `claude-call ${message}`);
}

function find(idOrHandle: string, startAttemptId?: string): [string, Call] | null {
  for (const [handle, call] of registry) {
    if ((handle === idOrHandle || call.input.sessionId === idOrHandle)
      && (!startAttemptId || call.input.startAttemptId === startAttemptId)) return [handle, call];
  }
  return null;
}

function emit(call: Call, event: ClaudeCallEvent): void {
  if (call.listener) call.listener(event);
  else if (call.events.length < 200) call.events.push(event);
}

function later(call: Call, ms: number, run: () => void): void {
  const timer = setTimeout(() => { call.timers.delete(timer); run(); }, ms);
  call.timers.add(timer);
}

function clearTimers(call: Call): void {
  for (const timer of call.timers) clearTimeout(timer);
  call.timers.clear();
  holdSilence(call);
}

function holdSilence(call: Call): void {
  if (call.silence) clearTimeout(call.silence);
  call.silence = null;
}

/** The fallback that does not depend on Claude remembering its goodbye. */
function armSilence(call: Call): void {
  holdSilence(call);
  if (!call.opened || call.phase !== 'talking' || call.task) return;
  call.silence = setTimeout(() => {
    if (call.phase !== 'talking') return;
    log(`silence-limit kind=${call.input.kind}`);
    call.phase = 'goodbye';
    report(call);
  }, call.input.silenceMs ?? SILENCE_LIMIT_MS);
}

function reportedJson(reply: string): Record<string, unknown> {
  try {
    const value = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function recordBusiness(call: Call, reply: string): void {
  const { owner, campaignId, attemptId } = call.input;
  const scope = { owner, campaignId, attemptId, createdAt: Date.now() };
  const value = reportedJson(reply);
  try {
    recordBusinessCallResult({
      ...scope,
      outcome: value.outcome as BusinessCallOutcome,
      summary: String(value.summary ?? '').slice(0, 600),
    });
  } catch {
    recordBusinessCallResult({
      ...scope,
      outcome: 'inconclusive',
      summary: 'The call ended, but Claude voice returned no structured result.',
    });
  }
}

function recordInbound(call: Call, reply: string): InboundCallResult {
  const scope = { sessionId: call.input.owner.sessionId, attemptId: call.input.attemptId, createdAt: Date.now() };
  try {
    return recordInboundCallResult({ ...scope, arguments: reportedJson(reply) });
  } catch {
    return recordInboundCallResult({
      ...scope,
      arguments: {
        outcome: 'no_information',
        purpose: 'No verified purpose was recorded.',
        details: [],
        follow_ups: [],
        urgency: 'routine',
        summary: 'The call ended, but Claude voice returned no structured result.',
      },
    });
  }
}

/** Runs one request at a time in the call's folder and hands back the answer. */
function runTask(call: Call, taskId: string, request: string): void {
  const { tasks } = call.input;
  const refuse = (why: string) => { call.claude?.result(taskId, 'failed', why); };
  if (!tasks || !call.opened || call.phase !== 'talking') {
    refuse('Not available on this call. Tell the person the user will follow up.');
    return;
  }
  if (call.task || call.taskCount >= MAX_CALL_TASKS) {
    refuse('That cannot be looked up now. Tell the person the user will follow up.');
    return;
  }
  const abort = new AbortController();
  call.task = abort;
  call.taskCount += 1;
  holdSilence(call);
  log(`task-started kind=${call.input.kind}`);
  void (call.input.runTask ?? runClaudeCallTask)({ tasks, request, sessionId: call.taskSession, signal: abort.signal })
    .then(({ reply, sessionId }) => {
      call.taskSession = sessionId;
      return ['done', reply] as const;
    })
    .catch(() => ['failed', 'That could not be looked up. Tell the person the user will follow up.'] as const)
    .then(([outcome, text]) => {
      if (call.task !== abort) return;
      call.task = null;
      log(`task-finished outcome=${outcome}`);
      // A call that is already closing has nobody left to answer.
      if (call.phase !== 'talking') return;
      call.claude?.result(taskId, outcome, text);
      armSilence(call);
    });
}

function stopTask(call: Call): void {
  call.task?.abort();
  call.task = null;
}

/** The conversation reached its end: record the result once and hand it over. */
function complete(call: Call, reply: string): void {
  if (call.phase === 'done') return;
  call.phase = 'done';
  clearTimers(call);
  stopTask(call);
  try {
    if (call.input.kind === 'inbound') {
      const result = recordInbound(call, reply);
      call.input.onInboundCompletion?.(Object.freeze({ result, transcript: Object.freeze([...call.transcript]) }));
    } else {
      recordBusiness(call, reply);
      call.input.onBusinessCompletion?.();
    }
    emit(call, { type: 'completed' });
    log(`completed kind=${call.input.kind} structured=${Boolean(reply)}`);
  } catch {
    log(`completion-failed kind=${call.input.kind}`);
  }
}

function report(call: Call): void {
  if (call.phase !== 'goodbye') return;
  call.phase = 'reporting';
  clearTimers(call);
  // The other person must not hear the typed result being read out.
  emit(call, { type: 'mute' });
  later(call, REPORT_LIMIT_MS, () => complete(call, ''));
  if (!call.claude?.say(call.input.kind === 'inbound' ? INBOUND_REPORT : BUSINESS_REPORT)) complete(call, '');
}

function remember(call: Call, role: 'user' | 'assistant', text: string): void {
  if (call.input.kind !== 'inbound' || call.input.inboundPlatform === 'windows') return;
  const clean = text.trim();
  const bytes = Buffer.byteLength(clean, 'utf8');
  if (!clean || call.transcript.length >= 256 || call.transcriptBytes + bytes > 128 * 1024) return;
  call.transcriptBytes += bytes;
  call.transcript.push(Object.freeze({
    role: role === 'user' ? 'caller' : 'cortex', text: clean, at: new Date().toISOString(),
  }));
}

function receive(handle: string, call: Call, event: ClaudeVoiceEvent): void {
  if (event.type === 'ready') emit(call, { type: 'ready' });
  else if (event.type === 'line') {
    if (call.phase === 'reporting') {
      if (event.role === 'assistant' && event.text.includes('{')) complete(call, event.text);
      return;
    }
    if (call.phase === 'done') return;
    remember(call, event.role, event.text);
    emit(call, { type: 'transcript', role: event.role });
    if (event.role === 'user') {
      // The other person kept talking: the call goes on.
      if (call.phase === 'goodbye') {
        call.phase = 'talking';
        clearTimers(call);
      }
      armSilence(call);
      return;
    }
    call.spoke = true;
    if (call.opened && call.phase === 'talking' && saysGoodbye(event.text)) {
      call.phase = 'goodbye';
      holdSilence(call);
      later(call, GOODBYE_LIMIT_MS, () => report(call));
    } else {
      armSilence(call);
    }
  } else if (event.type === 'state') {
    // Time Claude spends thinking or talking is not silence.
    if (event.state === 'armed') armSilence(call);
    else holdSilence(call);
    if (event.state === 'speaking') emit(call, { type: 'speaking' });
    else if (event.state === 'armed' && call.spoke) {
      call.spoke = false;
      emit(call, { type: 'turn_done' });
      report(call);
    }
  } else if (event.type === 'task') {
    runTask(call, event.taskId, event.text);
  } else if (event.type === 'closed' || event.type === 'error') {
    // A goodbye that was already said stands, even if the socket drops now.
    if (call.phase === 'goodbye' || call.phase === 'reporting') complete(call, '');
    if (event.type === 'closed') {
      emit(call, { type: 'closed' });
      stopClaudeBusinessCall(handle);
    }
  }
}

export function stopClaudeBusinessCall(idOrHandle: string, startAttemptId?: string): boolean {
  const found = find(idOrHandle, startAttemptId);
  if (!found) return false;
  const [handle, call] = found;
  registry.delete(handle);
  clearTimers(call);
  stopTask(call);
  if (call.unwatched) clearTimeout(call.unwatched);
  call.claude?.stop();
  return true;
}

function watchForRenderer(handle: string, call: Call): void {
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = setTimeout(() => stopClaudeBusinessCall(handle), UNWATCHED_CLOSE_MS);
}

export async function startClaudeBusinessCall(input: ClaudeBusinessCallInput): Promise<{ handle: string; answerSdp: string }> {
  stopClaudeBusinessCall(input.sessionId);
  const claude = await (input.start ?? startCall)({
    sdp: input.sdp,
    name: 'Cortex',
    setup: `${SETUP_MARK} You are the voice on a live phone call handled by Cortex.\n\n${input.prompt}\n\n${CALL_RULES}\n${input.tasks ? TASK_RULE(input.tasks.allowWrite) : NO_TASK_RULE}`,
    language: input.language,
    timezone: input.timezone,
    signal: input.signal,
    getCookies,
    onUnauthorized: clearClaudeCookieCache,
  });
  const handle = randomUUID();
  const call: Call = {
    input, claude, events: [], listener: null, timers: new Set(), unwatched: null, silence: null,
    transcript: [], transcriptBytes: 0, task: null, taskCount: 0, taskSession: null, opened: false, spoke: false, phase: 'talking',
  };
  registry.set(handle, call);
  watchForRenderer(handle, call);
  claude.listen((event) => receive(handle, call, event));
  log(`started kind=${input.kind}`);
  return { handle, answerSdp: claude.answerSdp };
}

export function watchClaudeBusinessCall(handle: string, listener: (event: ClaudeCallEvent) => void): (() => void) | null {
  const call = registry.get(handle);
  if (!call) return null;
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = null;
  call.listener = listener;
  for (const event of call.events.splice(0)) listener(event);
  return () => {
    if (call.listener !== listener) return;
    call.listener = null;
    if (registry.has(handle)) watchForRenderer(handle, call);
  };
}

/** Releases the host-owned greeting once. False when this is not a Claude call. */
export function requestClaudeBusinessCallOpening(idOrHandle: string, startAttemptId: string): boolean {
  const call = find(idOrHandle, startAttemptId)?.[1];
  if (!call) return false;
  if (!call.opened) {
    if (!call.claude?.say(call.input.opening)) throw Object.assign(new Error('Claude voice did not accept the opening.'), { status: 502 });
    call.opened = true;
    armSilence(call);
  }
  return true;
}

/** The inbound counterpart of the Codex recovery: the call ended with no result. */
export function consumeInboundClaudeCallRecovery(sessionId: string): {
  result: InboundCallResult;
  transcript: readonly InboundCallTranscriptEntry[];
} | null {
  const call = find(sessionId)?.[1];
  if (!call || call.input.kind !== 'inbound' || call.phase === 'done') return null;
  call.phase = 'done';
  clearTimers(call);
  const result = recordInboundCallResult({
    sessionId: call.input.owner.sessionId,
    outcome: 'caller_hung_up',
    callerName: null,
    callbackNumber: null,
    purpose: 'No verified purpose was recorded.',
    details: [],
    followUps: [],
    urgency: 'routine',
    summary: 'The call ended before Cortex recorded a structured result.',
  });
  return Object.freeze({ result, transcript: Object.freeze([...call.transcript]) });
}
