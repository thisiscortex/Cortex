'use client';

import { startCallRecorder, type CallRecorder } from './call-recorder';
import { isComputerBackend, type ComputerBackend } from '@/lib/computer-backend';
import { shouldReplaceMicrophoneForDeviceChange } from './realtime-input-device';
import { RealtimeTurnHealth, isVoiceTurnStall, type VoiceTurnStall } from './realtime-turn-health';

import type { EngineKind, PermissionMode } from '@/lib/engines/types';
import type { PonytailMode } from '@/lib/ponytail';
import { readSessionWorkbenchContextMemory } from '@/lib/session-workbench-context';
import { currentBrowserWorkspaceOwner } from '@/lib/session-workbench';
import { CinematicFilter } from './cinematic-filter';
import {
  BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV,
  BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS,
  BusinessCallRealtimeMediaRouteError,
  resolveBusinessCallRealtimeDeviceMediaRoute,
} from './codex-realtime-call-media';
import { REALTIME_EVENT_CHANNEL } from './codex-realtime-protocol';
import { realtimeResponseDiagnostic, REALTIME_DIAGNOSTIC_EDGES } from './realtime-response-diagnostic';
import {
  DEFAULT_VOICE_FILTER_PRESET,
  usesNativeRealtimeExecutor,
  type VoiceFilterPreset,
  type VoiceModePreference,
} from './types';
import type { RealtimePersonaId } from './persona';

export type RealtimeVoiceFilterState = 'off' | 'starting' | 'active' | 'fallback';

export interface RealtimeExecutorThreadStarted {
  provider: EngineKind;
  threadId: string;
  slug: string;
  cwd: string;
  /** Existing Codex sub-agent replaced by this standalone continuation. */
  continuationOf?: string;
}

export interface CodexRealtimeHandlers {
  onConnected: () => void;
  onConnectionFailed: () => void;
  /** Recover the speech transport only; never replay the unfinished instruction. */
  onRecoveryNeeded?: (reason: VoiceTurnStall) => void;
  onRecoveryNoticeActive?: (active: boolean) => void;
  /** Fires once when inbound model audio has measurable WebRTC energy. */
  onOutputAudioEnergyObserved?: () => void;
  /**
   * Legacy host notification kept while the Local Concierge supervisor is
   * migrated. It no longer controls renderer media or Realtime events.
   */
  onFirstCalleeSpeech?: () => Promise<void>;
  /** Parsed, normalized NDJSON event from Cortex's server-side session holder. */
  onEvent: (event: { type: string; [key: string]: unknown }) => void;
  /** Raw JSON event from the realtime backend's `oai-events` data channel. */
  onRealtimeEvent: (raw: string) => void;
  /** Realtime created the durable executor thread that replaces a draft id. */
  onThreadStarted?: (thread: RealtimeExecutorThreadStarted) => void;
  /** Reports whether the requested Jarvis graph actually owns audible output. */
  onVoiceFilterState?: (state: RealtimeVoiceFilterState) => void;
}

export interface CodexRealtimeCreateOptions {
  sessionId: string;
  cwd: string;
  voice: string;
  provider?: EngineKind;
  slug?: string;
  permissionMode?: PermissionMode;
  ponytailMode?: PonytailMode;
  voiceMode?: VoiceModePreference;
  voiceFilter?: VoiceFilterPreset;
  voicePersona?: RealtimePersonaId;
  computerControl?: boolean;
  /** Dive mode: Skydive-style voice computer-use, distinct from a manual computer toggle. */
  dive?: boolean;
  obsidian?: boolean;
  capforge?: boolean;
  cortexBuilder?: boolean;
  /** Set when this call originates from the Chat HUD, so a fresh voice draft
   * gets the same HUD context block a typed HUD turn does. */
  surface?: string;
  /** Context created/resumed synchronously by the outer Live voice gesture. */
  audioContext?: AudioContext;
  deviceId?: string;
  inputMuted?: boolean;
  outputMuted?: boolean;
  /** Cancels microphone/SDP arming before a client has been returned. */
  signal?: AbortSignal;
}

interface StartResponse {
  handle?: unknown;
  answerSdp?: unknown;
  threadId?: unknown;
  slug?: unknown;
  code?: unknown;
  computerBackend?: unknown;
  recordCall?: unknown;
}

const EVENT_RECONNECT_DELAY_MS = 250;
const MAX_EVENT_RECONNECTS = 3;
const STOP_REQUEST_TIMEOUT_MS = 3_500;
// A physical call can prove one media direction while leaving the other leg
// silent. Sample both directions from one stats report and write content-free
// facts to the local voice log; never capture PCM or text.
const CALL_INPUT_DIAGNOSTIC_SAMPLE_DELAYS_MS = [250, 3_000, 8_000, 14_000, 25_000] as const;
const CALL_INPUT_DIAGNOSTIC_FINAL_SAMPLE_DELAY_MS = 25_000;
// Windows inbound starts with capture sealed, so output proof must be sampled
// independently of the input diagnostics that begin only after that proof.
// Keep the final sample ahead of the supervisor's 20-second media-leg watchdog.
const CALL_OUTPUT_DIAGNOSTIC_SAMPLE_DELAYS_MS = [250, 3_000, 8_000, 14_000, 18_000] as const;
const CALL_OUTPUT_DIAGNOSTIC_FINAL_SAMPLE_DELAY_MS = 18_000;
const CALL_INPUT_ENERGY_EPSILON = 0.000_01;
const CALL_INPUT_AUDIO_LEVEL_EPSILON = 0.000_1;

export const CALL_MEDIA_DIAGNOSTIC_STAGES = [
  'peer-connected',
  'capture-enabled',
  'capture-track-muted',
  'capture-track-unmuted',
  'webrtc-outbound-audio',
  'capture-audio-energy',
  'webrtc-outbound-audio-missing',
  'capture-audio-energy-missing',
  'webrtc-outbound-stats-unavailable',
  'capture-energy-stats-unavailable',
  'webrtc-inbound-audio',
  'webrtc-inbound-audio-missing',
  'model-output-energy',
  'model-output-energy-missing',
  'output-energy-stats-unavailable',
  'input-stats-sample',
  'capture-disabled',
  'call-devicechange',
  'call-media-route-failed',
  'peer-disconnected',
  'peer-failed',
  'data-channel-closed',
  'data-channel-error',
  'call-sink-attach-failed',
  'remote-track-attached',
  'output-unmuted',
  'opening-response-requested',
  'opening-response-failed',
  'realtime-session-closed',
  'renderer-unload',
  'renderer-destroy',
] as const;

export type CallMediaDiagnosticStage = typeof CALL_MEDIA_DIAGNOSTIC_STAGES[number];

export interface CallMediaStatsSnapshot {
  outboundPacketsSent: number | null;
  captureTotalAudioEnergy: number | null;
  captureAudioLevel: number | null;
  inboundPacketsReceived: number | null;
  outputTotalAudioEnergy: number | null;
  outputAudioLevel: number | null;
}

/**
 * Read both directions from one peer-connection stats report. The client uses
 * the returned values for content-free diagnostics and never persists samples.
 */
export function readCallMediaStats(reports: Iterable<unknown>): CallMediaStatsSnapshot {
  let outboundPacketsSent: number | null = null;
  let captureTotalAudioEnergy: number | null = null;
  let captureAudioLevel: number | null = null;
  let inboundPacketsReceived: number | null = null;
  let outputTotalAudioEnergy: number | null = null;
  let outputAudioLevel: number | null = null;
  for (const report of reports) {
    const value = report as Record<string, unknown>;
    const audio = value.kind === 'audio' || value.mediaType === 'audio';
    if (!audio) continue;
    if (value.type === 'outbound-rtp' && typeof value.packetsSent === 'number') {
      outboundPacketsSent = Math.max(outboundPacketsSent ?? 0, value.packetsSent);
    }
    if (value.type === 'media-source') {
      if (typeof value.totalAudioEnergy === 'number') {
        captureTotalAudioEnergy = Math.max(captureTotalAudioEnergy ?? 0, value.totalAudioEnergy);
      }
      if (typeof value.audioLevel === 'number') {
        captureAudioLevel = Math.max(captureAudioLevel ?? 0, value.audioLevel);
      }
    }
    if (value.type === 'inbound-rtp') {
      if (typeof value.packetsReceived === 'number') {
        inboundPacketsReceived = Math.max(inboundPacketsReceived ?? 0, value.packetsReceived);
      }
      if (typeof value.totalAudioEnergy === 'number') {
        outputTotalAudioEnergy = Math.max(outputTotalAudioEnergy ?? 0, value.totalAudioEnergy);
      }
      if (typeof value.audioLevel === 'number') {
        outputAudioLevel = Math.max(outputAudioLevel ?? 0, value.audioLevel);
      }
    }
  }
  return {
    outboundPacketsSent,
    captureTotalAudioEnergy,
    captureAudioLevel,
    inboundPacketsReceived,
    outputTotalAudioEnergy,
    outputAudioLevel,
  };
}

export type CallOutputAudioDiagnosticStage = Extract<CallMediaDiagnosticStage,
  | 'webrtc-inbound-audio'
  | 'webrtc-inbound-audio-missing'
  | 'model-output-energy'
  | 'model-output-energy-missing'
  | 'output-energy-stats-unavailable'>;

export interface CallOutputAudioDiagnosticState {
  rtpObserved: boolean;
  energyObserved: boolean;
  energyStatsRead: boolean;
  energyBaseline: number | null;
}

export function observeCallOutputAudio(
  snapshot: Pick<CallMediaStatsSnapshot, 'inboundPacketsReceived' | 'outputTotalAudioEnergy' | 'outputAudioLevel'>,
  state: CallOutputAudioDiagnosticState,
  finalSample: boolean,
): { state: CallOutputAudioDiagnosticState; stages: CallOutputAudioDiagnosticStage[] } {
  const nextState = { ...state };
  const stages: CallOutputAudioDiagnosticStage[] = [];
  if (snapshot.inboundPacketsReceived !== null && snapshot.inboundPacketsReceived > 0 && !nextState.rtpObserved) {
    nextState.rtpObserved = true;
    stages.push('webrtc-inbound-audio');
  }
  if (snapshot.outputTotalAudioEnergy !== null || snapshot.outputAudioLevel !== null) {
    nextState.energyStatsRead = true;
    const energyMoved = snapshot.outputTotalAudioEnergy !== null
      && nextState.energyBaseline !== null
      && snapshot.outputTotalAudioEnergy > nextState.energyBaseline + CALL_INPUT_ENERGY_EPSILON;
    if (snapshot.outputTotalAudioEnergy !== null && nextState.energyBaseline === null) {
      nextState.energyBaseline = snapshot.outputTotalAudioEnergy;
    }
    if (
      !nextState.energyObserved
      && (energyMoved || (snapshot.outputAudioLevel !== null && snapshot.outputAudioLevel > CALL_INPUT_AUDIO_LEVEL_EPSILON))
    ) {
      nextState.energyObserved = true;
      stages.push('model-output-energy');
    }
  }
  if (finalSample) {
    if (!nextState.energyStatsRead) stages.push('output-energy-stats-unavailable');
    else if (!nextState.rtpObserved) stages.push('webrtc-inbound-audio-missing');
    if (nextState.energyStatsRead && !nextState.energyObserved) stages.push('model-output-energy-missing');
  }
  return { state: nextState, stages };
}

/**
 * Deliberately module-private: no renderer payload or public create option can
 * select the call route. Only `createBusinessCall` can add this Symbol after
 * resolving an opaque, one-use host bootstrap into local Chromium device ids.
 */
const CALL_MEDIA_ROUTE_SEAL = Symbol('cortex.realtime.sealed-call-media-route');

interface SealedCallMediaRoute {
  readonly [CALL_MEDIA_ROUTE_SEAL]: true;
  /** Opaque host route id; never a user-selected Core Audio device name. */
  readonly routeId: string;
  readonly startAttemptId: string;
  readonly startToken: string;
  /** Derived from the host-issued closed media profile, never renderer input. */
  readonly phonePlatform: 'macos' | 'windows';
  /** Browser-local exact Chromium ids. They never cross a network boundary. */
  readonly callCaptureDeviceId: string;
  readonly aiVoiceDeviceId: string;
}

/** Internal-only extension point; the public create options have no route key. */
type InternalCodexRealtimeCreateOptions = CodexRealtimeCreateOptions & {
  readonly [CALL_MEDIA_ROUTE_SEAL]?: SealedCallMediaRoute;
};

type RealtimeMediaInputRoute =
  | {
    readonly kind: 'microphone';
    readonly deviceId?: string;
  }
  | {
    readonly kind: 'call';
    readonly routeId: string;
    readonly startToken: string;
    readonly deviceId: string;
    readonly phonePlatform: 'macos' | 'windows';
  };

type RealtimeMediaOutputRoute =
  | {
    readonly kind: 'audio-element';
  }
  | {
    readonly kind: 'call-sink';
    readonly routeId: string;
    readonly sinkId: string;
  };

interface RealtimeMediaRoute {
  readonly input: RealtimeMediaInputRoute;
  readonly output: RealtimeMediaOutputRoute;
}

function isSealedCallMediaRoute(value: unknown): value is SealedCallMediaRoute {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<SealedCallMediaRoute>;
  return candidate[CALL_MEDIA_ROUTE_SEAL] === true
    && typeof candidate.routeId === 'string' && !!candidate.routeId
    && typeof candidate.startAttemptId === 'string' && !!candidate.startAttemptId
    && typeof candidate.startToken === 'string' && !!candidate.startToken
    && (candidate.phonePlatform === 'macos' || candidate.phonePlatform === 'windows')
    && typeof candidate.callCaptureDeviceId === 'string' && !!candidate.callCaptureDeviceId
    && typeof candidate.aiVoiceDeviceId === 'string' && !!candidate.aiVoiceDeviceId;
}

function resolveMediaRoute(options: CodexRealtimeCreateOptions): RealtimeMediaRoute {
  const internalOptions = options as InternalCodexRealtimeCreateOptions;
  if (!Object.prototype.hasOwnProperty.call(internalOptions, CALL_MEDIA_ROUTE_SEAL)) {
    return {
      input: { kind: 'microphone', ...(options.deviceId ? { deviceId: options.deviceId } : {}) },
      output: { kind: 'audio-element' },
    };
  }

  const sealedRoute = internalOptions[CALL_MEDIA_ROUTE_SEAL];
  if (!isSealedCallMediaRoute(sealedRoute)) throw new BusinessCallRealtimeMediaRouteError('capability');
  return {
    input: {
      kind: 'call',
      routeId: sealedRoute.routeId,
      startToken: sealedRoute.startToken,
      deviceId: sealedRoute.callCaptureDeviceId,
      phonePlatform: sealedRoute.phonePlatform,
    },
    output: {
      kind: 'call-sink',
      routeId: sealedRoute.routeId,
      sinkId: sealedRoute.aiVoiceDeviceId,
    },
  };
}

function usesWindowsCallOutputDiagnostics(route: RealtimeMediaRoute): boolean {
  return route.input.kind === 'call' && route.input.phonePlatform === 'windows';
}

function microphoneConstraints(deviceId?: string): MediaTrackConstraints {
  return {
    channelCount: 1,
    // The assistant can play through speakers. Without AEC, the speech model
    // hears itself and immediately barge-ins on its own audio.
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
}

function callCaptureConstraints(deviceId: string): MediaTrackConstraints {
  return {
    // BlackHole 16ch is the fixed development capture endpoint. Forcing it
    // into a raw mono track lets Chromium select one physical channel before
    // Realtime sees the stream; a Phone/FaceTime call can occupy the stereo
    // pair instead. Prefer the normal two-channel capture and let WebRTC
    // negotiate its supported input representation from that complete pair.
    channelCount: { ideal: 2 },
    // The call uses distinct virtual devices in each direction, so echo
    // cancellation is neither necessary nor a valid source of call-routing
    // evidence. Keep noise suppression disabled (it can remove a soft human
    // greeting), but permit Chromium's bounded input gain control so Realtime
    // can detect the far-end voice rather than only loud ringback.
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true,
    deviceId: { exact: deviceId },
  };
}

function messageOf(value: unknown, fallback: string): string {
  return value && typeof value === 'object' && 'error' in value && typeof (value as { error?: unknown }).error === 'string'
    ? (value as { error: string }).error
    : fallback;
}

function startError(value: unknown, fallback: string): Error & { code?: string } {
  const message = messageOf(value, fallback);
  const error = new Error(message) as Error & { code?: string };
  if (value && typeof value === 'object' && typeof (value as { code?: unknown }).code === 'string') {
    error.code = (value as { code: string }).code;
  }
  return error;
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('Codex realtime voice start was cancelled.', 'AbortError');
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

const MICROPHONE_CAPTURE_ERROR_NAMES = new Set([
  'NotAllowedError', 'SecurityError', 'NotFoundError', 'NotReadableError', 'OverconstrainedError',
]);

// A refused or busy microphone is a device/permission problem, not a transport
// problem: tag it so the composer keeps the realtime error visible instead of
// silently falling back to local voice and showing an unrelated MLX message.
function microphoneCaptureError(error: unknown): unknown {
  const name = error instanceof Error ? error.name : '';
  if (!MICROPHONE_CAPTURE_ERROR_NAMES.has(name)) return error;
  const detail = name === 'NotAllowedError' || name === 'SecurityError'
    ? 'Microphone access was not granted. Allow Cortex in System Settings → Privacy & Security → Microphone, restart Cortex, then start voice again.'
    : 'The microphone could not be opened. Check that one is connected and not used by another app, then start voice again.';
  return Object.assign(new Error(detail), { code: 'microphone_unavailable', cause: error });
}

function getUserMediaWithAbort(
  constraints: MediaStreamConstraints,
  signal?: AbortSignal,
): Promise<MediaStream> {
  if (!signal) return navigator.mediaDevices.getUserMedia(constraints);
  if (signal.aborted) return Promise.reject(abortReason(signal));

  const capture = navigator.mediaDevices.getUserMedia(constraints);
  return new Promise<MediaStream>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void capture.then((stream) => {
      if (settled) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      settled = true;
      cleanup();
      resolve(stream);
    }, (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
  });
}

function captureInitialInputStream(
  route: RealtimeMediaRoute,
  signal?: AbortSignal,
): Promise<MediaStream> {
  switch (route.input.kind) {
    case 'microphone':
      return getUserMediaWithAbort({
        audio: microphoneConstraints(route.input.deviceId),
      }, signal);
    case 'call':
      // This is intentionally not a best-effort microphone fallback. The id
      // was resolved from the one unique local `Cortex Call Capture` label.
      return getUserMediaWithAbort({ audio: callCaptureConstraints(route.input.deviceId) }, signal)
        .catch(() => { throw new BusinessCallRealtimeMediaRouteError('capture'); });
  }
}

function captureReplacementInputStream(route: RealtimeMediaRoute): Promise<MediaStream> {
  switch (route.input.kind) {
    case 'microphone':
      // Preserve the existing ordinary-devicechange behavior exactly: it
      // requests the selected microphone again without a start AbortSignal.
      return navigator.mediaDevices.getUserMedia({
        audio: microphoneConstraints(route.input.deviceId),
      });
    case 'call':
      // This method is not reached for a call devicechange; that event tears
      // the route down immediately. Keep this guard so a future caller cannot
      // silently reacquire the physical/default microphone.
      throw new BusinessCallRealtimeMediaRouteError('devicechange');
  }
}

function attachRemoteOutput(
  route: RealtimeMediaRoute,
  audio: HTMLAudioElement,
  stream: MediaStream,
): Promise<void> {
  switch (route.output.kind) {
    case 'audio-element':
      audio.srcObject = stream;
      return Promise.resolve();
    case 'call-sink':
      // Select the exact sink while the element remains muted, then attach the
      // stream. `setSinkId` failure intentionally has no default-speaker path.
      audio.muted = true;
      {
        const output = audio as HTMLAudioElement & { setSinkId?: (deviceId: string) => Promise<void> };
        if (typeof output.setSinkId !== 'function') {
          return Promise.reject(new BusinessCallRealtimeMediaRouteError('output'));
        }
        return output.setSinkId(route.output.sinkId).then(() => {
          audio.srcObject = stream;
        }, () => {
          throw new BusinessCallRealtimeMediaRouteError('output');
        });
      }
  }
}

async function sealedCallMediaRoute(bootstrap: string): Promise<SealedCallMediaRoute> {
  const route = await resolveBusinessCallRealtimeDeviceMediaRoute(bootstrap);
  return Object.freeze({
    [CALL_MEDIA_ROUTE_SEAL]: true as const,
    routeId: route.routeId,
    startAttemptId: route.startAttemptId,
    startToken: route.startToken,
    phonePlatform: route.profile === BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
      || route.profile === BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS
      ? 'windows' as const
      : 'macos' as const,
    callCaptureDeviceId: route.callCaptureDeviceId,
    aiVoiceDeviceId: route.aiVoiceDeviceId,
  });
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const timer = window.setTimeout(finish, ms);
    const abort = () => {
      finish();
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) finish();
  });
}

/**
 * Browser-only WebRTC controller for a Codex realtime voice call. It owns the
 * microphone graph and peer connection; Node sees only SDP and JSON events.
 */
export class CodexRealtimeClient {
  private destroyed = false;
  private destroyPromise: Promise<void> | null = null;
  private hasConnected = false;
  private inputMuted: boolean;
  private outputMuted: boolean;
  private turnHealth: RealtimeTurnHealth | null = null;
  private recoveryNotified = false;
  private recoveryInputGuard = false;
  private readonly executorWorkPending = new Set<string>();
  private readonly diagnosticStartedAt = performance.now();
  private voiceFilter: VoiceFilterPreset;
  private sessionHandle: string;
  /** The Computer backend the server started this call with. */
  computerBackend: ComputerBackend | undefined;
  private inputStream: MediaStream;
  private readonly pendingInputTracks = new Set<MediaStreamTrack>();
  private remoteOutputStream: MediaStream | null = null;
  private recordCall = false;
  private callRecorder: CallRecorder | null = null;
  private cinematicFilter: CinematicFilter | null;
  private cinematicFilterOwnsOutput = false;
  private cinematicContextFallback = false;
  private outputTransition = 0;
  private eventCursor = 0;
  private diagnosticSeq = 0;
  private readonly diagnosticTypes = new Set<string>();
  private readonly eventsAbort = new AbortController();
  private deviceChangeChain: Promise<void> = Promise.resolve();
  private mediaRouteFailed = false;
  private readonly callInputDiagnosticTimers = new Set<number>();
  private callInputDiagnosticsActive = false;
  private callInputDiagnosticsStartedAt = 0;
  private callInputRtpObserved = false;
  private callInputEnergyObserved = false;
  private callInputOutboundStatsRead = false;
  private callInputEnergyStatsRead = false;
  private callInputEnergyBaseline: number | null = null;
  private readonly callOutputDiagnosticTimers = new Set<number>();
  private callOutputDiagnosticsActive = false;
  private callOutputDiagnosticsStartedAt = 0;
  private callOutputRtpObserved = false;
  private callOutputEnergyObserved = false;
  private callOutputEnergyStatsRead = false;
  private callOutputEnergyBaseline: number | null = null;
  private businessCallOpeningRequested = false;

  private constructor(
    private readonly options: CodexRealtimeCreateOptions,
    private readonly handlers: CodexRealtimeHandlers,
    inputStream: MediaStream,
    private readonly mediaRoute: RealtimeMediaRoute,
    private readonly peerConnection: RTCPeerConnection,
    private readonly inputSender: RTCRtpSender,
    private readonly channel: RTCDataChannel,
    private readonly audio: HTMLAudioElement,
    cinematicFilter: CinematicFilter | null,
    private readonly startAttemptId: string,
  ) {
    this.inputStream = inputStream;
    // Call media defaults muted when a caller does not make a direction
    // explicit. The inbound Phone assistant deliberately passes `false` for
    // both directions after the native answer, so it must not inherit the
    // outbound call route's old "await acknowledgement" mute gate.
    this.inputMuted = mediaRoute.input.kind === 'call'
      ? options.inputMuted ?? true
      : options.inputMuted === true;
    this.outputMuted = mediaRoute.output.kind === 'call-sink'
      ? options.outputMuted ?? true
      : options.outputMuted === true;
    this.voiceFilter = mediaRoute.output.kind === 'call-sink'
      ? 'off'
      : options.voiceFilter === 'voice-conversion'
        ? 'cinematic'
        : options.voiceFilter ?? DEFAULT_VOICE_FILTER_PRESET;
    this.cinematicFilter = cinematicFilter;
    if (cinematicFilter) this.bindCinematicFilter(cinematicFilter);
    this.reportVoiceFilterState(
      this.voiceFilter === 'off' ? 'off' : cinematicFilter ? 'starting' : 'fallback',
    );
    this.sessionHandle = options.sessionId;
    if (mediaRoute.input.kind !== 'call' && mediaRoute.output.kind !== 'call-sink'
      && !usesNativeRealtimeExecutor(options.provider ?? 'codex')) this.turnHealth = new RealtimeTurnHealth({
      enabled: () => !this.destroyed && !this.inputMuted && !this.outputMuted && !this.recoveryInputGuard && !this.recoveryNotified && this.executorWorkPending.size === 0,
      inputTrackEnded: () => this.inputStream.getAudioTracks()[0]?.readyState !== 'live',
      sample: async () => readCallMediaStats((await this.peerConnection.getStats()).values()),
      onStall: async (reason, packetsDelta, level, energyDelta, stillCurrent) => {
        if (this.destroyed) return;
        // Metadata only; capture energy distinguishes an endpoint waiting on
        // quiet audio from a sender that has stopped forwarding packets.
        await fetch('/api/voice/realtime/response-diagnostic', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: this.sessionHandle, diagnostic: {
            stage: reason, seq: Math.min(1024, ++this.diagnosticSeq), role: 'user',
            responseId: '', turnId: '', itemId: '', textChars: 0,
            elapsedMs: Math.round(performance.now() - this.diagnosticStartedAt),
            inputTrackLive: this.inputStream.getAudioTracks()[0]?.readyState === 'live',
            ...(packetsDelta >= 0 ? { outboundPacketsDelta: packetsDelta } : {}),
            ...(level !== null ? { captureAudioLevel: level } : {}),
            ...(energyDelta !== null ? { captureEnergyDelta: energyDelta } : {}),
          } }),
          signal: AbortSignal.timeout(1_500),
        }).catch(() => {});
        if (this.destroyed || !stillCurrent()) return true;
        try {
          const response = await fetch('/api/voice/realtime/recover', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: this.sessionHandle, reason }),
            signal: AbortSignal.any([this.eventsAbort.signal, AbortSignal.timeout(5_000)]),
          });
          if (response.ok) { this.notifyRecovery(reason); return true; }
          return false;
        } catch { return this.destroyed; }
      },
    });
    this.setInputMuted(this.inputMuted);
    this.bindCallInputTrackDiagnostics();
    this.installPeerHandlers();
    navigator.mediaDevices.addEventListener('devicechange', this.onDeviceChange);
  }

  static async create(
    options: CodexRealtimeCreateOptions,
    handlers: CodexRealtimeHandlers,
  ): Promise<CodexRealtimeClient> {
    return this.createWithRoute(options, handlers, crypto.randomUUID());
  }

  /**
   * Coordinator-only entrypoint for a proofed business-call media route. The
   * ordinary `create()` option surface intentionally has no media-route key;
   * fabricating this bootstrap still fails at the server's one-use start grant.
   */
  static async createBusinessCall(
    options: CodexRealtimeCreateOptions,
    handlers: CodexRealtimeHandlers,
    opaqueBootstrap: string,
  ): Promise<CodexRealtimeClient> {
    const sealedRoute = await sealedCallMediaRoute(opaqueBootstrap);
    const internalOptions: InternalCodexRealtimeCreateOptions = Object.freeze({
      ...options,
      [CALL_MEDIA_ROUTE_SEAL]: sealedRoute,
    });
    return this.createWithRoute(internalOptions, handlers, sealedRoute.startAttemptId);
  }

  private static async createWithRoute(
    options: CodexRealtimeCreateOptions,
    handlers: CodexRealtimeHandlers,
    startAttemptId: string,
  ): Promise<CodexRealtimeClient> {
    let inputStream: MediaStream | null = null;
    let peerConnection: RTCPeerConnection | null = null;
    let inputSender: RTCRtpSender | null = null;
    let channel: RTCDataChannel | null = null;
    let audio: HTMLAudioElement | null = null;
    let client: CodexRealtimeClient | null = null;
    let cinematicFilter: CinematicFilter | null = null;
    const mediaRoute = resolveMediaRoute(options);

    // Prepare before this factory's first await. ChatView supplies the context
    // it unlocked synchronously in the user's Start action; older callers fall
    // back to a fresh owned context that this client closes itself.
    if (
      mediaRoute.output.kind === 'audio-element'
      && (options.voiceFilter ?? DEFAULT_VOICE_FILTER_PRESET) === 'cinematic'
    ) {
      try {
        cinematicFilter = CinematicFilter.prepare({
          enabled: true,
          ...(options.audioContext && options.audioContext.state !== 'closed'
            ? { audioContext: options.audioContext }
            : {}),
        });
      } catch {
        // Voice must remain usable when Web Audio setup is unavailable. The
        // existing element path stays authoritative until activation succeeds.
      }
    }

    try {
      throwIfAborted(options.signal);
      inputStream = mediaRoute.input.kind === 'microphone'
        ? await captureInitialInputStream(mediaRoute, options.signal).catch((error) => { throw microphoneCaptureError(error); })
        : await captureInitialInputStream(mediaRoute, options.signal);
      throwIfAborted(options.signal);
      peerConnection = new RTCPeerConnection();
      // Electron's renderer can expose AudioWorkletNode while refusing to
      // create it for this document. Realtime does not require a processing
      // graph: send the capture track directly and avoid that unsupported API.
      const inputTrack = inputStream.getAudioTracks()[0];
      if (!inputTrack || inputTrack.readyState === 'ended') {
        throw Object.assign(new Error('Microphone did not provide a live audio track. Reconnect the microphone and start voice again.'), {
          code: 'microphone_unavailable',
        });
      }
      // The call route must never send even one frame before the client owns
      // mute state. The regular microphone branch retains its existing start
      // behavior and applies the requested mute in the constructor.
      if (mediaRoute.input.kind === 'call') inputTrack.enabled = false;
      inputSender = peerConnection.addTrack(inputTrack, inputStream);
      channel = peerConnection.createDataChannel(REALTIME_EVENT_CHANNEL);
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.hidden = true;
      // Keep the element pumping while muted whenever Jarvis DSP is expected
      // to own output. Before this guard, a remote track could play raw for
      // the whole first short reply while the room IR/context was preparing.
      audio.muted = mediaRoute.output.kind === 'call-sink'
        ? options.outputMuted ?? true
        : options.outputMuted === true
        || ((options.voiceFilter ?? DEFAULT_VOICE_FILTER_PRESET) === 'cinematic' && !!cinematicFilter);
      document.body.append(audio);

      client = new CodexRealtimeClient(
        options,
        handlers,
        inputStream,
        mediaRoute,
        peerConnection,
        inputSender,
        channel,
        audio,
        cinematicFilter,
        startAttemptId,
      );
      const offer = await peerConnection.createOffer();
      throwIfAborted(options.signal);
      if (!offer.sdp) throw new Error('Voice session offer did not include SDP');
      await peerConnection.setLocalDescription(offer);
      throwIfAborted(options.signal);

      const browserWorkspaceOwner = currentBrowserWorkspaceOwner()
        || `session:${options.provider ?? 'codex'}:${options.sessionId}`;
      const workbenchMemory = await readSessionWorkbenchContextMemory(browserWorkspaceOwner);
      const response = await fetch('/api/voice/realtime/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options.provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}),
          ...(mediaRoute.input.kind === 'call'
            ? { 'x-cortex-business-call-media-start': mediaRoute.input.startToken }
            : {}),
        },
        signal: options.signal,
        body: JSON.stringify({
          sessionId: options.sessionId,
          browserWorkspaceOwner,
          workbenchMemory,
          startAttemptId,
          cwd: options.cwd,
          sdp: offer.sdp,
          voice: options.voice,
          provider: options.provider ?? 'codex',
          slug: options.slug ?? '',
          permissionMode: options.permissionMode,
          ponytailMode: options.ponytailMode,
          voiceMode: options.voiceMode,
          voiceFilter: options.voiceFilter ?? DEFAULT_VOICE_FILTER_PRESET,
          voicePersona: options.voicePersona,
          computerControl: options.computerControl === true,
          dive: options.dive === true,
          obsidian: options.obsidian === true,
          capforge: options.capforge === true,
          cortexBuilder: options.cortexBuilder === true,
          surface: options.surface,
          ...(mediaRoute.input.kind === 'call'
            ? { mode: 'business-call', businessCallRouteId: mediaRoute.input.routeId }
            : {}),
        }),
      });
      const payload = await response.json().catch(() => ({})) as StartResponse;
      if (!response.ok) throw startError(payload, 'Could not start Codex realtime voice');
      if (typeof payload.answerSdp !== 'string' || !payload.answerSdp) {
        throw new Error('Codex realtime voice did not return an SDP answer');
      }
      throwIfAborted(options.signal);
      if (typeof payload.handle === 'string' && payload.handle) client.sessionHandle = payload.handle;
      if (isComputerBackend(payload.computerBackend)) client.computerBackend = payload.computerBackend;
      client.recordCall = payload.recordCall === true;
      await peerConnection.setRemoteDescription({ type: 'answer', sdp: payload.answerSdp });
      throwIfAborted(options.signal);
      void client.readEvents();
      return client;
    } catch (error) {
      if (client) {
        await client.destroy();
      } else {
        if (mediaRoute.input.kind === 'call') {
          for (const track of inputStream?.getAudioTracks() || []) track.enabled = false;
        }
        await cinematicFilter?.destroy().catch(() => {});
        for (const track of inputStream?.getTracks() || []) track.stop();
        try { channel?.close(); } catch { /* channel was not opened */ }
        try { peerConnection?.close(); } catch { /* peer was not opened */ }
        if (audio) {
          audio.pause();
          audio.srcObject = null;
          audio.remove();
        }
      }
      throw error;
    }
  }

  async pause(): Promise<void> {
    this.setInputMuted(true);
  }

  async resume(): Promise<void> {
    if (this.destroyed) throw new Error('Codex realtime voice was closed');
    this.setInputMuted(false);
  }

  setInputMuted(muted: boolean): void {
    this.inputMuted = muted;
    this.applyInputMuteState();
    if (this.mediaRoute.input.kind === 'call') {
      if (muted) {
        if (this.callInputDiagnosticsActive) {
          this.reportCallMediaDiagnostic('capture-disabled', {
            elapsedMs: this.callInputDiagnosticElapsedMs(),
            ...this.callInputTrackState(),
          });
        }
        this.stopCallInputDiagnostics();
      }
      else this.beginCallInputDiagnostics();
    }
  }

  private applyInputMuteState(): void {
    for (const track of [...this.inputStream.getAudioTracks(), ...this.pendingInputTracks]) {
      track.enabled = !this.inputMuted && !this.recoveryInputGuard;
    }
  }

  private bindCallInputTrackDiagnostics(): void {
    if (this.mediaRoute.input.kind !== 'call') return;
    window.addEventListener('beforeunload', this.onCallRendererUnload, { capture: true });
    for (const track of this.inputStream.getAudioTracks()) {
      track.addEventListener('mute', this.onCallInputTrackMuted);
      track.addEventListener('unmute', this.onCallInputTrackUnmuted);
    }
  }

  private unbindCallInputTrackDiagnostics(): void {
    if (this.mediaRoute.input.kind !== 'call') return;
    window.removeEventListener('beforeunload', this.onCallRendererUnload, { capture: true });
    for (const track of this.inputStream.getAudioTracks()) {
      track.removeEventListener('mute', this.onCallInputTrackMuted);
      track.removeEventListener('unmute', this.onCallInputTrackUnmuted);
    }
  }

  private readonly onCallInputTrackMuted = () => {
    if (!this.callInputDiagnosticsActive) return;
    this.reportCallMediaDiagnostic('capture-track-muted', {
      elapsedMs: this.callInputDiagnosticElapsedMs(),
      ...this.callInputTrackState(),
    });
  };

  private readonly onCallInputTrackUnmuted = () => {
    if (!this.callInputDiagnosticsActive) return;
    this.reportCallMediaDiagnostic('capture-track-unmuted', {
      elapsedMs: this.callInputDiagnosticElapsedMs(),
      ...this.callInputTrackState(),
    });
  };

  private readonly onCallRendererUnload = () => {
    this.reportCallMediaDiagnostic('renderer-unload', this.callInputDiagnosticsActive
      ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
      : {});
  };

  private callInputTrackState(): { trackEnabled?: boolean; trackMuted?: boolean } {
    const track = this.inputStream.getAudioTracks()[0];
    return track ? { trackEnabled: track.enabled, trackMuted: track.muted } : {};
  }

  private callInputDiagnosticElapsedMs(): number {
    return Math.max(0, Math.min(60_000, Math.round(Date.now() - this.callInputDiagnosticsStartedAt)));
  }

  private reportCallMediaDiagnostic(
    stage: CallMediaDiagnosticStage,
    details: { elapsedMs?: number; trackEnabled?: boolean; trackMuted?: boolean } = {},
  ): void {
    if (this.destroyed || this.mediaRoute.input.kind !== 'call' || !this.sessionHandle) return;
    void fetch('/api/voice/realtime/call-media-diagnostic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: this.sessionHandle,
        startAttemptId: this.startAttemptId,
        stage,
        ...(typeof details.elapsedMs === 'number' ? { elapsedMs: details.elapsedMs } : {}),
        ...(typeof details.trackEnabled === 'boolean' ? { trackEnabled: details.trackEnabled } : {}),
        ...(typeof details.trackMuted === 'boolean' ? { trackMuted: details.trackMuted } : {}),
      }),
      keepalive: true,
    }).catch(() => {});
  }

  private beginCallInputDiagnostics(): void {
    if (
      this.destroyed
      || this.mediaRoute.input.kind !== 'call'
      || !this.hasConnected
      || this.inputMuted
      || this.callInputDiagnosticsActive
    ) return;
    this.callInputDiagnosticsActive = true;
    this.callInputDiagnosticsStartedAt = Date.now();
    this.callInputRtpObserved = false;
    this.callInputEnergyObserved = false;
    this.callInputOutboundStatsRead = false;
    this.callInputEnergyStatsRead = false;
    this.callInputEnergyBaseline = null;
    this.reportCallMediaDiagnostic('capture-enabled', {
      elapsedMs: 0,
      ...this.callInputTrackState(),
    });
    for (const delayMs of CALL_INPUT_DIAGNOSTIC_SAMPLE_DELAYS_MS) {
      const timer = window.setTimeout(() => {
        this.callInputDiagnosticTimers.delete(timer);
        void this.sampleCallInputDiagnostics(delayMs === CALL_INPUT_DIAGNOSTIC_FINAL_SAMPLE_DELAY_MS);
      }, delayMs);
      this.callInputDiagnosticTimers.add(timer);
    }
  }

  private stopCallInputDiagnostics(): void {
    for (const timer of this.callInputDiagnosticTimers) window.clearTimeout(timer);
    this.callInputDiagnosticTimers.clear();
    this.callInputDiagnosticsActive = false;
  }

  private callOutputDiagnosticElapsedMs(): number {
    return Math.max(0, Math.min(60_000, Math.round(Date.now() - this.callOutputDiagnosticsStartedAt)));
  }

  private beginCallOutputDiagnostics(): void {
    if (
      this.destroyed
      || !usesWindowsCallOutputDiagnostics(this.mediaRoute)
      || !this.hasConnected
      || this.outputMuted
      || this.callOutputDiagnosticsActive
      || this.callOutputEnergyObserved
    ) return;
    this.callOutputDiagnosticsActive = true;
    this.callOutputDiagnosticsStartedAt = Date.now();
    for (const delayMs of CALL_OUTPUT_DIAGNOSTIC_SAMPLE_DELAYS_MS) {
      const timer = window.setTimeout(() => {
        this.callOutputDiagnosticTimers.delete(timer);
        void this.sampleCallOutputDiagnostics(delayMs === CALL_OUTPUT_DIAGNOSTIC_FINAL_SAMPLE_DELAY_MS);
      }, delayMs);
      this.callOutputDiagnosticTimers.add(timer);
    }
  }

  private stopCallOutputDiagnostics(): void {
    for (const timer of this.callOutputDiagnosticTimers) window.clearTimeout(timer);
    this.callOutputDiagnosticTimers.clear();
    this.callOutputDiagnosticsActive = false;
  }

  private recordCallOutputObservation(
    snapshot: Pick<CallMediaStatsSnapshot, 'inboundPacketsReceived' | 'outputTotalAudioEnergy' | 'outputAudioLevel'>,
    finalSample: boolean,
    elapsedMs: number,
  ): void {
    if (!usesWindowsCallOutputDiagnostics(this.mediaRoute)) return;
    const outputObservation = observeCallOutputAudio(snapshot, {
      rtpObserved: this.callOutputRtpObserved,
      energyObserved: this.callOutputEnergyObserved,
      energyStatsRead: this.callOutputEnergyStatsRead,
      energyBaseline: this.callOutputEnergyBaseline,
    }, finalSample);
    this.callOutputRtpObserved = outputObservation.state.rtpObserved;
    this.callOutputEnergyObserved = outputObservation.state.energyObserved;
    this.callOutputEnergyStatsRead = outputObservation.state.energyStatsRead;
    this.callOutputEnergyBaseline = outputObservation.state.energyBaseline;
    for (const stage of outputObservation.stages) {
      this.reportCallMediaDiagnostic(stage, { elapsedMs });
      if (stage === 'model-output-energy') {
        this.stopCallOutputDiagnostics();
        this.handlers.onOutputAudioEnergyObserved?.();
      }
    }
  }

  private async sampleCallOutputDiagnostics(finalSample: boolean): Promise<void> {
    if (
      this.destroyed
      || !this.callOutputDiagnosticsActive
      || !usesWindowsCallOutputDiagnostics(this.mediaRoute)
      || this.outputMuted
    ) return;
    let snapshot: CallMediaStatsSnapshot = {
      outboundPacketsSent: null,
      captureTotalAudioEnergy: null,
      captureAudioLevel: null,
      inboundPacketsReceived: null,
      outputTotalAudioEnergy: null,
      outputAudioLevel: null,
    };
    try {
      const stats = await this.peerConnection.getStats();
      if (this.destroyed || !this.callOutputDiagnosticsActive || this.outputMuted) return;
      snapshot = readCallMediaStats(stats.values());
    } catch {
      // The bounded final sample records unavailable stats without weakening
      // the supervisor's independent fail-closed media-leg watchdog.
    }
    this.recordCallOutputObservation(snapshot, finalSample, this.callOutputDiagnosticElapsedMs());
    if (finalSample) this.stopCallOutputDiagnostics();
  }

  private async sampleCallInputDiagnostics(finalSample: boolean): Promise<void> {
    if (
      this.destroyed
      || !this.callInputDiagnosticsActive
      || this.mediaRoute.input.kind !== 'call'
      || this.inputMuted
    ) return;
    this.reportCallMediaDiagnostic('input-stats-sample', {
      elapsedMs: this.callInputDiagnosticElapsedMs(),
    });
    let snapshot: CallMediaStatsSnapshot = {
      outboundPacketsSent: null,
      captureTotalAudioEnergy: null,
      captureAudioLevel: null,
      inboundPacketsReceived: null,
      outputTotalAudioEnergy: null,
      outputAudioLevel: null,
    };
    try {
      const stats = await this.peerConnection.getStats();
      if (this.destroyed || !this.callInputDiagnosticsActive || this.inputMuted) return;
      snapshot = readCallMediaStats(stats.values());
    } catch {
      // The final sample records an unavailable stats surface instead of
      // inventing a missing packet or silent-capture conclusion.
    }

    if (snapshot.outboundPacketsSent !== null) {
      this.callInputOutboundStatsRead = true;
      if (snapshot.outboundPacketsSent > 0 && !this.callInputRtpObserved) {
        this.callInputRtpObserved = true;
        this.reportCallMediaDiagnostic('webrtc-outbound-audio', {
          elapsedMs: this.callInputDiagnosticElapsedMs(),
        });
      }
    }

    if (snapshot.captureTotalAudioEnergy !== null || snapshot.captureAudioLevel !== null) {
      this.callInputEnergyStatsRead = true;
      const energyMoved = snapshot.captureTotalAudioEnergy !== null
        && this.callInputEnergyBaseline !== null
        && snapshot.captureTotalAudioEnergy > this.callInputEnergyBaseline + CALL_INPUT_ENERGY_EPSILON;
      if (snapshot.captureTotalAudioEnergy !== null && this.callInputEnergyBaseline === null) {
        this.callInputEnergyBaseline = snapshot.captureTotalAudioEnergy;
      }
      if (
        !this.callInputEnergyObserved
        && (energyMoved || (snapshot.captureAudioLevel !== null && snapshot.captureAudioLevel > CALL_INPUT_AUDIO_LEVEL_EPSILON))
      ) {
        this.callInputEnergyObserved = true;
        this.reportCallMediaDiagnostic('capture-audio-energy', {
          elapsedMs: this.callInputDiagnosticElapsedMs(),
        });
      }
    }

    this.recordCallOutputObservation(snapshot, finalSample, this.callInputDiagnosticElapsedMs());

    if (!finalSample || this.destroyed || !this.callInputDiagnosticsActive || this.inputMuted) return;
    if (!this.callInputOutboundStatsRead) {
      this.reportCallMediaDiagnostic('webrtc-outbound-stats-unavailable', {
        elapsedMs: this.callInputDiagnosticElapsedMs(),
      });
    } else if (!this.callInputRtpObserved) {
      this.reportCallMediaDiagnostic('webrtc-outbound-audio-missing', {
        elapsedMs: this.callInputDiagnosticElapsedMs(),
      });
    }
    if (!this.callInputEnergyStatsRead) {
      this.reportCallMediaDiagnostic('capture-energy-stats-unavailable', {
        elapsedMs: this.callInputDiagnosticElapsedMs(),
      });
    } else if (!this.callInputEnergyObserved) {
      this.reportCallMediaDiagnostic('capture-audio-energy-missing', {
        elapsedMs: this.callInputDiagnosticElapsedMs(),
      });
    }
  }

  cloneInputStream(): MediaStream {
    if (this.destroyed) throw new Error('Codex realtime voice was closed');
    return new MediaStream(this.inputStream.getAudioTracks().map((track) => track.clone()));
  }

  setOutputMuted(muted: boolean): void {
    const wasMuted = this.outputMuted;
    this.outputMuted = muted;
    if (this.mediaRoute.output.kind === 'call-sink') {
      // `attachRemoteOutput` selects the exact AI Voice sink before attaching
      // a track. It is safe to update the element's mute only after that; no
      // branch writes a call stream to Chromium's default output.
      this.audio.muted = muted;
      this.primeCallSinkPlayback();
      if (wasMuted && !muted) this.reportCallMediaDiagnostic('output-unmuted');
      if (muted) this.stopCallOutputDiagnostics();
      else this.beginCallOutputDiagnostics();
      return;
    }
    this.applyOrdinaryOutputMute();
  }

  private get effectiveOutputMuted(): boolean {
    // Native WebRTC media and text/delegation events have independent timing.
    // Muting a speculative preamble then reopening on a result cuts words and
    // can leak only its tail. Keep complete native speech; generation policy
    // owns verbosity. Only explicit user Deaf controls ordinary audio mute.
    return this.outputMuted;
  }

  private applyOrdinaryOutputMute(): void {
    const muted = this.effectiveOutputMuted;
    if (this.cinematicFilterOwnsOutput && this.cinematicFilter) {
      // The element remains muted but attached so it continues pumping the
      // remote stream; the graph's master gain is the audible mute control.
      this.audio.muted = true;
      this.cinematicFilter.setOutputMuted(muted);
    } else if (this.voiceFilter === 'cinematic' && this.cinematicFilter) {
      // A caller may reapply its initial `false` mute state while the graph is
      // still attaching. Keep raw output sealed until an explicit fallback.
      this.audio.muted = true;
    } else {
      this.audio.muted = muted;
    }
    if (!muted && this.audio.srcObject) void this.audio.play().catch(() => {});
  }

  /** The mixed call audio, available once this client is destroyed. */
  callRecording(): Promise<Blob | null> {
    return this.callRecorder?.audio ?? Promise.resolve(null);
  }

  /**
   * Ask the server-owned business-call session to begin its first response.
   * The request is bound to this client's one-use start generation; no prompt
   * text or user-controlled opening can cross the renderer boundary.
   */
  async requestBusinessCallOpening(): Promise<void> {
    if (this.destroyed) throw new Error('Codex realtime voice was closed');
    if (this.mediaRoute.input.kind !== 'call') {
      throw new Error('Business-call opening requires the sealed call route.');
    }
    if (this.businessCallOpeningRequested) return;
    this.businessCallOpeningRequested = true;
    // Recording starts with the greeting that announces it, never while ringing.
    if (this.recordCall && this.remoteOutputStream) {
      this.callRecorder = startCallRecorder([this.inputStream, this.remoteOutputStream]);
    }
    this.reportCallMediaDiagnostic('opening-response-requested');
    const response = await fetch('/api/voice/realtime/business-call-opening', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionHandle, startAttemptId: this.startAttemptId }),
      keepalive: true,
    }).catch((error) => {
      this.reportCallMediaDiagnostic('opening-response-failed');
      throw error;
    });
    if (!response.ok) {
      this.reportCallMediaDiagnostic('opening-response-failed');
      throw new Error(messageOf(await response.json().catch(() => ({})), 'Could not start the business-call opening'));
    }
  }

  /** Toggle the native-node A/B path without reconnecting or rebuilding it. */
  setVoiceFilter(voiceFilter: VoiceFilterPreset): void {
    if (this.destroyed) return;
    if (this.mediaRoute.output.kind === 'call-sink') {
      // Web Audio's graph ends at the renderer's default output. It is never
      // valid for Phone/FaceTime routing, so call media has no DSP fallback.
      this.voiceFilter = 'off';
      this.reportVoiceFilterState('off');
      return;
    }
    this.voiceFilter = voiceFilter === 'voice-conversion' ? 'cinematic' : voiceFilter;

    if (voiceFilter === 'off') {
      this.outputTransition += 1;
      this.cinematicContextFallback = false;
      if (this.cinematicFilterOwnsOutput && this.cinematicFilter) {
        // Once Web Audio owns output, `off` uses its true raw bypass branch so
        // mid-sentence A/B remains click-free and the graph is not rebuilt.
        this.cinematicFilter.setEnabled(false);
        // A remote-track replacement may be attaching a freshly master-muted
        // graph at the same moment. Reapply the current audible mute state so
        // a rapid A/B cannot strand that new bypass graph in silence.
        this.cinematicFilter.setOutputMuted(this.effectiveOutputMuted);
      } else {
        this.restoreElementOutput();
      }
      this.reportVoiceFilterState('off');
      return;
    }

    if (this.cinematicFilterOwnsOutput && this.cinematicFilter) {
      this.cinematicFilter.setEnabled(true);
      this.cinematicFilter.setOutputMuted(this.effectiveOutputMuted);
      this.reportVoiceFilterState('active');
      return;
    }

    let filter = this.cinematicFilter;
    if (!filter) {
      try {
        // Prefer the already-unlocked outer context. Older callers should call
        // this from the Settings gesture; any resume failure still falls back
        // to the element without disrupting the call.
        filter = CinematicFilter.prepare({
          enabled: true,
          ...(this.options.audioContext && this.options.audioContext.state !== 'closed'
            ? { audioContext: this.options.audioContext }
            : {}),
        });
        this.cinematicFilter = filter;
        this.bindCinematicFilter(filter);
      } catch {
        this.restoreElementOutput();
        this.reportVoiceFilterState('fallback');
        return;
      }
    }
    filter.setEnabled(true);
    this.reportVoiceFilterState('starting');
    if (this.remoteOutputStream) {
      // Preserve the muted pumping element during the hot A/B handoff too.
      // A failed graph will explicitly restore raw output below.
      this.audio.muted = true;
      this.beginCinematicActivation(filter, this.remoteOutputStream);
    }
  }

  /** Stable non-secret receipt key for this call's archived speech rows. */
  get historyCallId(): string { return this.startAttemptId; }

  /** Append one conversation item (e.g. an onboarding opening) to this call. */
  async appendText(role: 'user' | 'developer', text: string): Promise<void> {
    if (this.destroyed) throw new Error('Codex realtime voice was closed');
    const response = await fetch('/api/voice/realtime/append', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionHandle, mode: 'text', role, text }),
    });
    if (!response.ok) {
      throw new Error(messageOf(await response.json().catch(() => ({})), 'Could not append to realtime voice'));
    }
  }

  async announceApproval(locale: 'en'): Promise<void> {
    if (this.destroyed) throw new Error('Codex realtime voice was closed');
    const response = await fetch('/api/voice/realtime/append', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionHandle, mode: 'notice', notice: 'approval', locale }),
    });
    if (!response.ok) {
      throw new Error(messageOf(await response.json().catch(() => ({})), 'Could not speak the realtime voice prompt'));
    }
  }

  /** Puts a request to the voice as if the user had said it, once the call is up. */
  async askAloud(text: string): Promise<void> {
    for (let attempt = 0; attempt < 100 && !this.destroyed && !this.hasConnected; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (this.destroyed || !this.hasConnected) return;
    const response = await fetch('/api/voice/realtime/append', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionHandle, mode: 'text', role: 'user', text }),
      signal: this.eventsAbort.signal,
    });
    if (!response.ok) throw new Error(messageOf(await response.json().catch(() => ({})), 'Could not reach the realtime voice'));
  }

  async announceRecovery(locale: 'en'): Promise<void> {
    if (this.destroyed || this.outputMuted || this.mediaRoute.input.kind === 'call' || this.turnHealth?.hasUserInput) return;
    // Seal the capture path while the fixed host notice plays, so its echo
    // cannot become a new user request. This overlay never changes user Mute.
    this.recoveryInputGuard = true;
    this.applyInputMuteState();
    this.handlers.onRecoveryNoticeActive?.(true);
    try {
      for (let attempt = 0; attempt < 50 && !this.destroyed && !this.hasConnected; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (this.destroyed || !this.hasConnected || this.turnHealth?.hasUserInput) return;
      const response = await fetch('/api/voice/realtime/append', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: this.sessionHandle, mode: 'notice', notice: 'recovery', locale }),
        signal: this.eventsAbort.signal,
      });
      if (!response.ok) return;
      // appendSpeech acceptance is not playout completion. The short fixed
      // phrase gets a bounded tail; Stop resolves this wait immediately.
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          this.eventsAbort.signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, 7_000);
        this.eventsAbort.signal.addEventListener('abort', finish, { once: true });
        if (this.eventsAbort.signal.aborted) finish();
      });
    } finally {
      this.recoveryInputGuard = false;
      if (!this.destroyed) {
        this.applyInputMuteState();
        this.handlers.onRecoveryNoticeActive?.(false);
      }
    }
  }

  /**
   * `keepExecutorTurn` ends the call without stopping a task it already
   * delegated to the conversation's session (used when the user navigates away).
   */
  destroy({ keepExecutorTurn = false }: { keepExecutorTurn?: boolean } = {}): Promise<void> {
    if (this.destroyPromise) return this.destroyPromise;
    this.reportCallMediaDiagnostic('renderer-destroy', this.callInputDiagnosticsActive
      ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
      : {});
    this.destroyed = true;
    this.callRecorder?.stop();
    this.destroyPromise = this.destroyNow(keepExecutorTurn);
    return this.destroyPromise;
  }

  private async destroyNow(keepExecutorTurn: boolean): Promise<void> {
    // A call route must be silent in both directions before WebRTC or DOM
    // teardown. Never rely on a late peer close to mute it.
    this.turnHealth?.stop();
    this.stopCallInputDiagnostics();
    this.stopCallOutputDiagnostics();
    this.unbindCallInputTrackDiagnostics();
    this.setInputMuted(true);
    this.setOutputMuted(true);
    this.outputTransition += 1;
    const filter = this.cinematicFilter;
    this.cinematicFilter = null;
    this.cinematicFilterOwnsOutput = false;
    this.cinematicContextFallback = false;
    this.remoteOutputStream = null;
    const filterShutdown = filter?.destroy().catch(() => {});
    navigator.mediaDevices.removeEventListener('devicechange', this.onDeviceChange);
    this.eventsAbort.abort();
    try { this.channel.close(); } catch { /* channel already closed */ }
    try { this.peerConnection.close(); } catch { /* peer already closed */ }
    for (const track of this.inputStream.getTracks()) track.stop();
    for (const track of this.pendingInputTracks) track.stop();
    this.pendingInputTracks.clear();
    this.audio.muted = true;
    this.audio.pause();
    this.audio.srcObject = null;
    this.audio.remove();
    const stopAbort = new AbortController();
    const stopTimer = window.setTimeout(() => stopAbort.abort(), STOP_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch('/api/voice/realtime/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionHandle,
          startAttemptId: this.startAttemptId,
          ...(keepExecutorTurn ? { keepExecutorTurn: true } : {}),
        }),
        keepalive: true,
        signal: stopAbort.signal,
      });
      const payload = await response.json().catch(() => ({})) as {
        threadId?: unknown;
        slug?: unknown;
        cwd?: unknown;
      };
      if (
        response.ok
        && typeof payload.threadId === 'string'
        && payload.threadId
        && typeof payload.slug === 'string'
        && payload.slug
        && typeof payload.cwd === 'string'
        && payload.cwd
        && payload.threadId !== this.options.sessionId
      ) {
        this.handlers.onThreadStarted?.({
          provider: this.options.provider ?? 'codex',
          threadId: payload.threadId,
          slug: payload.slug,
          cwd: payload.cwd,
        });
      }
    } catch {
      // Server teardown is idempotent and the process-side idle sweep remains
      // the backstop if this navigation/unload request cannot be delivered.
    } finally {
      window.clearTimeout(stopTimer);
    }
    await filterShutdown;
  }

  private installPeerHandlers(): void {
    this.channel.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      if (this.mediaRoute.input.kind !== 'call' && this.diagnosticSeq < 1024) {
        try {
          const diagnostic = realtimeResponseDiagnostic(JSON.parse(event.data), this.diagnosticSeq + 1);
          if (diagnostic && (REALTIME_DIAGNOSTIC_EDGES.has(diagnostic.stage)
            || (!this.diagnosticTypes.has(diagnostic.stage) && this.diagnosticTypes.size < 64))) {
            this.diagnosticSeq += 1;
            this.diagnosticTypes.add(diagnostic.stage);
            const measuredDiagnostic = { ...diagnostic,
              elapsedMs: Math.round(performance.now() - this.diagnosticStartedAt),
              outputMuted: this.effectiveOutputMuted,
              gateMuted: false,
              userDeaf: this.outputMuted,
              filterOwnsOutput: this.cinematicFilterOwnsOutput,
              playbackMs: Math.max(0, Math.round(this.audio.currentTime * 1000)),
            };
            const stats = diagnostic.role === 'assistant' && diagnostic.stage.startsWith('turn.')
              ? this.peerConnection.getStats().then(report => readCallMediaStats(report.values()).outputTotalAudioEnergy).catch(() => null)
              : Promise.resolve(null);
            void stats.then(outputAudioEnergy => fetch('/api/voice/realtime/response-diagnostic', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId: this.sessionHandle,
                diagnostic: { ...measuredDiagnostic,
                  ...(outputAudioEnergy === null ? {} : { outputAudioEnergy }),
                },
              }),
            })).catch(() => {});
          }
        } catch { /* Raw data-channel events may not be JSON. */ }
      }
      try { this.turnHealth?.onRealtimeEvent(JSON.parse(event.data), true); } catch {}
      this.handlers.onRealtimeEvent(event.data);
    };
    this.channel.onclose = () => {
      this.reportCallMediaDiagnostic('data-channel-closed');
      this.handleConnectionFailure();
    };
    this.channel.onerror = () => {
      this.reportCallMediaDiagnostic('data-channel-error');
      this.handleConnectionFailure();
    };
    this.peerConnection.ontrack = (event) => {
      if (event.track.kind !== 'audio') return;
      // Some WebRTC renegotiations reuse the MediaStream object while replacing
      // its audio track. Build a one-track stream per event so both the audio
      // element and CinematicFilter reliably follow the newest remote track.
      const stream = new MediaStream([event.track]);
      this.remoteOutputStream = stream;
      void attachRemoteOutput(this.mediaRoute, this.audio, stream).then(() => {
        if (this.destroyed || stream !== this.remoteOutputStream) return;
        this.reportCallMediaDiagnostic('remote-track-attached');
        if (this.mediaRoute.output.kind === 'call-sink') {
          // `attachRemoteOutput` has selected Cortex AI Voice before assigning
          // srcObject. Start the media element while that exact route is still
          // muted, so Chromium has already accepted the remote stream before
          // the host-bound callee-speech acknowledgement releases it. Waiting
          // to call play() until the acknowledgement can leave an otherwise
          // valid call silent behind an expired autoplay/user-gesture window.
          this.audio.muted = this.outputMuted;
          this.primeCallSinkPlayback();
          return;
        }
        const cinematicPending = this.voiceFilter === 'cinematic' && !!this.cinematicFilter;
        // Off can still be a graph-owned true raw bypass after an in-call A/B.
        // That graph must follow a replacement WebRTC track too, otherwise its
        // muted element changes streams while the audible bypass stays on a dead
        // old one.
        const graphOwnsRawBypass = this.cinematicFilterOwnsOutput && !!this.cinematicFilter;
        // Keep consuming the remote stream through the muted element, but never
        // leak its raw first phrase while the DSP graph claims audible output.
        // The explicit fallback path restores the element if graph setup fails.
        if (!this.cinematicFilterOwnsOutput) this.audio.muted = cinematicPending || this.effectiveOutputMuted;
        void this.audio.play().catch(() => {});
        if ((cinematicPending || graphOwnsRawBypass) && this.cinematicFilter) {
          this.beginCinematicActivation(this.cinematicFilter, stream);
        }
      }).catch(() => {
        this.reportCallMediaDiagnostic('call-sink-attach-failed');
        this.failClosedMediaRoute();
      });
    };
    this.peerConnection.onconnectionstatechange = () => {
      if (this.peerConnection.connectionState === 'connected' && !this.hasConnected) {
        this.hasConnected = true;
        this.reportCallMediaDiagnostic('peer-connected');
        this.handlers.onConnected();
        if (this.recoveryInputGuard) this.handlers.onRecoveryNoticeActive?.(true);
        this.beginCallInputDiagnostics();
        this.beginCallOutputDiagnostics();
      } else if (this.peerConnection.connectionState === 'disconnected') {
        this.reportCallMediaDiagnostic('peer-disconnected', this.callInputDiagnosticsActive
          ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
          : {});
      } else if (this.peerConnection.connectionState === 'failed') {
        this.reportCallMediaDiagnostic('peer-failed', this.callInputDiagnosticsActive
          ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
          : {});
        this.handleConnectionFailure();
      }
    };
  }

  private notifyRecovery(reason: VoiceTurnStall): void {
    if (this.destroyed || this.recoveryNotified) return;
    this.recoveryNotified = true;
    if (this.handlers.onRecoveryNeeded) this.handlers.onRecoveryNeeded(reason);
    else this.handlers.onEvent({ type: 'error', code: reason,
      error: 'The voice turn did not finish. Restart voice and repeat your question; work already handed off is preserved.' });
  }

  private handleConnectionFailure(): void {
    if (this.destroyed) return;
    this.handlers.onConnectionFailed();
  }

  private beginCinematicActivation(filter: CinematicFilter, stream: MediaStream): void {
    const transition = ++this.outputTransition;
    void this.activateCinematicOutput(filter, stream, transition);
  }

  private async activateCinematicOutput(
    filter: CinematicFilter,
    stream: MediaStream,
    transition: number,
  ): Promise<void> {
    try {
      const attached = await filter.attach(stream);
      if (
        !attached
        || this.destroyed
        || transition !== this.outputTransition
        || filter !== this.cinematicFilter
        || stream !== this.remoteOutputStream
        || (this.voiceFilter !== 'cinematic' && !this.cinematicFilterOwnsOutput)
      ) return;
      if (!filter.isContextRunning()) {
        this.cinematicContextFallback = true;
        this.restoreElementOutput();
        this.reportVoiceFilterState('fallback');
        void filter.resume().catch(() => {});
        return;
      }

      filter.setEnabled(this.voiceFilter === 'cinematic');
      // attach() leaves the graph master-muted. Silence the pumping element
      // first, then fade Web Audio to the current mute state: never double-play.
      this.audio.muted = true;
      this.cinematicFilterOwnsOutput = true;
      this.cinematicContextFallback = false;
      filter.setOutputMuted(this.effectiveOutputMuted);
      this.reportVoiceFilterState(this.voiceFilter === 'cinematic' ? 'active' : 'off');
      if (this.audio.srcObject) void this.audio.play().catch(() => {});
    } catch {
      const failedCurrentTransition = filter === this.cinematicFilter
        && transition === this.outputTransition
        && stream === this.remoteOutputStream;
      if (!failedCurrentTransition) return;
      this.cinematicFilter = null;
      this.cinematicFilterOwnsOutput = false;
      this.cinematicContextFallback = false;
      await filter.destroy().catch(() => {});
      if (!this.destroyed) {
        this.restoreElementOutput();
        this.reportVoiceFilterState('fallback');
      }
    }
  }

  private restoreElementOutput(): void {
    if (this.mediaRoute.output.kind === 'call-sink') {
      this.audio.muted = this.outputMuted;
      this.primeCallSinkPlayback();
      return;
    }
    this.cinematicFilterOwnsOutput = false;
    this.audio.muted = this.effectiveOutputMuted;
    if (!this.effectiveOutputMuted && this.audio.srcObject) void this.audio.play().catch(() => {});
  }

  /**
   * Pump a sealed call stream while its element remains muted. Muting is the
   * disclosure/privacy gate; playback is deliberately independent so the
   * later host-authorized unmute cannot be blocked by a stale autoplay window.
   * `setOutputMuted(false)` retries this harmlessly if a track arrives late.
   */
  private primeCallSinkPlayback(): void {
    if (!this.audio.srcObject) return;
    void this.audio.play().catch(() => {});
  }

  private bindCinematicFilter(filter: CinematicFilter): void {
    filter.setContextStateHandler((state) => {
      if (this.destroyed || filter !== this.cinematicFilter) return;
      if (state === 'running') {
        if (
          this.cinematicContextFallback
          && this.voiceFilter === 'cinematic'
          && this.remoteOutputStream
        ) {
          this.cinematicContextFallback = false;
          this.beginCinematicActivation(filter, this.remoteOutputStream);
        }
        return;
      }

      // Chromium can suspend/interrupt a previously running context after sleep
      // or an output-device transition. Mute the graph first and immediately
      // restore the still-attached element so a connected call never goes
      // silently deaf. A successful resume hands ownership back through the
      // ordinary guarded activation path.
      if (this.cinematicFilterOwnsOutput) {
        this.outputTransition += 1;
        filter.setOutputMuted(true);
        this.cinematicContextFallback = true;
        this.restoreElementOutput();
        this.reportVoiceFilterState(this.voiceFilter === 'cinematic' ? 'fallback' : 'off');
      }
      if (state !== 'closed') void filter.resume().catch(() => {});
    });
  }

  private reportVoiceFilterState(state: RealtimeVoiceFilterState): void {
    this.handlers.onVoiceFilterState?.(state);
  }

  private failClosedMediaRoute(): void {
    if (this.destroyed || this.mediaRoute.input.kind !== 'call' || this.mediaRouteFailed) return;
    this.mediaRouteFailed = true;
    this.reportCallMediaDiagnostic('call-media-route-failed', this.callInputDiagnosticsActive
      ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
      : {});
    // No default-device fallback is valid for call media. Preserve the user's
    // privacy boundary by muting both directions and let the owner tear down.
    this.setInputMuted(true);
    this.setOutputMuted(true);
    this.handleConnectionFailure();
  }

  private readonly onDeviceChange = () => {
    if (this.mediaRoute.input.kind === 'call') {
      // A device topology change invalidates the exact-label proof. Do not
      // re-enumerate or reacquire an input: stale media must fail closed.
      this.reportCallMediaDiagnostic('call-devicechange', this.callInputDiagnosticsActive
        ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
        : {});
      this.failClosedMediaRoute();
      return;
    }
    this.deviceChangeChain = this.deviceChangeChain
      .then(async () => {
        if (this.destroyed) return;
        const track = this.inputStream.getAudioTracks()[0];
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (this.destroyed) return;
        const state = track ? { ...track.getSettings(), readyState: track.readyState, muted: track.muted } : null;
        if (shouldReplaceMicrophoneForDeviceChange(state, devices, this.options.deviceId)) await this.replaceInputStream();
      })
      .catch(() => {
        // Device notifications are noisy (headsets often emit several). Keep
        // the existing live track if a replacement permission/device probe fails.
      });
  };

  private async replaceInputStream(): Promise<void> {
    if (this.destroyed) return;
    let replacement: MediaStream;
    try {
      replacement = await captureReplacementInputStream(this.mediaRoute);
    } catch (error) {
      this.failClosedMediaRoute();
      throw error;
    }
    if (this.destroyed) {
      for (const track of replacement.getTracks()) track.stop();
      return;
    }
    const replacementTrack = replacement.getAudioTracks()[0];
    if (!replacementTrack) {
      for (const track of replacement.getTracks()) track.stop();
      throw new Error('Replacement microphone did not provide an audio track.');
    }
    const previousStream = this.inputStream;
    const previousTracks = new Set(previousStream.getTracks());
    const stopNewTracks = () => {
      for (const track of replacement.getTracks()) if (!previousTracks.has(track)) track.stop();
    };
    if (replacementTrack.readyState !== 'live') {
      stopNewTracks();
      throw new Error('Replacement microphone ended before it was ready.');
    }
    // Some capture wrappers return a cached stream or a new wrapper around the
    // same live track. It remains owned by the sender, never by cleanup.
    if (replacementTrack === this.inputSender.track && replacementTrack.readyState === 'live') {
      stopNewTracks();
      this.applyInputMuteState();
      return;
    }
    const nextAudio = replacement.getAudioTracks();
    for (const track of nextAudio) this.pendingInputTracks.add(track);
    // Seal before replaceTrack can begin forwarding, and include pending
    // tracks in subsequent manual Mute changes while the promise is in flight.
    this.applyInputMuteState();
    try {
      await this.inputSender.replaceTrack(replacementTrack);
      if (this.destroyed) { stopNewTracks(); return; }
      this.inputStream = replacement;
      this.applyInputMuteState();
      const retained = new Set(replacement.getTracks());
      for (const track of previousStream.getTracks()) if (!retained.has(track)) track.stop();
    } catch (error) {
      stopNewTracks();
      throw error;
    } finally {
      for (const track of nextAudio) this.pendingInputTracks.delete(track);
    }
  }

  private async readEvents(): Promise<void> {
    let reconnects = 0;
    while (!this.destroyed) {
      try {
        const response = await fetch(
          `/api/voice/realtime/events?sessionId=${encodeURIComponent(this.sessionHandle)}&from=${this.eventCursor}`,
          { signal: this.eventsAbort.signal },
        );
        if (!response.ok || !response.body) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(messageOf(payload, 'Could not read Codex realtime voice events'));
        }
        const closed = await this.consumeEventStream(response.body);
        if (closed || this.destroyed) return;
        reconnects = 0;
      } catch (error) {
        if (this.destroyed || this.eventsAbort.signal.aborted) return;
        reconnects += 1;
        if (reconnects > MAX_EVENT_RECONNECTS) {
          this.handleConnectionFailure();
          return;
        }
      }
      await wait(EVENT_RECONNECT_DELAY_MS, this.eventsAbort.signal);
    }
  }

  private async consumeEventStream(stream: ReadableStream<Uint8Array>): Promise<boolean> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let remainder = '';
    let sawClosed = false;
    try {
      while (!this.destroyed) {
        const { value, done } = await reader.read();
        if (done) break;
        remainder += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = remainder.indexOf('\n')) !== -1) {
          const line = remainder.slice(0, newline);
          remainder = remainder.slice(newline + 1);
          sawClosed = this.handleEventLine(line) || sawClosed;
        }
      }
      remainder += decoder.decode();
      if (remainder.trim()) sawClosed = this.handleEventLine(remainder) || sawClosed;
      return sawClosed;
    } finally {
      reader.releaseLock();
    }
  }

  private handleEventLine(line: string): boolean {
    if (!line.trim()) return false;
    try {
      const event = JSON.parse(line) as { type?: unknown; seq?: unknown; [key: string]: unknown };
      if (!event || typeof event.type !== 'string') return false;
      if (typeof event.seq === 'number' && Number.isSafeInteger(event.seq) && event.seq > this.eventCursor) {
        this.eventCursor = event.seq;
      }
      if (event.type === 'recovery_requested' && isVoiceTurnStall(event.reason)) {
        this.notifyRecovery(event.reason);
        return true;
      }
      if (typeof event.callId === 'string') {
        if (event.type === 'executor_started' || event.type === 'executor_queued') this.executorWorkPending.add(event.callId);
        else if (event.type === 'executor_completed') this.executorWorkPending.delete(event.callId);
      }
      this.turnHealth?.onHostEvent(event);
      const expectedProvider = this.options.provider ?? 'codex';
      if (
        event.type === 'executor_session_started'
        && event.provider === expectedProvider
        && typeof event.sessionId === 'string'
        && event.sessionId
        && typeof event.slug === 'string'
        && event.slug
        && typeof event.cwd === 'string'
        && event.cwd
      ) {
        // Adopt before forwarding the following completion event so transcript
        // refreshes already address the canonical provider session.
        this.handlers.onThreadStarted?.({
          provider: expectedProvider,
          threadId: event.sessionId,
          slug: event.slug,
          cwd: event.cwd,
          ...(typeof event.continuationOf === 'string'
            && event.continuationOf === this.options.sessionId
            ? { continuationOf: event.continuationOf }
            : {}),
        });
      }
      this.handlers.onEvent(event as { type: string; [key: string]: unknown });
      if (event.type === 'closed') {
        // A business-call relay has no valid "event stream ended but leave
        // Phone running" state.  The normal completed-call event above wins
        // first; otherwise use the existing fail-closed, native-verified
        // cleanup path immediately instead of waiting for Phone's monitor.
        if (this.mediaRoute.input.kind === 'call' && !this.destroyed) {
          this.reportCallMediaDiagnostic('realtime-session-closed', this.callInputDiagnosticsActive
            ? { elapsedMs: this.callInputDiagnosticElapsedMs() }
            : {});
          this.handleConnectionFailure();
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}

/** Shared with the Claude voice call client, which uses the same sealed route. */
export { callCaptureConstraints };
