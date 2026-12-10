import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isCliUpdateRunningForEngine } from '@/lib/cli-update-manager';
import { AppServerClient, initializeClient } from '@/lib/engines/codex-app-server';
import { findCodexBin } from '@/lib/paths';
import { tryAcquireSessionTurn, type SessionTurnLease } from '@/lib/session-turn-gate';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '@/lib/self-debug/feature-store';
import type { FeatureIncident, FeatureRecord } from '@/lib/self-debug/features';
import {
  realtimeStartParams,
  type RealtimeVoice,
  type RealtimeVoicesList,
} from '@/lib/voice/codex-realtime-protocol';
import { realtimeSpeechExtraConfig } from '@/lib/voice/codex-realtime-session';
import { realtimeRelayProcessEnv } from '@/lib/voice/realtime-relay-tools';

const SESSION_START_TIMEOUT_MS = 20_000;
const APPEND_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 2_500;
const SESSION_IDLE_TIMEOUT_MS = 60_000;
const MAX_SDP_CHARS = 128 * 1024;
const MAX_SPEECH_CHARS = 16_000;
const MAX_CONCURRENT_SESSIONS = 4;
const RENDERER_FAILURE_CODES = new Set(['peer_failed', 'no_audio', 'playback_failed', 'request_failed']);

const READ_ALOUD_PROMPT = [
  'This is a one-way Read Aloud session.',
  'Remain completely silent when the session starts.',
  'Only text supplied through appendSpeech may be spoken.',
  'Speak that text verbatim without adding, removing, summarizing, or answering anything.',
].join(' ');

export interface CodexReadAloudStartResult {
  handle: string;
  answerSdp: string;
  incident: FeatureIncident;
}

interface RuntimeState {
  sessions: Map<string, CodexReadAloudSession>;
  exitHookInstalled: boolean;
}

declare global {
  // Next route entry points and development reloads may evaluate this module
  // more than once. The process-global registry keeps handles resolvable.
  // eslint-disable-next-line no-var
  var __cortexCodexReadAloudRuntime: RuntimeState | undefined;
}

const RUNTIME: RuntimeState = globalThis.__cortexCodexReadAloudRuntime || {
  sessions: new Map(),
  exitHookInstalled: false,
};
globalThis.__cortexCodexReadAloudRuntime = RUNTIME;

function readAloudError(message: string, status = 502): Error {
  return Object.assign(new Error(message), { status });
}

function withDeadline<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => finish(() => reject(readAloudError(message, 503))), timeoutMs);
    timer.unref?.();
    void promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error instanceof Error ? error : readAloudError(message))),
    );
  });
}

function normalizeVoices(value: unknown): RealtimeVoicesList {
  const candidate = value && typeof value === 'object' && 'voices' in value
    ? (value as { voices?: unknown }).voices
    : value;
  if (!candidate || typeof candidate !== 'object') {
    throw readAloudError('Codex returned an invalid realtime voice list.');
  }
  const raw = candidate as Partial<RealtimeVoicesList>;
  if (!Array.isArray(raw.v1) || !Array.isArray(raw.v2)
    || typeof raw.defaultV1 !== 'string' || typeof raw.defaultV2 !== 'string') {
    throw readAloudError('Codex returned an incomplete realtime voice list.');
  }
  return {
    v1: raw.v1.filter((voice): voice is RealtimeVoice => typeof voice === 'string'),
    v2: raw.v2.filter((voice): voice is RealtimeVoice => typeof voice === 'string'),
    defaultV1: raw.defaultV1,
    defaultV2: raw.defaultV2,
  };
}

export function isValidReadAloudSdp(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('v=') && value.length <= MAX_SDP_CHARS;
}

class CodexReadAloudSession {
  private client: AppServerClient | null = null;
  private lease: SessionTurnLease | null = null;
  private workingDirectory: string | null = null;
  private realtimeThreadId = '';
  private answerSdp: string | null = null;
  private answerResolve: ((sdp: string) => void) | null = null;
  private answerReject: ((error: Error) => void) | null = null;
  private readonly answerPromise: Promise<string>;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(readonly handle: string, private readonly diagnosticRecord: FeatureRecord) {
    this.answerPromise = new Promise((resolve, reject) => {
      this.answerResolve = resolve;
      this.answerReject = reject;
    });
    this.answerPromise.catch(() => {});
  }

  async start(offerSdp: string): Promise<CodexReadAloudStartResult> {
    featureStage(this.diagnosticRecord, 'sdp_offer', { transport: 'webrtc' });
    await withDeadline(this.startInternal(offerSdp), SESSION_START_TIMEOUT_MS, 'Codex Read Aloud startup timed out.');
    const answerSdp = this.answerSdp || await withDeadline(
      this.answerPromise,
      SESSION_START_TIMEOUT_MS,
      'Codex Read Aloud returned no SDP answer.',
    );
    this.touch();
    return { handle: this.handle, answerSdp, incident: this.incident };
  }

  get incident(): FeatureIncident {
    return { version: 2, incidentId: this.diagnosticRecord.incidentId,
      target: this.diagnosticRecord.target, capturedAt: this.diagnosticRecord.capturedAt };
  }

  async speak(text: string): Promise<void> {
    if (this.closed || !this.client?.isAlive() || !this.realtimeThreadId) {
      throw readAloudError('Codex Read Aloud session was not found.', 404);
    }
    const clean = text.trim();
    if (!clean || clean.length > MAX_SPEECH_CHARS) {
      throw readAloudError(`Read Aloud text must contain 1-${MAX_SPEECH_CHARS} characters.`, 400);
    }
    const activeSpeechTimeout = Math.max(
      SESSION_IDLE_TIMEOUT_MS,
      Math.min(5 * 60_000, clean.length * 90 + 15_000),
    );
    featureStage(this.diagnosticRecord, 'speech_requested', { accepted: false, transport: 'webrtc' });
    this.touch(activeSpeechTimeout);
    try {
      await withDeadline(
        this.client.request('thread/realtime/appendSpeech', {
          threadId: this.realtimeThreadId,
          text: clean,
        }),
        APPEND_TIMEOUT_MS,
        'Codex did not accept the Read Aloud text.',
      );
    } catch (error) {
      this.fail('speech_failed', error);
      throw error;
    }
    featureStage(this.diagnosticRecord, 'speech_accepted', { accepted: true, transport: 'webrtc' });
    this.touch(activeSpeechTimeout);
  }

  async dispose(outcome: 'complete' | 'cancelled' = 'cancelled'): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    RUNTIME.sessions.delete(this.handle);
    this.answerReject?.(readAloudError('Codex Read Aloud stopped before connecting.', 499));
    this.answerResolve = null;
    this.answerReject = null;
    const client = this.client;
    this.client = null;
    if (client?.isAlive() && this.realtimeThreadId) {
      await withDeadline(
        client.request('thread/realtime/stop', { threadId: this.realtimeThreadId }),
        STOP_TIMEOUT_MS,
        'Codex Read Aloud stop timed out.',
      ).catch(() => undefined);
    }
    try { client?.close(); } catch { /* process already exited */ }
    if (client) {
      await withDeadline(client.whenTerminated(), 3_000, 'Codex Read Aloud teardown timed out.')
        .catch(() => undefined);
    }
    this.lease?.release();
    this.lease = null;
    if (this.workingDirectory) {
      try { fs.rmSync(this.workingDirectory, { recursive: true, force: true }); } catch { /* best-effort temp cleanup */ }
      this.workingDirectory = null;
    }
    const accepted = this.diagnosticRecord.timeline.some((item) => item.stage === 'speech_accepted');
    finishFeatureRecord(this.diagnosticRecord, outcome === 'complete' && accepted ? 'succeeded' : 'cancelled', { accepted });
  }

  emergencyDispose(): void {
    this.closed = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    RUNTIME.sessions.delete(this.handle);
    try { this.client?.emergencyKillProcessTreeSync(); } catch { /* last-chance cleanup */ }
    this.client = null;
    this.lease?.release();
    this.lease = null;
    if (this.workingDirectory) {
      try { fs.rmSync(this.workingDirectory, { recursive: true, force: true }); } catch { /* best-effort temp cleanup */ }
      this.workingDirectory = null;
    }
  }

  private async startInternal(offerSdp: string): Promise<void> {
    if (isCliUpdateRunningForEngine('codex')) {
      throw readAloudError('The Codex CLI is being updated. Wait before using Read Aloud.', 409);
    }
    const ownerId = `read-aloud:${this.handle}`;
    this.lease = tryAcquireSessionTurn('codex', ownerId, ownerId);
    if (!this.lease) throw readAloudError('Codex Read Aloud is already starting.', 409);
    this.workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-read-aloud-'));
    const client = new AppServerClient(findCodexBin(), this.workingDirectory, undefined, {
      extraConfig: realtimeSpeechExtraConfig(false),
      inheritEnv: false,
      env: realtimeRelayProcessEnv(),
      computerControl: null,
      obsidian: null,
      cortexBuilder: null,
      cortexContext: null,
      cortex: null,
    });
    this.client = client;
    client.setTurnHandlers({ onNotification: (method, params) => this.onNotification(method, params) });
    void client.whenClosed().catch((error) => {
      if (this.closed) return;
      this.answerReject?.(error instanceof Error ? error : readAloudError('Codex Read Aloud closed unexpectedly.'));
      this.fail('app_server_closed', error);
      void this.dispose();
    });
    await initializeClient(client);
    featureStage(this.diagnosticRecord, 'app_server_ready', { provider: 'codex' });
    const voices = normalizeVoices(await client.request('thread/realtime/listVoices', {}));
    const voice = voices.defaultV1 || voices.v1[0];
    if (!voice) throw readAloudError('Codex returned no compatible Read Aloud voice.', 503);
    const started = await client.request('thread/start', {
      cwd: this.workingDirectory,
      ephemeral: true,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      developerInstructions: READ_ALOUD_PROMPT,
    });
    this.realtimeThreadId = typeof started?.thread?.id === 'string'
      ? started.thread.id
      : typeof started?.threadId === 'string'
        ? started.threadId
        : '';
    if (!this.realtimeThreadId) throw readAloudError('Codex did not create a Read Aloud thread.');
    featureStage(this.diagnosticRecord, 'thread_ready', { provider: 'codex' });
    await client.request('thread/realtime/start', realtimeStartParams({
      threadId: this.realtimeThreadId,
      offerSdp,
      voice,
      prompt: READ_ALOUD_PROMPT,
    }));
    featureStage(this.diagnosticRecord, 'realtime_started', { transport: 'webrtc', provider: 'codex' });
  }

  private onNotification(method: string, params: any): void {
    if (method === 'thread/realtime/sdp' && isValidReadAloudSdp(params?.sdp)) {
      this.answerSdp = params.sdp;
      this.answerResolve?.(params.sdp);
      this.answerResolve = null;
      this.answerReject = null;
      featureStage(this.diagnosticRecord, 'sdp_answer', { transport: 'webrtc' });
      return;
    }
    if (method === 'thread/realtime/error') {
      const message = typeof params?.message === 'string' ? params.message : 'Codex Read Aloud reported an error.';
      this.answerReject?.(readAloudError(message));
      this.fail('realtime_error', readAloudError(message));
      return;
    }
    if (method === 'thread/realtime/closed' && !this.closed) {
      this.answerReject?.(readAloudError('Codex Read Aloud closed unexpectedly.'));
      this.fail('realtime_closed', readAloudError('Codex Read Aloud closed unexpectedly.'));
      void this.dispose();
    }
  }

  private touch(timeoutMs = SESSION_IDLE_TIMEOUT_MS): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.dispose(), timeoutMs);
    this.idleTimer.unref?.();
  }

  fail(stage: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const code = RENDERER_FAILURE_CODES.has(message) ? message
      : /login|auth/i.test(message) ? 'auth_required'
      : /access denied|forbidden|403/i.test(message) ? 'access_denied'
        : /timed? out|timeout/i.test(message) ? 'timeout'
          : /audio/i.test(message) ? 'audio_unavailable'
            : 'operation_failed';
    featureStage(this.diagnosticRecord, stage, { code, provider: 'codex', transport: 'webrtc' });
    finishFeatureRecord(this.diagnosticRecord, 'failed', { code });
  }
}

export async function startCodexReadAloud(offerSdp: string, operationId: string): Promise<CodexReadAloudStartResult> {
  if (!isValidReadAloudSdp(offerSdp)) throw readAloudError('Invalid Read Aloud SDP offer.', 400);
  if (RUNTIME.sessions.size >= MAX_CONCURRENT_SESSIONS) {
    throw readAloudError('Too many Read Aloud sessions are active.', 429);
  }
  const handle = randomUUID();
  const record = beginFeatureRecord({ feature: 'read-aloud', operationId }, 'speak');
  const session = new CodexReadAloudSession(handle, record);
  RUNTIME.sessions.set(handle, session);
  try {
    return await session.start(offerSdp);
  } catch (error) {
    session.fail('start_failed', error);
    await session.dispose();
    if (error && typeof error === 'object') {
      Object.assign(error, { diagnosticIncident: session.incident });
    }
    throw error;
  }
}

export async function speakCodexReadAloud(handle: string, text: string): Promise<FeatureIncident> {
  const session = RUNTIME.sessions.get(handle);
  if (!session) throw readAloudError('Codex Read Aloud session was not found.', 404);
  try {
    await session.speak(text);
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { diagnosticIncident: session.incident });
    throw error;
  }
  return session.incident;
}

export async function stopCodexReadAloud(handle: string, outcome: 'complete' | 'cancelled'): Promise<FeatureIncident | null> {
  const session = RUNTIME.sessions.get(handle);
  if (!session) return null;
  const incident = session.incident;
  await session.dispose(outcome);
  return incident;
}

export function failCodexReadAloud(handle: string, code: string): FeatureIncident | null {
  const session = RUNTIME.sessions.get(handle);
  if (!session || !RENDERER_FAILURE_CODES.has(code)) return null;
  session.fail('renderer_failure', new Error(code));
  return session.incident;
}

if (!RUNTIME.exitHookInstalled) {
  RUNTIME.exitHookInstalled = true;
  process.once('exit', () => {
    for (const session of RUNTIME.sessions.values()) session.emergencyDispose();
    RUNTIME.sessions.clear();
  });
}
