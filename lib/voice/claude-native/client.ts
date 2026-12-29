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
// The setup turn takes about a second; a call must not stay silent over it.
const SETUP_TIMEOUT_MS = 8_000;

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
  // Until the hidden setup turn is over, nothing is heard in either direction.
  private ready = false;
  private settle: (failure?: string) => void = () => {};
  private inputMuted = true;
  private outputMuted = true;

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
    audio.muted = true;
    let client: ClaudeVoiceClient | null = null;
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
      track.enabled = false;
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
      client = new ClaudeVoiceClient(handle, peer, input, audio, handlers);
      client.inputMuted = options.inputMuted;
      client.outputMuted = options.outputMuted;
      const created = client;
      const connection = peer;
      connection.addEventListener('connectionstatechange', () => {
        if (!created.destroyed && connection.connectionState === 'failed') {
          handlers.onLost('Claude voice audio connection failed.');
        }
      });
      await created.setUp(options.signal);
      return created;
    } catch (error) {
      client?.destroy();
      if (handle && !client) void post('stop', { handle }).catch(() => {});
      for (const track of input?.getTracks() ?? []) track.stop();
      peer?.close();
      audio.remove();
      throw error;
    }
  }

  setInputMuted(muted: boolean): void {
    this.inputMuted = muted;
    this.applyMutes();
  }

  setOutputMuted(muted: boolean): void {
    this.outputMuted = muted;
    this.applyMutes();
  }

  private applyMutes(): void {
    for (const track of this.input.getAudioTracks()) track.enabled = this.ready && !this.inputMuted;
    this.audio.muted = !this.ready || this.outputMuted;
  }

  /** Starts listening to the server and resolves once the setup turn is over. */
  private setUp(signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const cancel = () => this.settle('Claude voice start was cancelled.');
      const timer = window.setTimeout(() => this.settle(), SETUP_TIMEOUT_MS);
      this.settle = (failure) => {
        this.settle = () => {};
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        if (failure) {
          reject(new Error(failure));
          return;
        }
        this.ready = true;
        this.applyMutes();
        resolve();
      };
      signal?.addEventListener('abort', cancel, { once: true });
      void this.readEvents();
    });
  }

  private receive(event: ClaudeVoiceEvent): void {
    if (event.type === 'ready') this.settle();
    else if (this.ready) this.handlers.onEvent(event);
    else if (event.type === 'error') this.settle(event.error);
    else if (event.type === 'closed') this.settle('Claude voice connection was lost.');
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
          if (line && !this.destroyed) this.receive(JSON.parse(line) as ClaudeVoiceEvent);
        }
      }
    } catch {
      // Fall through: a stream that ends without a `closed` event is a lost call.
    }
    if (this.destroyed) return;
    if (this.ready) this.handlers.onLost('Claude voice connection was lost.');
    else this.settle('Claude voice connection was lost.');
  }
}
