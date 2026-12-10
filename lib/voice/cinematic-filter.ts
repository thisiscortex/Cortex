'use client';

import { cinematicImpulseResponse } from './impulse-response';

// Reference-matched Jarvis treatment. Realtime playback stays zero-buffering;
// delivery speed belongs to the persona prompt, while this graph owns timbre.
const HIGH_PASS_HZ = 65;
const LOW_PASS_HZ = 9_000;
const WET_PRE_DELAY_SECONDS = 0.022;
const CINEMATIC_WET_LEVEL = 0.04;
// 47 Hz was measurable but perceptually masked by the speech harmonics. A
// dominant 96 Hz carrier makes the sidebands audible; the quieter 47 Hz branch
// retains the low electrical texture without turning the voice into a buzzer.
const PRIMARY_MACHINE_CARRIER_HZ = 96;
const SECONDARY_MACHINE_CARRIER_HZ = 47;
const ROBOT_DRY_LEVEL = 0.82;
const PRIMARY_MACHINE_MIX_LEVEL = 0.17;
const SECONDARY_MACHINE_MIX_LEVEL = 0.05;
const FIZZ_MIX_LEVEL = 0.04;
const PRIMARY_MACHINE_MODULATION_DEPTH = 0.95;
const SECONDARY_MACHINE_MODULATION_DEPTH = 0.9;
const COMB_DELAY_ONE_SECONDS = 0.00135;
const COMB_DELAY_TWO_SECONDS = 0.00275;
const COMB_DELAY_ONE_LEVEL = 0.42;
const COMB_DELAY_TWO_LEVEL = 0.24;
const PARAM_SMOOTHING_SECONDS = 0.02;
const DESTROY_SETTLE_MS = PARAM_SMOOTHING_SECONDS * 4 * 1_000;
const CONTEXT_RESUME_TIMEOUT_MS = 1_500;

interface EqualizerBand {
  type: BiquadFilterType;
  frequency: number;
  q?: number;
  gain: number;
}

const EQUALIZER_BANDS: readonly EqualizerBand[] = [
  { type: 'peaking', frequency: 185, q: 0.9, gain: 3.5 },
  { type: 'peaking', frequency: 450, q: 1.2, gain: -2.2 },
  { type: 'peaking', frequency: 1_250, q: 1, gain: 0.5 },
  { type: 'peaking', frequency: 2_800, q: 1, gain: -1.8 },
  { type: 'highshelf', frequency: 4_500, gain: -4 },
];

export interface CinematicFilterGraphOptions {
  enabled?: boolean;
  muted?: boolean;
  impulseResponse?: AudioBuffer | null;
  /** Used by the deterministic verifier to attribute compressor latency. */
  includeCompressor?: boolean;
}

export interface CinematicFilterGraph {
  readonly convolver: ConvolverNode;
  readonly compressor: DynamicsCompressorNode | null;
  setEnabled(enabled: boolean): void;
  setOutputMuted(muted: boolean): void;
  setImpulseResponse(response: AudioBuffer): void;
  disconnect(): void;
}

export interface CinematicFilterOptions {
  enabled?: boolean;
  /** A user-gesture-unlocked context whose outer voice lifecycle remains owner. */
  audioContext?: AudioContext;
}

function setNow(param: AudioParam, value: number, context: BaseAudioContext): void {
  param.cancelScheduledValues(context.currentTime);
  param.setValueAtTime(value, context.currentTime);
}

function smoothTo(param: AudioParam, value: number, context: BaseAudioContext): void {
  const now = context.currentTime;
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, PARAM_SMOOTHING_SECONDS);
}

function withinResumeDeadline(promise: Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error('Cinematic audio context did not resume in time'));
    }, CONTEXT_RESUME_TIMEOUT_MS);
    void promise.then(() => {
      window.clearTimeout(timeout);
      resolve();
    }, (error) => {
      window.clearTimeout(timeout);
      reject(error);
    });
  });
}

function configureEqualizer(context: BaseAudioContext): BiquadFilterNode[] {
  return EQUALIZER_BANDS.map((band) => {
    const node = context.createBiquadFilter();
    node.type = band.type;
    node.frequency.value = band.frequency;
    node.Q.value = band.q ?? 1;
    node.gain.value = band.gain;
    return node;
  });
}

function subtleAsymmetricSaturationCurve(size = 2_049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(size * Float32Array.BYTES_PER_ELEMENT));
  const drive = 1.2;
  const positiveScale = Math.tanh(drive);
  const negativeDrive = drive * 0.9;
  const negativeScale = Math.tanh(negativeDrive);
  for (let index = 0; index < size; index += 1) {
    const input = (index / (size - 1)) * 2 - 1;
    curve[index] = input >= 0
      ? Math.tanh(input * drive) / positiveScale
      : Math.tanh(input * negativeDrive) / negativeScale;
  }
  return curve;
}

function metallicFizzCurve(size = 4_097): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(size * Float32Array.BYTES_PER_ELEMENT));
  const steps = 724; // approximately 9.5 effective bits
  for (let index = 0; index < size; index += 1) {
    const input = (index / (size - 1)) * 2 - 1;
    curve[index] = Math.round(input * steps) / steps;
  }
  return curve;
}

/**
 * Build the native-node graph shared by live playback and the offline latency
 * verifier. Reverb is a parallel send: its 22 ms pre-delay never touches the
 * processed dry branch.
 */
export function createCinematicFilterGraph(
  context: BaseAudioContext,
  source: AudioNode,
  destination: AudioNode,
  options: CinematicFilterGraphOptions = {},
): CinematicFilterGraph {
  const highPass = context.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = HIGH_PASS_HZ;
  highPass.Q.value = 0.7;

  const lowPass = context.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = LOW_PASS_HZ;
  lowPass.Q.value = 0.7;

  const equalizer = configureEqualizer(context);
  const shaper = context.createWaveShaper();
  shaper.curve = subtleAsymmetricSaturationCurve();
  shaper.oversample = '4x';

  const compressor = options.includeCompressor === false
    ? null
    : context.createDynamicsCompressor();
  if (compressor) {
    compressor.threshold.value = -18;
    compressor.ratio.value = 2;
    compressor.knee.value = 8;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.14;
  }

  const bypassGain = context.createGain();
  const processedDryGain = context.createGain();
  const primaryMachineHighPass = context.createBiquadFilter();
  primaryMachineHighPass.type = 'highpass';
  primaryMachineHighPass.frequency.value = 280;
  const primaryMachineLowPass = context.createBiquadFilter();
  primaryMachineLowPass.type = 'lowpass';
  primaryMachineLowPass.frequency.value = 5_200;
  const primaryRingModulator = context.createGain();
  primaryRingModulator.gain.value = 0;
  const primaryCarrier = context.createOscillator();
  primaryCarrier.type = 'sine';
  primaryCarrier.frequency.value = PRIMARY_MACHINE_CARRIER_HZ;
  const primaryModulationDepth = context.createGain();
  primaryModulationDepth.gain.value = PRIMARY_MACHINE_MODULATION_DEPTH;
  const primaryMachineGain = context.createGain();

  const secondaryMachineHighPass = context.createBiquadFilter();
  secondaryMachineHighPass.type = 'highpass';
  secondaryMachineHighPass.frequency.value = 700;
  const secondaryMachineLowPass = context.createBiquadFilter();
  secondaryMachineLowPass.type = 'lowpass';
  secondaryMachineLowPass.frequency.value = 4_800;
  const secondaryRingModulator = context.createGain();
  secondaryRingModulator.gain.value = 0;
  const secondaryCarrier = context.createOscillator();
  secondaryCarrier.type = 'sine';
  secondaryCarrier.frequency.value = SECONDARY_MACHINE_CARRIER_HZ;
  const secondaryModulationDepth = context.createGain();
  secondaryModulationDepth.gain.value = SECONDARY_MACHINE_MODULATION_DEPTH;
  const secondaryMachineGain = context.createGain();

  const combDelayOne = context.createDelay(0.01);
  combDelayOne.delayTime.value = COMB_DELAY_ONE_SECONDS;
  const combDelayOneGain = context.createGain();
  combDelayOneGain.gain.value = COMB_DELAY_ONE_LEVEL;
  const combDelayTwo = context.createDelay(0.01);
  combDelayTwo.delayTime.value = COMB_DELAY_TWO_SECONDS;
  const combDelayTwoGain = context.createGain();
  combDelayTwoGain.gain.value = COMB_DELAY_TWO_LEVEL;

  const fizzHighPass = context.createBiquadFilter();
  fizzHighPass.type = 'highpass';
  fizzHighPass.frequency.value = 1_550;
  const fizzLowPass = context.createBiquadFilter();
  fizzLowPass.type = 'lowpass';
  fizzLowPass.frequency.value = 6_200;
  const fizzShaper = context.createWaveShaper();
  fizzShaper.curve = metallicFizzCurve();
  fizzShaper.oversample = '2x';
  const fizzGain = context.createGain();
  const wetDelay = context.createDelay(1);
  wetDelay.delayTime.value = WET_PRE_DELAY_SECONDS;
  const convolver = context.createConvolver();
  convolver.normalize = true;
  convolver.buffer = options.impulseResponse ?? null;
  const wetGain = context.createGain();
  const outputGain = context.createGain();

  // A separate raw branch makes `off` a real A/B bypass. It crossfades against
  // the processed dry branch, while the wet send fades independently to zero.
  source.connect(bypassGain);
  source.connect(highPass);
  let previous: AudioNode = highPass;
  for (const band of equalizer) {
    previous.connect(band);
    previous = band;
  }
  previous.connect(lowPass);
  lowPass.connect(shaper);
  if (compressor) {
    shaper.connect(compressor);
    previous = compressor;
  } else {
    previous = shaper;
  }

  // Dual true ring modulators create audible sidebands around the speech
  // harmonics. Millisecond-scale parallel delays add restrained comb
  // resonance, while the quantized high band supplies speech-shaped fizz.
  previous.connect(primaryMachineHighPass);
  primaryMachineHighPass.connect(primaryMachineLowPass);
  primaryMachineLowPass.connect(primaryRingModulator);
  primaryCarrier.connect(primaryModulationDepth);
  primaryModulationDepth.connect(primaryRingModulator.gain);
  primaryRingModulator.connect(primaryMachineGain);
  primaryRingModulator.connect(combDelayOne);
  combDelayOne.connect(combDelayOneGain);
  combDelayOneGain.connect(primaryMachineGain);
  primaryRingModulator.connect(combDelayTwo);
  combDelayTwo.connect(combDelayTwoGain);
  combDelayTwoGain.connect(primaryMachineGain);

  previous.connect(secondaryMachineHighPass);
  secondaryMachineHighPass.connect(secondaryMachineLowPass);
  secondaryMachineLowPass.connect(secondaryRingModulator);
  secondaryCarrier.connect(secondaryModulationDepth);
  secondaryModulationDepth.connect(secondaryRingModulator.gain);
  secondaryRingModulator.connect(secondaryMachineGain);

  previous.connect(fizzHighPass);
  fizzHighPass.connect(fizzLowPass);
  fizzLowPass.connect(fizzShaper);
  fizzShaper.connect(fizzGain);

  // The processed voice, restrained machine texture, and delayed room tail
  // meet only at the output gain. All effect returns independently fade to
  // zero in bypass.
  bypassGain.connect(outputGain);
  previous.connect(processedDryGain);
  processedDryGain.connect(outputGain);
  primaryMachineGain.connect(outputGain);
  secondaryMachineGain.connect(outputGain);
  fizzGain.connect(outputGain);
  previous.connect(wetDelay);
  wetDelay.connect(convolver);
  convolver.connect(wetGain);
  wetGain.connect(outputGain);
  outputGain.connect(destination);
  primaryCarrier.start();
  secondaryCarrier.start();

  let enabled = options.enabled !== false;
  let muted = options.muted === true;
  let disconnected = false;

  const applyEnabled = (nextEnabled: boolean, smooth: boolean) => {
    enabled = nextEnabled;
    const update = smooth ? smoothTo : setNow;
    update(bypassGain.gain, enabled ? 0 : 1, context);
    update(processedDryGain.gain, enabled ? ROBOT_DRY_LEVEL : 0, context);
    update(primaryMachineGain.gain, enabled ? PRIMARY_MACHINE_MIX_LEVEL : 0, context);
    update(secondaryMachineGain.gain, enabled ? SECONDARY_MACHINE_MIX_LEVEL : 0, context);
    update(fizzGain.gain, enabled ? FIZZ_MIX_LEVEL : 0, context);
    update(wetGain.gain, enabled ? CINEMATIC_WET_LEVEL : 0, context);
  };

  const applyMuted = (nextMuted: boolean, smooth: boolean) => {
    muted = nextMuted;
    (smooth ? smoothTo : setNow)(outputGain.gain, muted ? 0 : 1, context);
  };

  applyEnabled(enabled, false);
  applyMuted(muted, false);

  const nodes: AudioNode[] = [
    source,
    bypassGain,
    highPass,
    lowPass,
    ...equalizer,
    shaper,
    ...(compressor ? [compressor] : []),
    processedDryGain,
    primaryMachineHighPass,
    primaryMachineLowPass,
    primaryRingModulator,
    primaryCarrier,
    primaryModulationDepth,
    primaryMachineGain,
    secondaryMachineHighPass,
    secondaryMachineLowPass,
    secondaryRingModulator,
    secondaryCarrier,
    secondaryModulationDepth,
    secondaryMachineGain,
    combDelayOne,
    combDelayOneGain,
    combDelayTwo,
    combDelayTwoGain,
    fizzHighPass,
    fizzLowPass,
    fizzShaper,
    fizzGain,
    wetDelay,
    convolver,
    wetGain,
    outputGain,
  ];

  return {
    convolver,
    compressor,
    setEnabled(nextEnabled) {
      if (!disconnected && nextEnabled !== enabled) applyEnabled(nextEnabled, true);
    },
    setOutputMuted(nextMuted) {
      if (!disconnected && nextMuted !== muted) applyMuted(nextMuted, true);
    },
    setImpulseResponse(response) {
      if (!disconnected) convolver.buffer = response;
    },
    disconnect() {
      if (disconnected) return;
      disconnected = true;
      try { primaryCarrier.stop(); } catch { /* already stopped */ }
      try { secondaryCarrier.stop(); } catch { /* already stopped */ }
      for (const node of nodes) {
        try { node.disconnect(); } catch { /* already disconnected */ }
      }
    },
  };
}

/** Owns one live graph and either owns or borrows its low-latency AudioContext. */
export class CinematicFilter {
  private readonly context: AudioContext;
  private readonly ownsContext: boolean;
  private readonly impulseResponsePromise: Promise<AudioBuffer>;
  private readonly resumePromise: Promise<void>;
  private graph: CinematicFilterGraph | null = null;
  private attachedStream: MediaStream | null = null;
  private attachGeneration = 0;
  private destroyPromise: Promise<void> | null = null;
  private destroyed = false;
  private enabled: boolean;
  private contextStateHandler: ((state: AudioContextState) => void) | null = null;
  private readonly onContextStateChange = () => {
    this.contextStateHandler?.(this.context.state);
  };

  private constructor(options: CinematicFilterOptions) {
    this.enabled = options.enabled !== false;
    this.context = options.audioContext ?? new AudioContext({ latencyHint: 'interactive' });
    this.ownsContext = !options.audioContext;
    // Construction happens synchronously in the user's Start/toggle gesture.
    // Resume immediately, before any media or network await can consume that
    // activation. The remote stream is attached later, after SDP completes.
    this.resumePromise = this.context.state === 'running'
      ? Promise.resolve()
      : this.context.resume();
    this.impulseResponsePromise = cinematicImpulseResponse(this.context.sampleRate);
    // The client observes both promises during attach. These observers only
    // prevent a rejection from becoming unhandled while the remote track is
    // still in flight.
    this.resumePromise.catch(() => {});
    this.impulseResponsePromise.catch(() => {});
    this.context.addEventListener('statechange', this.onContextStateChange);
  }

  static prepare(options: CinematicFilterOptions = {}): CinematicFilter {
    return new CinematicFilter(options);
  }

  /**
   * Attach or replace the remote stream. The graph starts master-muted so the
   * caller can silence its pumping audio element before fading this output in.
   */
  async attach(stream: MediaStream): Promise<boolean> {
    if (this.destroyed) return false;
    if (this.graph && this.attachedStream === stream) return true;
    const generation = ++this.attachGeneration;
    const source = this.context.createMediaStreamSource(stream);
    const nextGraph = createCinematicFilterGraph(this.context, source, this.context.destination, {
      enabled: this.enabled,
      // A deliberate handoff guard: Web Audio remains silent until the client
      // mutes the element and calls setOutputMuted with the real state.
      muted: true,
      // Do not gate the dry/robot handoff on generating the room IR. That
      // asynchronous render used to let the first realtime phrase escape via
      // the raw <audio> element before the graph could claim it.
      impulseResponse: null,
    });
    const previousGraph = this.graph;
    this.graph = nextGraph;
    this.attachedStream = stream;
    previousGraph?.disconnect();
    void this.impulseResponsePromise.then((impulseResponse) => {
      if (
        !this.destroyed
        && generation === this.attachGeneration
        && this.graph === nextGraph
      ) {
        nextGraph.setImpulseResponse(impulseResponse);
      }
    }).catch(() => {
      // The dry/robot graph remains usable when the optional room render fails.
    });
    await withinResumeDeadline(this.resumePromise);
    if (this.context.state === 'suspended') await withinResumeDeadline(this.context.resume());
    if (this.destroyed || generation !== this.attachGeneration) return false;
    return true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!this.destroyed) this.graph?.setEnabled(enabled);
  }

  setOutputMuted(muted: boolean): void {
    if (!this.destroyed) this.graph?.setOutputMuted(muted);
  }

  setContextStateHandler(handler: ((state: AudioContextState) => void) | null): void {
    this.contextStateHandler = handler;
    if (handler) handler(this.context.state);
  }

  isContextRunning(): boolean {
    return !this.destroyed && this.context.state === 'running';
  }

  async resume(): Promise<void> {
    if (this.destroyed || this.context.state === 'closed') {
      throw new Error('Cinematic audio context is closed');
    }
    if (this.context.state !== 'running') await this.context.resume();
  }

  destroy(): Promise<void> {
    if (this.destroyPromise) return this.destroyPromise;
    this.destroyed = true;
    this.contextStateHandler = null;
    this.context.removeEventListener('statechange', this.onContextStateChange);
    this.attachGeneration += 1;
    const graph = this.graph;
    this.graph = null;
    this.attachedStream = null;
    graph?.setOutputMuted(true);
    const settle = graph
      ? new Promise<void>((resolve) => { setTimeout(resolve, DESTROY_SETTLE_MS); })
      : Promise.resolve();
    this.destroyPromise = settle.then(async () => {
      graph?.disconnect();
      if (this.ownsContext && this.context.state !== 'closed') await this.context.close();
    });
    return this.destroyPromise;
  }
}
