/**
 * One Claude voice call: owns the claude.ai socket and relays its events. Audio
 * does not pass through here; it flows over WebRTC between the caller and Claude.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { ClaudeVoiceProtocol, claudeVoiceUrl } from './protocol.mjs';

const START_TIMEOUT_MS = 12_000;
const KEEPALIVE_MS = 3_000;
const PEER_ACK_MS = 30_000;
const MAX_BUFFERED_EVENTS = 500;

export class ClaudeVoiceUnavailableError extends Error {
  code = 'claude_voice_unavailable';
}

function cookieHeader(cookies) {
  return Object.entries(cookies)
    .filter(([key, value]) => /^[A-Za-z0-9._-]+$/.test(key) && typeof value === 'string' && !/[;\r\n]/.test(value))
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

export async function startCall({
  sdp, name, setup, language, timezone, voice, getCookies, onUnauthorized, signal,
  createSocket = (url, options) => new WebSocket(url, options),
}) {
  const cookies = await getCookies().catch(() => null);
  if (!cookies?.sessionKey || !cookies.lastActiveOrg) {
    throw new ClaudeVoiceUnavailableError('Claude voice needs a signed-in Claude Desktop app.');
  }
  signal?.throwIfAborted();

  const socket = createSocket(claudeVoiceUrl({
    orgId: cookies.lastActiveOrg,
    agentSubject: `local_${randomUUID()}`,
    language,
    timezone,
    voice,
  }), {
    origin: 'https://claude.ai',
    headers: { Cookie: cookieHeader(cookies) },
    followRedirects: false,
    handshakeTimeout: 8_000,
    maxPayload: 2 * 1024 * 1024,
  });
  const protocol = new ClaudeVoiceProtocol({ name, setup });
  const queue = [];
  const timers = new Set();
  let listener = null;
  let closed = false;

  const emit = (event) => {
    if (listener) listener(event);
    else if (queue.length < MAX_BUFFERED_EVENTS) queue.push(event);
  };
  const transmit = (frame) => {
    if (!frame || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(frame));
    return true;
  };
  const stop = () => {
    if (closed) return;
    closed = true;
    for (const timer of timers) clearInterval(timer);
    if (socket.readyState === WebSocket.OPEN) {
      transmit({ type: 'close_stream' });
      socket.close(1000);
    } else {
      socket.terminate();
    }
    emit({ type: 'closed' });
  };

  const call = {
    answerSdp: '',
    get closed() { return closed; },
    stop,
    /** Buffered events are delivered first. Returns a function that detaches. */
    listen(next) {
      listener = next;
      for (const event of queue.splice(0)) next(event);
      return () => {
        if (listener !== next) return false;
        listener = null;
        return true;
      };
    },
    say: (words) => transmit(protocol.say(words)),
    result: (taskId, outcome, text) => transmit(protocol.result(taskId, outcome, text)),
    status: (taskId, text) => transmit(protocol.status(taskId, text)),
  };

  try {
    call.answerSdp = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ClaudeVoiceUnavailableError('Claude voice did not answer in time.')), START_TIMEOUT_MS);
      const fail = (message) => {
        clearTimeout(timer);
        reject(new ClaudeVoiceUnavailableError(message));
      };
      signal?.addEventListener('abort', () => fail('Claude voice start was cancelled.'), { once: true });
      socket.on('unexpected-response', (request, response) => {
        const status = response.statusCode;
        if (status === 401 || status === 403) onUnauthorized?.();
        response.destroy();
        request.destroy();
        fail(`Claude voice refused the connection (HTTP ${status}).`);
      });
      socket.on('error', () => fail('Could not reach Claude voice.'));
      socket.on('close', (code) => {
        fail(`Claude voice closed the connection (${code}).`);
        if (closed) return;
        if (code !== 1000) emit({ type: 'error', error: `Claude voice connection was lost (${code}).` });
        stop();
      });
      socket.on('message', (bytes, binary) => {
        if (binary) return;
        let frame;
        try { frame = JSON.parse(bytes.toString()); } catch { return; }
        const result = protocol.receive(frame);
        for (const outgoing of result.send) transmit(outgoing);
        for (const event of result.events) emit(event);
        if (frame.type === 'session_server_initialized') {
          transmit({ type: 'media_offer', data: { sdp } });
        } else if (frame.type === 'media_answer' && typeof frame.data?.sdp === 'string') {
          clearTimeout(timer);
          resolve(frame.data.sdp);
        }
      });
    });
  } catch (error) {
    stop();
    throw error;
  }
  timers.add(setInterval(() => transmit({ type: 'keep_alive' }), KEEPALIVE_MS));
  timers.add(setInterval(() => transmit(protocol.ack()), PEER_ACK_MS));
  return call;
}
