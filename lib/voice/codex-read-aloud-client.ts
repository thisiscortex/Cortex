'use client';

import { SentenceChunker } from '@/lib/voice/tts/chunker';
import { featureFetch, featureReference, type FeatureReference } from '@/lib/self-debug/feature-client';
import type { FeatureTarget } from '@/lib/self-debug/features';

const CONNECT_TIMEOUT_MS = 12_000;
const FIRST_AUDIO_TIMEOUT_MS = 8_000;
const FIRST_AUDIO_MIN_BYTES = 256;
const RESPONSE_DONE_GRACE_MS = 300;
const MAX_SPEECH_CHUNK_CHARS = 1_200;
const READ_ALOUD_EVENT_CHANNEL = 'oai-events';

interface StartResponse {
  handle?: unknown;
  answerSdp?: unknown;
  error?: unknown;
}

export type ReadAloudClientError = Error & {
  operationId: string;
  target: Extract<FeatureTarget, { feature: 'read-aloud' }>;
  reference: FeatureReference | null;
  status?: number;
};

function responseError(payload: unknown, fallback: string, status?: number): Error & { status?: number } {
  const message = payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
    ? (payload as { error: string }).error
    : fallback;
  return Object.assign(new Error(message), { ...(status ? { status } : {}) });
}

async function postReadAloud(operationId: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<any> {
  const response = await featureFetch('read-aloud', operationId, '/api/voice/read-aloud', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw responseError(payload, 'Codex Read Aloud failed', response.status);
  return payload;
}

function fixedChunks(value: string): string[] {
  const chunks: string[] = [];
  for (let offset = 0; offset < value.length; offset += MAX_SPEECH_CHUNK_CHARS) {
    const chunk = value.slice(offset, offset + MAX_SPEECH_CHUNK_CHARS).trim();
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

export function speechChunksForReadAloud(text: string): string[] {
  const chunker = new SentenceChunker({
    firstMinimumChars: 4,
    preferredChunkChars: 800,
    completeSentenceSlackChars: 200,
    clauseMinimumChars: 600,
  });
  return [...chunker.push(text), ...chunker.flush()]
    .flatMap((chunk) => chunk.length > MAX_SPEECH_CHUNK_CHARS ? fixedChunks(chunk) : [chunk])
    .filter(Boolean);
}

export class CodexReadAloudClient {
  private handle = '';
  private destroyed = false;
  private responseResolve: (() => void) | null = null;
  private responseReject: ((error: Error) => void) | null = null;
  private responseTimer: number | null = null;
  private playbackError: Error | null = null;

  private constructor(
    private readonly peer: RTCPeerConnection,
    private readonly channel: RTCDataChannel,
    private readonly audio: HTMLAudioElement,
    private readonly silentInputContext: AudioContext,
    private readonly silentInputOscillator: OscillatorNode,
    private readonly silentInputStream: MediaStream,
    private readonly abortController: AbortController,
    private readonly onSpeaking: () => void,
    readonly operationId: string,
  ) {
    this.installHandlers();
  }

  static async create(onSpeaking: () => void, signal?: AbortSignal): Promise<CodexReadAloudClient> {
    const abortController = new AbortController();
    const operationId = crypto.randomUUID();
    if (signal?.aborted) abortController.abort(signal.reason);
    else signal?.addEventListener('abort', () => abortController.abort(signal.reason), { once: true });
    const peer = new RTCPeerConnection();
    // Codex Realtime expects a bidirectional audio m-line before it will emit
    // appendSpeech output. Supply a generated zero-gain track: this negotiates
    // the normal transport without requesting or touching the microphone.
    const silentInputContext = new AudioContext({ sampleRate: 48_000 });
    const silentInputOscillator = silentInputContext.createOscillator();
    const silentInputGain = silentInputContext.createGain();
    const silentInputDestination = silentInputContext.createMediaStreamDestination();
    silentInputGain.gain.value = 0;
    silentInputOscillator.connect(silentInputGain);
    silentInputGain.connect(silentInputDestination);
    silentInputOscillator.start();
    void silentInputContext.resume();
    const silentInputStream = silentInputDestination.stream;
    const silentInputTrack = silentInputStream.getAudioTracks()[0];
    if (!silentInputTrack) throw new Error('Read Aloud could not create its silent transport track');
    peer.addTrack(silentInputTrack, silentInputStream);
    const channel = peer.createDataChannel(READ_ALOUD_EVENT_CHANNEL);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.hidden = true;
    document.body.append(audio);
    const client = new CodexReadAloudClient(
      peer,
      channel,
      audio,
      silentInputContext,
      silentInputOscillator,
      silentInputStream,
      abortController,
      onSpeaking,
      operationId,
    );
    try {
      const offer = await peer.createOffer();
      if (!offer.sdp) throw new Error('Read Aloud offer did not include SDP');
      await peer.setLocalDescription(offer);
      const payload = await postReadAloud(operationId, { action: 'start', operationId, sdp: offer.sdp }, abortController.signal) as StartResponse;
      if (typeof payload.handle !== 'string' || !payload.handle
        || typeof payload.answerSdp !== 'string' || !payload.answerSdp) {
        throw responseError(payload, 'Codex Read Aloud returned an invalid start response');
      }
      client.handle = payload.handle;
      await peer.setRemoteDescription({ type: 'answer', sdp: payload.answerSdp });
      await client.waitUntilConnected();
      return client;
    } catch (error) {
      if (!abortController.signal.aborted) await client.reportFailure(error);
      await client.destroy();
      throw client.decorateError(error);
    }
  }

  async speak(text: string): Promise<void> {
    if (this.destroyed || !this.handle) throw new Error('Codex Read Aloud is closed');
    if (this.responseResolve) throw new Error('Codex Read Aloud is already speaking');
    const done = new Promise<void>((resolve, reject) => {
      this.responseResolve = resolve;
      this.responseReject = reject;
    });
    done.catch(() => {});
    try {
      const audioBaseline = await this.inboundAudioBytes();
      await postReadAloud(this.operationId, { action: 'speak', handle: this.handle, text }, this.abortController.signal);
      if (this.destroyed) throw new Error('Codex Read Aloud was stopped');
      // Some protocol variants expose response.done on the data channel while
      // current v3 appendSpeech does not. Retain a bounded duration fallback.
      this.responseTimer = window.setTimeout(
        () => this.finishResponse(),
        Math.min(120_000, Math.max(4_000, text.length * 85)),
      );
      await this.waitForInboundAudio(audioBaseline);
      this.onSpeaking();
      await done;
    } catch (error) {
      this.failResponse(error instanceof Error ? error : new Error('Codex Read Aloud failed'));
      if (!this.abortController.signal.aborted) await this.reportFailure(error);
      throw this.decorateError(error);
    }
  }

  async destroy(outcome: 'complete' | 'cancelled' = 'cancelled'): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.abortController.abort();
    this.failResponse(new Error('Codex Read Aloud was stopped'));
    const handle = this.handle;
    this.handle = '';
    if (handle) {
      void fetch('/api/voice/read-aloud', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', handle, outcome }),
        keepalive: true,
      }).catch(() => {});
    }
    try { this.channel.close(); } catch { /* already closed */ }
    try { this.peer.close(); } catch { /* already closed */ }
    try { this.silentInputOscillator.stop(); } catch { /* already stopped */ }
    for (const track of this.silentInputStream.getTracks()) track.stop();
    await this.silentInputContext.close().catch(() => {});
    this.audio.pause();
    this.audio.srcObject = null;
    this.audio.remove();
  }

  private installHandlers(): void {
    this.peer.ontrack = (event) => {
      if (event.track.kind !== 'audio' || this.destroyed) return;
      this.audio.srcObject = new MediaStream([event.track]);
      void this.audio.play().catch((error) => {
        this.playbackError = error instanceof Error ? error : new Error('Read Aloud playback failed');
        this.failResponse(this.playbackError);
      });
    };
    this.channel.onmessage = (event) => {
      if (typeof event.data !== 'string' || !this.responseResolve) return;
      try {
        const parsed = JSON.parse(event.data) as { type?: unknown; error?: { message?: unknown } };
        if (parsed.type === 'response.done' || parsed.type === 'response.cancelled') {
          window.setTimeout(() => this.finishResponse(), RESPONSE_DONE_GRACE_MS);
        } else if (parsed.type === 'error') {
          this.failResponse(new Error(typeof parsed.error?.message === 'string'
            ? parsed.error.message
            : 'Codex Read Aloud reported an error'));
        }
      } catch { /* Ignore unknown realtime frames. */ }
    };
    this.channel.onclose = () => this.failResponse(new Error('Codex Read Aloud data channel closed'));
    this.channel.onerror = () => this.failResponse(new Error('Codex Read Aloud data channel failed'));
    this.peer.onconnectionstatechange = () => {
      if (this.peer.connectionState === 'failed' || this.peer.connectionState === 'closed') {
        this.failResponse(new Error('Codex Read Aloud connection failed'));
      }
    };
  }

  private waitUntilConnected(): Promise<void> {
    if (this.peer.connectionState === 'connected' && this.channel.readyState === 'open') return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        if (!error && (this.peer.connectionState !== 'connected' || this.channel.readyState !== 'open')) return;
        settled = true;
        window.clearTimeout(timer);
        this.peer.removeEventListener('connectionstatechange', check);
        this.channel.removeEventListener('open', check);
        if (error) reject(error); else resolve();
      };
      const check = () => {
        if (this.peer.connectionState === 'failed' || this.peer.connectionState === 'closed') {
          finish(new Error('Codex Read Aloud connection failed'));
        } else finish();
      };
      const timer = window.setTimeout(
        () => finish(new Error('Codex Read Aloud connection timed out')),
        CONNECT_TIMEOUT_MS,
      );
      this.peer.addEventListener('connectionstatechange', check);
      this.channel.addEventListener('open', check);
      check();
    });
  }

  private async inboundAudioBytes(): Promise<number> {
    let bytes = 0;
    for (const report of (await this.peer.getStats()).values()) {
      if (report.type === 'inbound-rtp' && report.kind === 'audio') {
        bytes = Math.max(bytes, Number(report.bytesReceived || 0));
      }
    }
    return bytes;
  }

  private async waitForInboundAudio(baseline: number): Promise<void> {
    const deadline = Date.now() + FIRST_AUDIO_TIMEOUT_MS;
    while (!this.destroyed && Date.now() < deadline) {
      if (this.playbackError) throw this.playbackError;
      if ((await this.inboundAudioBytes()) - baseline >= FIRST_AUDIO_MIN_BYTES) return;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    throw new Error('Codex Read Aloud produced no audio');
  }

  private finishResponse(): void {
    if (!this.responseResolve) return;
    if (this.responseTimer !== null) window.clearTimeout(this.responseTimer);
    this.responseTimer = null;
    const resolve = this.responseResolve;
    this.responseResolve = null;
    this.responseReject = null;
    resolve();
  }

  diagnosticReference(): FeatureReference | null {
    return featureReference('read-aloud', this.operationId) ?? null;
  }

  diagnosticTarget(): Extract<FeatureTarget, { feature: 'read-aloud' }> {
    return { feature: 'read-aloud', operationId: this.operationId };
  }

  private decorateError(error: unknown): ReadAloudClientError {
    const base = error instanceof Error ? error : new Error('Codex Read Aloud failed');
    return Object.assign(base, {
      operationId: this.operationId,
      target: this.diagnosticTarget(),
      reference: this.diagnosticReference(),
    });
  }

  private async reportFailure(error: unknown): Promise<void> {
    if (!this.handle) return;
    const message = error instanceof Error ? error.message : String(error);
    const code = /no audio/i.test(message) ? 'no_audio'
      : /play/i.test(message) ? 'playback_failed'
        : /peer|connection|channel/i.test(message) ? 'peer_failed'
          : 'request_failed';
    await featureFetch('read-aloud', this.operationId, '/api/voice/read-aloud', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'failure', handle: this.handle, code }),
    }).catch(() => {});
  }

  private failResponse(error: Error): void {
    if (!this.responseReject) return;
    if (this.responseTimer !== null) window.clearTimeout(this.responseTimer);
    this.responseTimer = null;
    const reject = this.responseReject;
    this.responseResolve = null;
    this.responseReject = null;
    reject(error);
  }
}
