/**
 * Live compatibility smoke test for Codex's experimental realtime voice
 * app-server surface. It requires an authenticated `codex login` and is not
 * suitable for CI without an explicit authenticated test account.
 *
 * The test intentionally sends an SDP offer with no live ICE peer. It verifies
 * that the current v3 WebRTC wire is accepted far enough to return an SDP
 * answer; it is not suitable for CI without an explicit authenticated account.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCodexBin } from '../lib/paths';
import {
  REALTIME_FEATURE_CONFIG,
  REALTIME_WEBRTC_VERSION,
  defaultRealtimeVoice,
  realtimeStartParams,
  type RealtimeVoicesList,
} from '../lib/voice/codex-realtime-protocol';
import { composeRealtimePrompt } from '../lib/voice/persona';

const REQUEST_TIMEOUT_MS = 30_000;
const NOTIFICATION_TIMEOUT_MS = 10_000;

export const CANNED_OFFER_SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:cortexverify',
  'a=ice-pwd:cortexverifycortexverifycortex',
  'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  'a=setup:actpass',
  'a=mid:0',
  'a=sendrecv',
  'a=rtcp-mux',
  'a=rtpmap:111 opus/48000/2',
  '',
].join('\r\n');

interface RpcError {
  code?: number;
  message?: string;
  data?: unknown;
}

export interface RpcMessage {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: RpcError;
}

export class JsonRpcHarness {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  private stdoutBuffer = '';
  private stderr = '';
  readonly notifications: RpcMessage[] = [];
  readonly serverRequests: RpcMessage[] = [];

  constructor(readonly child: ChildProcess) {
    child.stdout?.on('data', (chunk: Buffer) => this.drain(chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr += chunk.toString(); });
    child.on('error', (error) => this.rejectAll(error));
    child.on('close', (code) => this.rejectAll(new Error(this.stderrTail() || `codex app-server exited with code ${code}`)));
  }

  request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    return this.withTimeout(new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    }), `${method} timed out`);
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  respond(id: number | string, result: unknown): void {
    this.write({ id, result });
  }

  async waitForNotification(methods: readonly string[], fromIndex = 0): Promise<RpcMessage> {
    const existing = this.notifications.slice(fromIndex).find((message) => message.method && methods.includes(message.method));
    if (existing) return existing;
    return this.withTimeout(new Promise((resolve) => {
      const timer = setInterval(() => {
        const notification = this.notifications.slice(fromIndex).find((message) => message.method && methods.includes(message.method));
        if (notification) {
          clearInterval(timer);
          resolve(notification);
        }
      }, 25);
      timer.unref();
    }), 'realtime call was accepted but emitted no response notification', NOTIFICATION_TIMEOUT_MS) as Promise<RpcMessage>;
  }

  stderrTail(): string {
    return this.stderr.trim().slice(-2_000);
  }

  private write(message: RpcMessage): void {
    if (!this.child.stdin?.writable) throw new Error('codex app-server stdin is not writable');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private drain(chunk: string): void {
    this.stdoutBuffer += chunk;
    let newline: number;
    while ((newline = this.stdoutBuffer.indexOf('\n')) !== -1) {
      const line = this.stdoutBuffer.slice(0, newline);
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message: RpcMessage;
      try {
        message = JSON.parse(line) as RpcMessage;
      } catch {
        continue;
      }
      if (typeof message.id === 'number' && !message.method) {
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        if (message.error) pending.reject(rpcError(message.error));
        else pending.resolve(message.result);
        continue;
      }
      if (message.method && message.id === undefined) this.notifications.push(message);
      else if (message.method && message.id !== undefined) this.serverRequests.push(message);
    }
  }

  private withTimeout<T>(promise: Promise<T>, description: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(description)), timeoutMs);
      timer.unref();
      promise.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
      );
    });
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

function rpcError(error: RpcError): Error {
  const detail = typeof error.data === 'string' ? `: ${error.data}` : '';
  return new Error(error.message ? `${error.message}${detail}` : `Codex JSON-RPC error ${error.code ?? ''}`.trim());
}

export function voicesFrom(result: unknown): RealtimeVoicesList {
  const value = (result && typeof result === 'object' && 'voices' in result)
    ? (result as { voices?: unknown }).voices
    : result;
  if (!value || typeof value !== 'object') throw new Error('thread/realtime/listVoices returned no voice object');
  const voices = value as Partial<RealtimeVoicesList>;
  if (!Array.isArray(voices.v1) || !Array.isArray(voices.v2) || typeof voices.defaultV1 !== 'string' || typeof voices.defaultV2 !== 'string') {
    throw new Error('thread/realtime/listVoices returned an incomplete voice object');
  }
  return {
    v1: voices.v1.filter((voice): voice is RealtimeVoicesList['v1'][number] => typeof voice === 'string'),
    v2: voices.v2.filter((voice): voice is RealtimeVoicesList['v2'][number] => typeof voice === 'string'),
    defaultV1: voices.defaultV1,
    defaultV2: voices.defaultV2,
  };
}

export function isProtocolRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /method not found|unknown (?:field|variant)|missing (?:field|parameter)|invalid params?|experimental(?:\s+feature)?|realtime_conversation|feature (?:flag )?(?:is )?(?:disabled|not enabled)|unsupported method|not supported for v\d/i.test(message);
}

/**
 * The backend declining a synthetic SDP offer is the expected outcome here —
 * there is no real ICE agent behind it. Being refused *before* the offer is ever
 * considered is not: a 401/403 means this account cannot open a realtime voice
 * session at all, which is the difference between "the verifier's fake offer was
 * rejected" and "the feature does not work for this user". Without this check
 * the run reports PASS on a completely broken integration.
 */
export function isAccessDenial(message: string): boolean {
  return /\b40[13]\b|forbidden|unauthorized|access denied|not entitled|no access/i.test(message);
}

export async function verifyCodexRealtimeVoice(): Promise<void> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-realtime-voice-'));
  const child = spawn(findCodexBin(), ['app-server', '-c', REALTIME_FEATURE_CONFIG], {
    cwd,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rpc = new JsonRpcHarness(child);

  try {
    await rpc.request('initialize', {
      clientInfo: { name: 'cortex-realtime-voice-verifier', title: 'Cortex realtime voice verifier', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    rpc.notify('initialized', {});

    const listed = voicesFrom(await rpc.request('thread/realtime/listVoices', {}));
    assert.ok(listed.v1.length > 0, 'thread/realtime/listVoices returned no v1 voices');
    assert.ok(listed.defaultV1, 'thread/realtime/listVoices returned no default v1 voice');

    const started = await rpc.request('thread/start', {
      cwd,
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
    }) as { thread?: { id?: unknown }; threadId?: unknown };
    const threadId = typeof started?.thread?.id === 'string'
      ? started.thread.id
      : typeof started?.threadId === 'string'
        ? started.threadId
        : null;
    assert.ok(threadId, 'thread/start returned no thread id');

    const speechPrompt = composeRealtimePrompt('cortex', 'Use a calm verifier voice.');
    const params = realtimeStartParams({
      threadId,
      offerSdp: CANNED_OFFER_SDP,
      voice: defaultRealtimeVoice(listed),
      prompt: speechPrompt,
    });
    assert.equal(params.version, REALTIME_WEBRTC_VERSION, 'realtime verifier must exercise the production WebRTC version');
    assert.equal(params.flushTranscriptTailOnSessionEnd, false,
      'Stop must not create a dangling transcript-tail provider turn');
    assert.equal(params.prompt, speechPrompt, 'realtime verifier must exercise the production personality prompt field');
    try {
      await rpc.request('thread/realtime/start', params);
    } catch (error) {
      if (isProtocolRejection(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      assert.ok(!isAccessDenial(message), `realtime voice is not available for this ChatGPT account: ${message}`);
      console.log(`PASS: realtime ${REALTIME_WEBRTC_VERSION} start routed to the backend and declined the canned SDP (${message})`);
      return;
    }

    const notification = await rpc.waitForNotification([
      'thread/realtime/sdp',
      'thread/realtime/error',
      'thread/realtime/closed',
    ]);
    // `thread/realtime/start` returns {} and reports the real outcome
    // asynchronously, so the notification body is the only evidence of whether
    // the call actually reached a working session.
    const detail = String(
      (notification.params as any)?.message
      ?? (notification.params as any)?.reason
      ?? '',
    );
    assert.ok(
      !isAccessDenial(detail),
      `realtime voice is not available for this ChatGPT account: ${detail}`,
    );
    assert.equal(
      notification.method,
      'thread/realtime/sdp',
      `realtime ${REALTIME_WEBRTC_VERSION} start must return an SDP answer, received ${notification.method}${detail ? ` (${detail})` : ''}`,
    );
    console.log(`PASS: realtime ${REALTIME_WEBRTC_VERSION} start accepted and emitted ${notification.method}${detail ? ` (${detail})` : ''}`);
  } catch (error) {
    const stderr = rpc.stderrTail();
    if (stderr) console.error(`codex app-server stderr:\n${stderr}`);
    throw error;
  } finally {
    child.stdin?.end();
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
      try { child.kill('SIGTERM'); } catch { /* process already exited */ }
      await Promise.race([
        closed,
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  await verifyCodexRealtimeVoice();
}
