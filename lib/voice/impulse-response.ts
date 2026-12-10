'use client';

export const CINEMATIC_IR_DURATION_SECONDS = 0.9;

const DEFAULT_SAMPLE_RATE = 48_000;
const START_CUTOFF_HZ = 8_000;
const END_CUTOFF_HZ = 1_800;
const DECAY_FLOOR = 0.0001;
const LEFT_NOISE_SEED = 0x436f_6465;
const RIGHT_NOISE_SEED = 0x7852_5453;

export interface CinematicImpulseResponseOptions {
  durationSeconds?: number;
  startCutoffHz?: number;
  endCutoffHz?: number;
}

const defaultResponses = new Map<number, Promise<AudioBuffer>>();

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** A small deterministic PRNG keeps the latency verifier reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b_79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

/**
 * Render the short, dark stereo room used by the cinematic voice preset.
 *
 * The channels use independent noise so the tail has width without delaying or
 * duplicating the dry voice. A low-pass sweep darkens the tail as it decays,
 * which keeps consonants clear and limits bright energy that echo cancellation
 * would otherwise have to remove.
 */
export async function renderCinematicImpulseResponse(
  sampleRate = DEFAULT_SAMPLE_RATE,
  options: CinematicImpulseResponseOptions = {},
): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext === 'undefined') {
    throw new Error('Cinematic voice filtering requires OfflineAudioContext support.');
  }

  const resolvedSampleRate = Math.round(finitePositive(sampleRate, DEFAULT_SAMPLE_RATE));
  const durationSeconds = finitePositive(options.durationSeconds, CINEMATIC_IR_DURATION_SECONDS);
  const frameCount = Math.max(1, Math.ceil(durationSeconds * resolvedSampleRate));
  const context = new OfflineAudioContext(2, frameCount, resolvedSampleRate);
  const noise = context.createBuffer(2, frameCount, resolvedSampleRate);
  const random = [mulberry32(LEFT_NOISE_SEED), mulberry32(RIGHT_NOISE_SEED)];

  for (let channel = 0; channel < noise.numberOfChannels; channel += 1) {
    const samples = noise.getChannelData(channel);
    const nextRandom = random[channel];
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = nextRandom() * 2 - 1;
    }
  }

  const source = context.createBufferSource();
  source.buffer = noise;

  const damping = context.createBiquadFilter();
  damping.type = 'lowpass';
  damping.Q.value = 0.7;
  const nyquistSafeCutoff = resolvedSampleRate * 0.45;
  const startCutoff = Math.min(
    finitePositive(options.startCutoffHz, START_CUTOFF_HZ),
    nyquistSafeCutoff,
  );
  const endCutoff = Math.min(
    finitePositive(options.endCutoffHz, END_CUTOFF_HZ),
    startCutoff,
  );
  damping.frequency.setValueAtTime(startCutoff, 0);
  damping.frequency.exponentialRampToValueAtTime(endCutoff, durationSeconds);

  const decay = context.createGain();
  decay.gain.setValueAtTime(1, 0);
  decay.gain.exponentialRampToValueAtTime(DECAY_FLOOR, durationSeconds);

  source.connect(damping);
  damping.connect(decay);
  decay.connect(context.destination);
  source.start(0);

  return context.startRendering();
}

/** Lazily render one default response per output sample rate. */
export function cinematicImpulseResponse(sampleRate = DEFAULT_SAMPLE_RATE): Promise<AudioBuffer> {
  const resolvedSampleRate = Math.round(finitePositive(sampleRate, DEFAULT_SAMPLE_RATE));
  let response = defaultResponses.get(resolvedSampleRate);
  if (!response) {
    response = renderCinematicImpulseResponse(resolvedSampleRate);
    defaultResponses.set(resolvedSampleRate, response);
    response.catch(() => {
      if (defaultResponses.get(resolvedSampleRate) === response) {
        defaultResponses.delete(resolvedSampleRate);
      }
    });
  }
  return response;
}
