'use client';

import type { ClaudeTaskOutcome, ClaudeVoiceEvent } from './protocol';

export interface ClaudeVoiceClientHandlers {
  onEvent: (event: ClaudeVoiceEvent) => void;
  onLost: (reason: string) => void;
}

export interface ClaudeVoiceClientOptions {
  provider: string;
  cwd: string;
  deviceId?: string;
  inputMuted: boolean;
  outputMuted: boolean;
  signal?: AbortSignal;
}

const ICE_GATHER_MS = 1_500;
const CONNECT_TIMEOUT_MS = 10_000;

/** A call that never gets audio must fail here, so the caller can fall back. */
function connected(peer: RTCPeerConnection, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      peer.removeEventListener('connectionstatechange', check);
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (peer.connectionState === 'connected') finish();
      else if (peer.connectionState === 'failed') finish(new Error('Claude voice audio connection failed.'));
    };
    const cancel = () => finish(new Error('Claude voice start was cancelled.'));
    const timer = window.setTimeout(() => finish(new Error('Claude voice audio did not connect in time.')), CONNECT_TIMEOUT_MS);
    peer.addEventListener('connectionstatechange', check);
    signal?.addEventListener('abort', cancel, { once: true });
    check();
  });
}

function post(path: string, body: unknown, init?: RequestInit): Promise<Response> {
  return fetch(`/api/voice/claude/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...init,
  });
}

/** Renderer half of a Claude native voice call: microphone, speaker, events. */
export class ClaudeVoiceClient {
  private destroyed = false;
  private readonly eventsAbort = new AbortController();

  private constructor(
    private readonly handle: string,
    private readonly peer: RTCPeerConnection,
    private readonly input: MediaStream,
    private readonly audio: HTMLAudioElement,
    private readonly handlers: ClaudeVoiceClientHandlers,
  ) {}

  static async create(
    options: ClaudeVoiceClientOptions,
    handlers: ClaudeVoiceClientHandlers,
  ): Promise<ClaudeVoiceClient> {
    let input: MediaStream | null = null;
    let peer: RTCPeerConnection | null = null;
    let handle = '';
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.hidden = true;
    audio.muted = options.outputMuted;
    try {
      input = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
        },
      }).catch((error) => {
        throw Object.assign(new Error('The microphone could not be opened.'), {
          code: 'microphone_unavailable', cause: error,
        });
      });
      options.signal?.throwIfAborted();
      const track = input.getAudioTracks()[0];
      track.enabled = !options.inputMuted;
      peer = new RTCPeerConnection({ iceServers: [] });
      document.body.append(audio);
      peer.ontrack = ({ track: remote }) => {
        audio.srcObject = new MediaStream([remote]);
        void audio.play().catch(() => {});
      };
      peer.addTransceiver(track, { direction: 'sendrecv' });
      await peer.setLocalDescription(await peer.createOffer());
      if (peer.iceGatheringState !== 'complete') {
        const gathering = peer;
        await new Promise<void>((resolve) => {
          const done = () => { if (gathering.iceGatheringState === 'complete') resolve(); };
          gathering.addEventListener('icegatheringstatechange', done);
          window.setTimeout(resolve, ICE_GATHER_MS);
        });
      }
      const response = await post('start', {
        sdp: peer.localDescription?.sdp,
        provider: options.provider,
        cwd: options.cwd,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }, { signal: options.signal });
      const data = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok || typeof data.handle !== 'string' || typeof data.answerSdp !== 'string') {
        throw Object.assign(new Error(typeof data.error === 'string' ? data.error : 'Claude voice could not start.'), {
          code: typeof data.code === 'string' ? data.code : '',
        });
      }
      handle = data.handle;
      options.signal?.throwIfAborted();
      await peer.setRemoteDescription({ type: 'answer', sdp: data.answerSdp });
      await connected(peer, options.signal);
      const client = new ClaudeVoiceClient(handle, peer, input, audio, handlers);
      const connection = peer;
      connection.addEventListener('connectionstatechange', () => {
        if (!client.destroyed && connection.connectionState === 'failed') {
          handlers.onLost('Claude voice audio connection failed.');
        }
      });
      void client.readEvents();
      return client;
    } catch (error) {
      if (handle) void post('stop', { handle }).catch(() => {});
      for (const track of input?.getTracks() ?? []) track.stop();
      peer?.close();
      audio.remove();
      throw error;
    }
  }

  setInputMuted(muted: boolean): void {
    for (const track of this.input.getAudioTracks()) track.enabled = !muted;
  }

  setOutputMuted(muted: boolean): void {
    this.audio.muted = muted;
  }

  result(taskId: string, outcome: ClaudeTaskOutcome, text: string): void {
    void post('task', { handle: this.handle, taskId, outcome, text }).catch(() => {});
  }

  status(taskId: string, text: string): void {
    void post('task', { handle: this.handle, taskId, text }).catch(() => {});
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.eventsAbort.abort();
    for (const track of this.input.getTracks()) track.stop();
    this.peer.close();
    this.audio.pause();
    this.audio.srcObject = null;
    this.audio.remove();
    void post('stop', { handle: this.handle }, { keepalive: true }).catch(() => {});
  }

  private async readEvents(): Promise<void> {
    try {
      const response = await fetch(`/api/voice/claude/events?handle=${encodeURIComponent(this.handle)}`, {
        cache: 'no-store', signal: this.eventsAbort.signal,
      });
      const reader = response.ok ? response.body?.getReader() : undefined;
      const decoder = new TextDecoder();
      let buffer = '';
      while (reader && !this.destroyed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line && !this.destroyed) this.handlers.onEvent(JSON.parse(line) as ClaudeVoiceEvent);
        }
      }
    } catch {
      // Fall through: a stream that ends without a `closed` event is a lost call.
    }
    if (!this.destroyed) this.handlers.onLost('Claude voice connection was lost.');
  }
}
