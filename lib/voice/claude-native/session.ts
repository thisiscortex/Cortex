/**
 * Server side of one Claude native voice call. Node owns the claude.ai socket
 * (the renderer cannot send the Desktop session's cookie); audio flows directly
 * between the renderer and Claude over WebRTC.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { clearClaudeCookieCache, getCookies } from '@/lib/claude';
import {
  ClaudeVoiceProtocol,
  claudeVoiceUrl,
  type ClaudeTaskOutcome,
  type ClaudeVoiceEvent,
} from './protocol';

const START_TIMEOUT_MS = 12_000;
const KEEPALIVE_MS = 3_000;
const PEER_ACK_MS = 30_000;
// A renderer that reloaded or crashed never sends Stop.
const UNWATCHED_CLOSE_MS = 20_000;
const MAX_BUFFERED_EVENTS = 500;

export class ClaudeVoiceUnavailableError extends Error {
  readonly code = 'claude_voice_unavailable';
}

interface Call {
  socket: WebSocket;
  protocol: ClaudeVoiceProtocol;
  queue: ClaudeVoiceEvent[];
  listener: ((event: ClaudeVoiceEvent) => void) | null;
  timers: Set<NodeJS.Timeout>;
  unwatched: NodeJS.Timeout | null;
  closed: boolean;
}

// Route bundles each get their own module state.
const registry = ((globalThis as typeof globalThis & { __cortexClaudeVoiceCalls?: Map<string, Call> })
  .__cortexClaudeVoiceCalls ??= new Map<string, Call>());

function emit(call: Call, event: ClaudeVoiceEvent): void {
  if (call.listener) call.listener(event);
  else if (call.queue.length < MAX_BUFFERED_EVENTS) call.queue.push(event);
}

function transmit(call: Call, frame: Record<string, unknown> | null): boolean {
  if (!frame || call.socket.readyState !== WebSocket.OPEN) return false;
  call.socket.send(JSON.stringify(frame));
  return true;
}

export function stopClaudeVoiceCall(handle: string): boolean {
  const call = registry.get(handle);
  if (!call) return false;
  registry.delete(handle);
  call.closed = true;
  for (const timer of call.timers) clearInterval(timer);
  if (call.unwatched) clearTimeout(call.unwatched);
  if (call.socket.readyState === WebSocket.OPEN) {
    transmit(call, { type: 'close_stream' });
    call.socket.close(1000);
  } else {
    call.socket.terminate();
  }
  emit(call, { type: 'closed' });
  return true;
}

function watchForRenderer(handle: string, call: Call): void {
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = setTimeout(() => stopClaudeVoiceCall(handle), UNWATCHED_CLOSE_MS);
}

export async function startClaudeVoiceCall(input: {
  sdp: string;
  agentName: string;
  agentSetup: string;
  language?: string;
  timezone?: string;
  signal?: AbortSignal;
}): Promise<{ handle: string; answerSdp: string }> {
  const cookies = await getCookies().catch(() => null);
  if (!cookies?.sessionKey || !cookies.lastActiveOrg) {
    throw new ClaudeVoiceUnavailableError('Claude voice needs a signed-in Claude Desktop app.');
  }
  const cookie = Object.entries(cookies)
    .filter(([key, value]) => /^[A-Za-z0-9._-]+$/.test(key) && typeof value === 'string' && !/[;\r\n]/.test(value))
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
  input.signal?.throwIfAborted();

  const handle = randomUUID();
  const socket = new WebSocket(claudeVoiceUrl({
    orgId: cookies.lastActiveOrg,
    agentSubject: `local_${randomUUID()}`,
    language: input.language,
    timezone: input.timezone,
  }), {
    origin: 'https://claude.ai',
    headers: { Cookie: cookie },
    followRedirects: false,
    handshakeTimeout: 8_000,
    maxPayload: 2 * 1024 * 1024,
  });
  const call: Call = {
    socket,
    protocol: new ClaudeVoiceProtocol({ name: input.agentName, setup: input.agentSetup }),
    queue: [],
    listener: null,
    timers: new Set(),
    unwatched: null,
    closed: false,
  };
  registry.set(handle, call);

  try {
    const answerSdp = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new ClaudeVoiceUnavailableError('Claude voice did not answer in time.')), START_TIMEOUT_MS);
      const fail = (message: string) => {
        clearTimeout(timer);
        reject(new ClaudeVoiceUnavailableError(message));
      };
      input.signal?.addEventListener('abort', () => fail('Claude voice start was cancelled.'), { once: true });
      socket.on('unexpected-response', (request, response) => {
        const status = response.statusCode;
        // A rejected cookie jar must be re-read from Claude Desktop next time.
        if (status === 401 || status === 403) clearClaudeCookieCache();
        response.destroy();
        request.destroy();
        fail(`Claude voice refused the connection (HTTP ${status}).`);
      });
      socket.on('error', () => fail('Could not reach Claude voice.'));
      socket.on('close', (code) => {
        fail(`Claude voice closed the connection (${code}).`);
        if (call.closed) return;
        if (code !== 1000) emit(call, { type: 'error', error: `Claude voice connection was lost (${code}).` });
        stopClaudeVoiceCall(handle);
      });
      socket.on('message', (bytes, binary) => {
        if (binary) return;
        let frame: { type?: unknown; data?: { sdp?: unknown } };
        try { frame = JSON.parse(bytes.toString()); } catch { return; }
        const result = call.protocol.receive(frame);
        for (const outgoing of result.send) transmit(call, outgoing);
        for (const event of result.events) emit(call, event);
        if (frame.type === 'session_server_initialized') {
          transmit(call, { type: 'media_offer', data: { sdp: input.sdp } });
        } else if (frame.type === 'media_answer' && typeof frame.data?.sdp === 'string') {
          clearTimeout(timer);
          resolve(frame.data.sdp);
        }
      });
    });
    call.timers.add(setInterval(() => transmit(call, { type: 'keep_alive' }), KEEPALIVE_MS));
    call.timers.add(setInterval(() => transmit(call, call.protocol.ack()), PEER_ACK_MS));
    watchForRenderer(handle, call);
    return { handle, answerSdp };
  } catch (error) {
    stopClaudeVoiceCall(handle);
    throw error;
  }
}

export function watchClaudeVoiceCall(handle: string, listener: (event: ClaudeVoiceEvent) => void): (() => void) | null {
  const call = registry.get(handle);
  if (!call) return null;
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = null;
  call.listener = listener;
  for (const event of call.queue.splice(0)) listener(event);
  return () => {
    if (call.listener !== listener) return;
    call.listener = null;
    if (!call.closed) watchForRenderer(handle, call);
  };
}

export function reportClaudeVoiceTask(handle: string, report:
  | { kind: 'result'; taskId: string; outcome: ClaudeTaskOutcome; text: string }
  | { kind: 'status'; taskId: string; text: string },
): boolean {
  const call = registry.get(handle);
  if (!call) return false;
  return transmit(call, report.kind === 'result'
    ? call.protocol.result(report.taskId, report.outcome, report.text)
    : call.protocol.status(report.taskId, report.text));
}
