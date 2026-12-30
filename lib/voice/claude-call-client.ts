'use client';

/**
 * Renderer half of a Claude voice phone call. It uses the same sealed call
 * route as Codex Realtime: the host-issued capture device and AI voice sink,
 * with no microphone or speaker fallback.
 */
import { resolveBusinessCallRealtimeDeviceMediaRoute, BusinessCallRealtimeMediaRouteError } from './codex-realtime-call-media';
import { callCaptureConstraints, type CodexRealtimeHandlers } from './codex-realtime-client';
import { startCallRecorder, type CallRecorder } from './call-recorder';
import type { ClaudeCallEvent } from '@/lib/local-concierge/claude-call';

const ICE_GATHER_MS = 1_500;
const CONNECT_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 10_000;

export class ClaudeCallClient {
  private destroyed = false;
  private ready = false;
  private inputMuted = true;
  private outputMuted = true;
  private recordCall = false;
  private recorder: CallRecorder | null = null;
  private remote: MediaStream | null = null;
  private openingRequested = false;
  private handle = '';
  private campaignId = '';
  private readonly eventsAbort = new AbortController();
  private settle: (failure?: Error) => void = () => {};
  private readonly onDeviceChange = () => this.fail();

  private constructor(
    private readonly sessionId: string,
    private readonly startAttemptId: string,
    private readonly peer: RTCPeerConnection,
    private readonly input: MediaStream,
    private readonly audio: HTMLAudioElement,
    private readonly handlers: CodexRealtimeHandlers,
  ) {}

  static async createBusinessCall(
    options: { sessionId: string; provider: string; campaignId: string; signal?: AbortSignal },
    handlers: CodexRealtimeHandlers,
    opaqueBootstrap: string,
  ): Promise<ClaudeCallClient> {
    const route = await resolveBusinessCallRealtimeDeviceMediaRoute(opaqueBootstrap);
    const input = await navigator.mediaDevices.getUserMedia({ audio: callCaptureConstraints(route.callCaptureDeviceId) })
      .catch(() => { throw new BusinessCallRealtimeMediaRouteError('capture'); });
    const peer = new RTCPeerConnection({ iceServers: [] });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.hidden = true;
    audio.muted = true;
    const client = new ClaudeCallClient(options.sessionId, route.startAttemptId, peer, input, audio, handlers);
    client.campaignId = options.campaignId;
    try {
      const track = input.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') throw new BusinessCallRealtimeMediaRouteError('capture');
      track.enabled = false;
      // The exact sink first: a failure here has no default-speaker path.
      await (audio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(route.aiVoiceDeviceId)
        .catch(() => { throw new BusinessCallRealtimeMediaRouteError('output'); });
      document.body.append(audio);
      navigator.mediaDevices.addEventListener('devicechange', client.onDeviceChange);
      peer.ontrack = ({ track: remote }) => {
        client.remote = new MediaStream([remote]);
        audio.srcObject = client.remote;
        void audio.play().catch(() => {});
      };
      peer.addTransceiver(track, { direction: 'sendrecv' });
      await peer.setLocalDescription(await peer.createOffer());
      if (peer.iceGatheringState !== 'complete') {
        await new Promise<void>((resolve) => {
          peer.addEventListener('icegatheringstatechange', () => { if (peer.iceGatheringState === 'complete') resolve(); });
          window.setTimeout(resolve, ICE_GATHER_MS);
        });
      }
      const response = await fetch('/api/voice/realtime/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cortex-business-call-media-start': route.startToken },
        signal: options.signal,
        body: JSON.stringify({
          callVoice: 'claude',
          mode: 'business-call',
          businessCallRouteId: route.routeId,
          sessionId: options.sessionId,
          provider: options.provider,
          startAttemptId: route.startAttemptId,
          sdp: peer.localDescription?.sdp,
          language: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const data = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok || typeof data.handle !== 'string' || typeof data.answerSdp !== 'string') {
        throw new Error(typeof data.error === 'string' ? data.error : 'Claude voice could not start the call.');
      }
      client.handle = data.handle;
      client.recordCall = data.recordCall === true;
      options.signal?.throwIfAborted();
      await peer.setRemoteDescription({ type: 'answer', sdp: data.answerSdp });
      await client.connected();
      await client.listen();
      peer.addEventListener('connectionstatechange', () => {
        if (peer.connectionState === 'failed') client.fail();
      });
      window.setTimeout(() => { if (!client.destroyed) handlers.onConnected?.(); }, 0);
      return client;
    } catch (error) {
      await client.destroy();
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
    if (!muted && this.audio.srcObject) void this.audio.play().catch(() => {});
  }

  async requestBusinessCallOpening(): Promise<void> {
    if (this.destroyed) throw new Error('Claude voice was closed');
    if (this.openingRequested) return;
    this.openingRequested = true;
    // Recording starts with the greeting that announces it, never while ringing.
    if (this.recordCall && this.remote) this.recorder = startCallRecorder([this.input, this.remote]);
    const response = await fetch('/api/voice/realtime/business-call-opening', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.handle, startAttemptId: this.startAttemptId }),
      keepalive: true,
    });
    if (!response.ok) throw new Error('Could not start the business-call opening');
  }

  callRecording(): Promise<Blob | null> {
    return this.recorder?.audio ?? Promise.resolve(null);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.inputMuted = true;
    this.outputMuted = true;
    this.applyMutes();
    this.recorder?.stop();
    this.eventsAbort.abort();
    navigator.mediaDevices.removeEventListener('devicechange', this.onDeviceChange);
    for (const track of this.input.getTracks()) track.stop();
    this.peer.close();
    this.audio.pause();
    this.audio.srcObject = null;
    this.audio.remove();
    // Also releases the one-use device grant when no call was ever opened.
    await fetch('/api/voice/realtime/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionId, startAttemptId: this.startAttemptId }),
      keepalive: true,
    }).catch(() => {});
  }

  private applyMutes(): void {
    for (const track of this.input.getAudioTracks()) track.enabled = this.ready && !this.inputMuted;
    this.audio.muted = !this.ready || this.outputMuted;
  }

  private fail(): void {
    if (this.destroyed) return;
    void this.destroy();
    this.handlers.onConnectionFailed?.();
  }

  private connected(): Promise<void> {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (this.peer.connectionState === 'connected') resolve();
        else if (this.peer.connectionState === 'failed') reject(new Error('Claude voice audio connection failed.'));
      };
      window.setTimeout(() => reject(new Error('Claude voice audio did not connect in time.')), CONNECT_TIMEOUT_MS);
      this.peer.addEventListener('connectionstatechange', check);
      check();
    });
  }

  /** Resolves once the hidden setup turn is over; until then the line is silent. */
  private listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => this.settle(new Error('Claude voice setup did not finish in time.')), READY_TIMEOUT_MS);
      this.settle = (failure) => {
        this.settle = () => {};
        window.clearTimeout(timer);
        if (failure) return reject(failure);
        this.ready = true;
        this.applyMutes();
        resolve();
      };
      void this.readEvents();
    });
  }

  private receive(event: ClaudeCallEvent): void {
    // The Codex event shapes, so the call supervisors need no second path.
    const emit = (value: Record<string, unknown>) => this.handlers.onEvent(value as never);
    if (event.type === 'ready') this.settle();
    else if (event.type === 'transcript' && event.role === 'user') emit({ type: 'transcript_done', role: 'user' });
    else if (event.type === 'turn_done') emit({ type: 'transcript_done', role: 'assistant' });
    else if (event.type === 'speaking') {
      if (!this.outputMuted) this.handlers.onOutputAudioEnergyObserved?.();
    } else if (event.type === 'mute') {
      this.recorder?.stop();
      this.setInputMuted(true);
      this.setOutputMuted(true);
    } else if (event.type === 'completed') {
      emit({ type: 'business_call_completed', campaignId: this.campaignId });
      emit({ type: 'inbound_call_completed', campaignId: this.campaignId });
    }
  }

  private async readEvents(): Promise<void> {
    try {
      const response = await fetch(`/api/voice/claude/call-events?handle=${encodeURIComponent(this.handle)}`, {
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
          if (line && !this.destroyed) this.receive(JSON.parse(line) as ClaudeCallEvent);
        }
      }
    } catch {
      // A stream that ends early is a lost call.
    }
    if (this.destroyed) return;
    if (this.ready) this.fail();
    else this.settle(new Error('Claude voice connection was lost.'));
  }
}
