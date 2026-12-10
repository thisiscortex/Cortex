'use client';

import type { MicVAD } from '@ricky0123/vad-web';
import { endpointExtraDelay } from './endpointing';
import { mark } from './metrics';
import type { VoiceBridgeStatus } from './types';

export interface VoiceBridgeConnection {
  url: string;
  token: string;
  status?: VoiceBridgeStatus;
}

export type VoiceBridgeMessage =
  | { t: 'warming' }
  | { t: 'ready'; engine: 'mlx' | 'whisper' | null; model: string | null; warm: boolean }
  | { t: 'partial'; text: string }
  | { t: 'final'; text: string; language?: string; languageConfidence?: number; confidence?: number }
  | { t: 'cancelled' | 'bargein_ack' }
  | { t: 'error'; message: string; recoverable: boolean };

export interface VoiceCaptureHandlers {
  onMessage: (message: VoiceBridgeMessage) => void;
  onSpeechStart: (continuing: boolean) => void;
  onSpeechEnd: () => void;
  onMisfire: () => void;
  // Live partials affect endpoint timing without letting untrusted transcript
  // text alter any server-side behavior.
  getEndpointExtraDelay?: () => number;
}

const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 512;
const PRE_ROLL_FRAMES = Math.ceil(300 / ((FRAME_SAMPLES / SAMPLE_RATE) * 1000));
// Keyboard clicks and desk taps can resemble a very short voiced consonant to
// Silero VAD. Keep the fast endpoint, but require a more confident and longer
// speech start before any PCM reaches the recognizer.
const POSITIVE_SPEECH_THRESHOLD = 0.65;
const NEGATIVE_SPEECH_THRESHOLD = 0.4;
const MIN_SPEECH_MS = 240;
// MicVAD reports a speech end after its 250 ms redemption window. Leave this
// short extra window open so a natural thinking pause can join the preceding
// phrase instead of racing an in-flight final transcription.
export const VOICE_CONTINUATION_GRACE_MS = 500;
// Keep each browser WebSocket payload below Electron's strict 64 KiB bridge
// limit, including any framing overhead.
const MAX_PCM_FRAME_BYTES = 60 * 1024;

export function float32ToPcm16(frame: Float32Array): ArrayBuffer {
  const pcm = new Int16Array(frame.length);
  for (let index = 0; index < frame.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, frame[index] || 0));
    pcm[index] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return pcm.buffer;
}

function decodeBridgeMessage(raw: unknown): VoiceBridgeMessage | null {
  if (typeof raw !== 'string') return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value
      && typeof value === 'object'
      && 't' in value
      && typeof (value as { t?: unknown }).t === 'string'
      ? value as VoiceBridgeMessage
      : null;
  } catch {
    return null;
  }
}

function openBridge(connection: VoiceBridgeConnection): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const endpoint = new URL(connection.url);
    endpoint.searchParams.set('token', connection.token);
    const socket = new WebSocket(endpoint);
    socket.binaryType = 'arraybuffer';
    const timeout = window.setTimeout(() => {
      socket.close();
      reject(new Error('Voice bridge connection timed out'));
    }, 10_000);
    socket.addEventListener('open', () => {
      window.clearTimeout(timeout);
      resolve(socket);
    }, { once: true });
    socket.addEventListener('error', () => {
      window.clearTimeout(timeout);
      reject(new Error('Could not connect to the local voice bridge'));
    }, { once: true });
  });
}

/**
 * A browser-only microphone capture controller. It deliberately has no notion
 * of an agent or transcript: `ChatInput` owns those concerns, while this class
 * owns capture/VAD and the raw-audio boundary.
 */
export class RealtimeVoiceCapture {
  private vad: MicVAD | null = null;
  private capturing = false;
  private destroyed = false;
  private preRoll: ArrayBuffer[] = [];
  private completedAudio: ArrayBuffer[] = [];
  private endpointTimer: number | null = null;
  private utteranceOpen = false;
  private ownedInputStream: MediaStream | null = null;

  private constructor(
    private readonly socket: WebSocket,
    private readonly handlers: VoiceCaptureHandlers,
  ) {
    socket.addEventListener('message', (event) => {
      const message = decodeBridgeMessage(event.data);
      if (message) this.handlers.onMessage(message);
    });
    socket.addEventListener('close', () => {
      if (!this.destroyed) {
        this.handlers.onMessage({
          t: 'error',
          message: 'The local voice connection closed. Reopen voice mode to reconnect.',
          recoverable: true,
        });
      }
    });
  }

  static async create(
    connection: VoiceBridgeConnection,
    handlers: VoiceCaptureHandlers,
    audioContext?: AudioContext,
    inputStream?: MediaStream,
  ): Promise<RealtimeVoiceCapture> {
    const socket = await openBridge(connection);
    const capture = new RealtimeVoiceCapture(socket, handlers);
    capture.ownedInputStream = inputStream || null;
    socket.send(JSON.stringify({ t: 'start', mode: 'continuous' }));

    // Import only when voice mode is opened. It keeps ONNX Runtime out of normal
    // chat startup and avoids server-side execution of browser audio code.
    const { MicVAD } = await import('@ricky0123/vad-web');
    capture.vad = await MicVAD.new({
      model: 'v5',
      // Electron can advertise AudioWorklet while its renderer document has no
      // execution context for creating a node. MicVAD's ScriptProcessor path
      // keeps the same 16 kHz frames/VAD policy without relying on that API.
      processorType: 'ScriptProcessor',
      startOnLoad: false,
      ...(audioContext ? { audioContext } : {}),
      baseAssetPath: '/api/voice/assets/',
      onnxWASMBasePath: '/api/voice/assets/',
      positiveSpeechThreshold: POSITIVE_SPEECH_THRESHOLD,
      negativeSpeechThreshold: NEGATIVE_SPEECH_THRESHOLD,
      // Reject isolated keyboard taps without making normal short spoken
      // confirmations feel sluggish. The fast 250 ms endpoint starts only
      // after this speech gate has accepted a real utterance.
      minSpeechMs: MIN_SPEECH_MS,
      preSpeechPadMs: 300,
      // MicVAD ends after 250 ms of silence. Callers may retain the complete
      // audio buffer for a short continuation grace before they finalize it.
      redemptionMs: 250,
      getStream: () => inputStream ? Promise.resolve(inputStream) : navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: SAMPLE_RATE,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }),
      onFrameProcessed: (_probabilities, frame) => capture.pushFrame(frame),
      onSpeechStart: () => capture.beginSpeech(),
      onSpeechEnd: (audio) => capture.finishSpeech(audio),
      onVADMisfire: () => capture.discardMisfire(),
    });
    await capture.vad.start();
    return capture;
  }

  async pause(): Promise<void> {
    this.capturing = false;
    this.utteranceOpen = false;
    this.clearEndpointTimer();
    this.preRoll = [];
    this.completedAudio = [];
    await this.vad?.pause();
  }

  async resume(): Promise<void> {
    if (this.destroyed) throw new Error('Voice capture was closed');
    await this.vad?.start();
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.capturing = false;
    this.utteranceOpen = false;
    this.clearEndpointTimer();
    this.preRoll = [];
    this.completedAudio = [];
    try {
      if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ t: 'stop' }));
    } catch {
      // A bridge that already closed needs no extra shutdown work.
    }
    this.socket.close();
    await this.vad?.destroy();
    this.vad = null;
    for (const track of this.ownedInputStream?.getTracks() || []) track.stop();
    this.ownedInputStream = null;
  }

  bargeIn(): void {
    if (this.destroyed || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify({ t: 'bargein' }));
    } catch {
      // Barge-in is best-effort; the renderer owns the actual stop path.
    }
  }

  private pushFrame(frame: Float32Array): void {
    if (this.destroyed || this.socket.readyState !== WebSocket.OPEN) return;
    const pcm = float32ToPcm16(frame);
    this.preRoll.push(pcm);
    if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift();
    if (this.capturing) this.socket.send(pcm);
  }

  private beginSpeech(): void {
    if (this.destroyed || this.socket.readyState !== WebSocket.OPEN) return;
    const continuing = this.endpointTimer !== null && this.utteranceOpen;
    this.clearEndpointTimer();
    this.capturing = true;
    if (!continuing) {
      this.utteranceOpen = true;
      this.completedAudio = [];
      this.socket.send(JSON.stringify({ t: 'speech_start' }));
    }
    this.handlers.onSpeechStart(continuing);
    if (!continuing) mark('t0');
    for (const frame of this.preRoll) this.socket.send(frame);
    this.preRoll = [];
  }

  private finishSpeech(audio?: Float32Array): void {
    if (this.destroyed || this.socket.readyState !== WebSocket.OPEN) return;
    this.capturing = false;
    this.clearEndpointTimer();
    // The VAD owns an exact complete utterance buffer. Frame-by-frame uploads
    // are useful for live partials, but a restarted Chromium audio graph can
    // still yield an empty final snapshot even after it reports speech end.
    // Reset the bridge's working utterance and make the final transcription
    // authoritative from this complete VAD buffer.
    if (audio?.length) {
      this.completedAudio.push(float32ToPcm16(audio));
      this.socket.send(JSON.stringify({ t: 'speech_start' }));
      // Adaptive endpointing can join multiple VAD segments into one utterance.
      // Re-send every completed segment so a resumed clause does not replace the
      // speech captured before the pause.
      for (const segment of this.completedAudio) this.sendPcm(segment);
    }
    const delay = Math.max(0, this.handlers.getEndpointExtraDelay?.() ?? 0);
    this.endpointTimer = window.setTimeout(() => {
      this.endpointTimer = null;
      if (this.destroyed || this.socket.readyState !== WebSocket.OPEN || !this.utteranceOpen) return;
      this.utteranceOpen = false;
      this.preRoll = [];
      this.completedAudio = [];
      mark('t1');
      this.socket.send(JSON.stringify({ t: 'endpoint' }));
      this.handlers.onSpeechEnd();
    }, delay);
  }

  private discardMisfire(): void {
    if (this.destroyed || this.socket.readyState !== WebSocket.OPEN) return;
    const hadOpenUtterance = this.utteranceOpen;
    this.capturing = false;
    this.utteranceOpen = false;
    this.clearEndpointTimer();
    this.preRoll = [];
    this.completedAudio = [];
    // Frame uploads start as soon as VAD opens, so explicitly clear Electron's
    // buffer as well. Otherwise a rejected key click could be prepended to the
    // next genuine sentence.
    if (hadOpenUtterance) this.socket.send(JSON.stringify({ t: 'cancel' }));
    this.handlers.onMisfire();
  }

  private sendPcm(pcm: ArrayBuffer): void {
    const bytes = new Uint8Array(pcm);
    for (let offset = 0; offset < bytes.length; offset += MAX_PCM_FRAME_BYTES) {
      this.socket.send(bytes.slice(offset, offset + MAX_PCM_FRAME_BYTES));
    }
  }

  private clearEndpointTimer(): void {
    if (this.endpointTimer === null) return;
    window.clearTimeout(this.endpointTimer);
    this.endpointTimer = null;
  }

}

export { endpointExtraDelay };
