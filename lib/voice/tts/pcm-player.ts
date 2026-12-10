'use client';

const SAMPLE_RATE = 24_000;
const INITIAL_BUFFER_MS = 60;
// The selected Jarvis 3 profile has a measured calm delivery at 0.85×. A
// regular AudioBufferSource playbackRate would lower its pitch, so route the
// source through SoundTouch's render-thread processor and mirror that rate
// there for pitch compensation.
const JARVIS_CALM_TEMPO = 0.85;
const SOUND_TOUCH_TAIL_MS = 250;

const workletRegistrations = new WeakMap<BaseAudioContext, Promise<void>>();

function canUseTempoWorklet(context: AudioContext): boolean {
  // Chromium in the packaged Electron renderer advertises AudioWorklet, but
  // its document can lack the execution context needed to instantiate a node.
  // SoundTouch is only an optional playback enhancement: direct PCM playback
  // is reliable and preserves speech when local Pocket is the fallback.
  const isElectron = typeof navigator !== 'undefined'
    && /(?:^|\s)Electron\/\d+/i.test(navigator.userAgent);
  return !isElectron && Boolean(context.audioWorklet) && typeof AudioWorkletNode !== 'undefined';
}

async function registerTempoWorklet(context: AudioContext): Promise<{
  SoundTouchNode: typeof import('@soundtouchjs/audio-worklet').SoundTouchNode;
}> {
  const { SoundTouchNode } = await import('@soundtouchjs/audio-worklet');
  let registration = workletRegistrations.get(context);
  if (!registration) {
    registration = SoundTouchNode.register(
      context,
      new URL('@soundtouchjs/audio-worklet/processor', import.meta.url),
    );
    workletRegistrations.set(context, registration);
  }
  try {
    await registration;
  } catch (error) {
    // Do not retain a rejected registration: a later PcmPlayer can retry when
    // a transient static-asset load has recovered.
    workletRegistrations.delete(context);
    throw error;
  }
  return { SoundTouchNode };
}

export class PcmPlayer {
  private readonly ctx: AudioContext;
  private readonly ownsContext: boolean;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private playHead = 0;
  private started = false;
  private stopped = false;
  private tempoNode: AudioNode | null = null;
  private tempoInitializing = true;
  private readonly pendingTempoSamples: Float32Array[] = [];
  // A leftover odd byte from the previous chunk. HTTP/stream boundaries split
  // 16-bit samples arbitrarily, so we must stitch the halves back together —
  // otherwise every following sample misaligns into white noise.
  private residual: Uint8Array | null = null;
  private onFirstByte?: () => void;
  private onFirstPlay?: () => void;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext({ sampleRate: SAMPLE_RATE });
    this.ownsContext = !ctx;
    // AudioWorklet registration is asynchronous. Keep early Pocket PCM in a
    // small local queue so the very first words use the same calm,
    // pitch-preserved delivery as the rest of the reply.
    void this.initializeTempoProcessor();
  }

  writePcm16(bytes: Uint8Array): void {
    if (this.stopped || !bytes.byteLength) return;
    this.onFirstByte?.();
    this.onFirstByte = undefined;

    // Prepend any half-sample byte carried over from the previous chunk.
    let data = bytes;
    if (this.residual) {
      const merged = new Uint8Array(this.residual.byteLength + bytes.byteLength);
      merged.set(this.residual, 0);
      merged.set(bytes, this.residual.byteLength);
      data = merged;
      this.residual = null;
    }

    // Only decode whole 16-bit samples; hold back a trailing odd byte (copied,
    // so it can't be clobbered when the stream reuses its buffer).
    const usableBytes = data.byteLength - (data.byteLength % 2);
    if (usableBytes < data.byteLength) {
      this.residual = data.slice(usableBytes);
    }
    if (usableBytes === 0) return;

    const view = new DataView(data.buffer, data.byteOffset, usableBytes);
    const samples = new Float32Array(usableBytes / 2);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = view.getInt16(index * 2, true) / 0x8000;
    }
    this.enqueue(samples);
  }

  stopNow(): void {
    this.stopped = true;
    this.residual = null;
    this.pendingTempoSamples.length = 0;
    for (const source of this.sources) {
      try { source.stop(); } catch { /* already stopped */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    this.sources.clear();
    if (this.tempoNode) {
      try { this.tempoNode.disconnect(); } catch { /* already disconnected */ }
      this.tempoNode = null;
    }
    if (this.ownsContext) void this.ctx.close();
  }

  async whenDrained(): Promise<void> {
    if (this.stopped || this.ctx.state === 'closed') return;
    const remainingMs = Math.max(0, (this.playHead - this.ctx.currentTime) * 1000)
      + (this.tempoNode ? SOUND_TOUCH_TAIL_MS : 0);
    await new Promise((resolve) => window.setTimeout(resolve, remainingMs + 20));
  }

  setMarks(onFirstByte: () => void, onFirstPlay: () => void): void {
    this.onFirstByte = onFirstByte;
    this.onFirstPlay = onFirstPlay;
  }

  private enqueue(samples: Float32Array): void {
    if (this.tempoInitializing) {
      this.pendingTempoSamples.push(samples);
      return;
    }
    this.schedule(samples);
  }

  private schedule(samples: Float32Array): void {
    if (this.stopped || this.ctx.state === 'closed') return;
    void this.ctx.resume();
    const buffer = this.ctx.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    if (this.tempoNode) {
      source.playbackRate.value = JARVIS_CALM_TEMPO;
      source.connect(this.tempoNode);
    } else {
      source.connect(this.ctx.destination);
    }
    source.onended = () => {
      this.sources.delete(source);
      try { source.disconnect(); } catch { /* already disconnected */ }
    };
    const now = this.ctx.currentTime;
    if (!this.started || this.playHead < now + INITIAL_BUFFER_MS / 1000) {
      this.playHead = now + INITIAL_BUFFER_MS / 1000;
      this.started = true;
    }
    this.sources.add(source);
    source.start(this.playHead);
    this.onFirstPlay?.();
    this.onFirstPlay = undefined;
    this.playHead += this.tempoNode
      ? buffer.duration / JARVIS_CALM_TEMPO
      : buffer.duration;
  }

  private async initializeTempoProcessor(): Promise<void> {
    try {
      if (!canUseTempoWorklet(this.ctx)) return;
      const { SoundTouchNode } = await registerTempoWorklet(this.ctx);
      if (this.stopped || this.ctx.state === 'closed') return;
      const node = new SoundTouchNode({ context: this.ctx, outputChannelCount: 1 });
      // SoundTouch compensates the source rate internally, retaining the
      // original Jarvis pitch while stretching the delivery to 0.85×.
      node.playbackRate.value = JARVIS_CALM_TEMPO;
      node.pitch.value = 1;
      node.connect(this.ctx.destination);
      this.tempoNode = node;
    } catch {
      // Speech must stay audible on a browser without AudioWorklet support.
      // The safe fallback is unmodified audio, never a pitch-shifted voice.
      this.tempoNode = null;
    } finally {
      this.tempoInitializing = false;
      const queued = this.pendingTempoSamples.splice(0);
      for (const samples of queued) this.schedule(samples);
    }
  }
}
