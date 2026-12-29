import type { EngineKind } from '@/lib/engines/types';

// `codex-realtime` is the app-server `thread/realtime/*` speech transport.
// Every local session uses a read-only ephemeral Codex speech thread whose only
// durable-work action is a guarded dynamic-tool handoff to the selected Engine.
// Built-in reads
// remain available and are prohibited/routed by the relay developer policy.
export type VoiceMode = 'native-realtime' | 'stt-tts' | 'codex-realtime';

export const VOICE_MODE_PREFERENCES = ['auto', 'codex-realtime', 'stt-tts'] as const;

export type VoiceModePreference = typeof VOICE_MODE_PREFERENCES[number];

// `auto` keeps the default resilient: a Codex session tries the realtime
// transport first and only uses the local voice path when realtime cannot run.
export const DEFAULT_VOICE_MODE_PREFERENCE: VoiceModePreference = 'auto';

/** Realtime speech is always an ephemeral routing thread. Durable work—even
 * for Codex—is owned by the selected Engine behind cortex_relay.execute_task. */
export function usesNativeRealtimeExecutor(_provider: EngineKind): boolean {
  return false;
}

/** Providers whose first realtime handoff can mint and return a durable thread. */
export function supportsFreshRealtimeVoiceDraft(provider: EngineKind): boolean {
  return provider === 'codex'
    || provider === 'claude'
    || provider === 'antigravity'
    || provider === 'meta'
    || provider === 'grok';
}

export function isFreshRealtimeVoiceDraft(provider: EngineKind, sessionId: string): boolean {
  return supportsFreshRealtimeVoiceDraft(provider) && sessionId.startsWith('draft-voice-');
}

export const VOICE_FILTER_PRESETS = ['off', 'cinematic', 'voice-conversion'] as const;
export type VoiceFilterPreset = typeof VOICE_FILTER_PRESETS[number];

export const VOICE_OUTPUT_RESOLUTION_STATES = [
  'ready', 'active', 'warming-bypass', 'pocket-skip', 'unavailable-bypass',
  'failed-bypass', 'latency-disabled-bypass', 'source-not-qualified-bypass',
  'platform-unsupported-bypass', 'repair-required-bypass', 'realtime-busy-bypass',
  'hosted-busy-bypass',
] as const;
export type VoiceOutputResolutionState = typeof VOICE_OUTPUT_RESOLUTION_STATES[number];

export const VOICE_OUTPUT_RESOLUTION_COPY: Record<VoiceOutputResolutionState, string> = {
  ready: 'Jarvis voice conversion ready',
  active: 'Jarvis voice conversion active',
  'warming-bypass': 'Preparing Jarvis voice — using the original voice',
  'pocket-skip': 'Pocket Jarvis — conversion not needed',
  'unavailable-bypass': 'Jarvis conversion unavailable — using the original voice',
  'failed-bypass': 'Jarvis conversion failed — using the original voice',
  'latency-disabled-bypass': 'Jarvis conversion too slow for realtime — using Cinematic DSP',
  'source-not-qualified-bypass': 'This voice source is not qualified — using the original voice',
  'platform-unsupported-bypass': 'Jarvis conversion is unsupported on this platform',
  'repair-required-bypass': 'Jarvis voice needs repair — using the original voice',
  'realtime-busy-bypass': 'Jarvis conversion is busy — using the original voice',
  'hosted-busy-bypass': 'Jarvis conversion is busy — using the original voice',
};

export interface VoiceOutputResolution {
  requested: VoiceFilterPreset;
  active: 'original' | 'cinematic' | 'voice-conversion';
  state: VoiceOutputResolutionState;
}

export interface VoiceConversionPreflight {
  requested: boolean;
  installed: boolean;
  hostedEligible: boolean;
  realtimeBenchEligible: boolean;
  realtimeMode: 'none' | 'half-duplex' | 'full-duplex';
  sourceVoice?: string;
  sourceVoiceEligible: boolean;
}

// Realtime voice defaults to the Jarvis-style native-node cinematic graph.
// Users can still opt out per session when they prefer the original voice.
export const DEFAULT_VOICE_FILTER_PRESET: VoiceFilterPreset = 'cinematic';

export type VoiceSttProvider =
  | 'provider-native'
  | 'apple-speech'
  | 'faster-whisper'
  | 'codex'
  | 'local-whisper';

export type VoiceTtsProvider =
  | 'none'
  | 'gpt-4o-mini-tts'
  | 'pcm'
  | 'provider-native'
  | 'elevenlabs'
  | 'system-say';

export type VoiceTtsRuntimeState = 'ready' | 'warming' | 'unavailable';

export interface VoiceCapability {
  engine: EngineKind;
  mode: VoiceMode;
  stt: VoiceSttProvider;
  tts: VoiceTtsProvider;
  // Distinguishes a cold-but-starting local voice from a failed runtime. The
  // renderer keeps Whisper usable in both cases while reporting the real state.
  ttsState: VoiceTtsRuntimeState;
  // Duplex is only true while PCM playback is available and observable by the
  // same WebAudio context as the capture graph.
  duplex: boolean;
  reason: string;
  voiceOutput: VoiceOutputResolution;
  voiceConversion: VoiceConversionPreflight;
  // A new Codex or Claude draft without a selected project receives the same
  // app-managed cwd as its first typed turn. Existing sessions use their
  // provider-owned cwd while a throwaway Codex relay hosts only speech.
  workingDirectory?: string;
  /**
   * Codex realtime verdict for this request. `ineligible` with
   * `realtimeReason: 'codex_not_signed_in'` is what lets the renderer offer
   * "Sign in with Codex" or "Download offline voice" (VoiceModelGate).
   */
  realtime?: 'eligible' | 'ineligible' | 'unknown';
  realtimeReason?: 'codex_not_signed_in' | 'no_realtime_voices' | 'not_requested';
  /** State of the offline Pocket voice model + runtime on this machine. */
  localVoice?: VoiceLocalVoiceState;
}

export type VoiceLocalVoiceState = 'ready' | 'missing' | 'downloading' | 'unsupported' | 'error';

/**
 * A managed local Pocket daemon can be warming even though the capability route
 * cannot honestly advertise PCM as ready yet. Keep a voice turn eligible for
 * one bounded local request in that state: the TTS route shares the daemon and
 * waits briefly for it to finish loading. Unavailable runtimes stay silent.
 */
export function playbackProviderForVoiceCapability(
  capability: Pick<VoiceCapability, 'tts' | 'ttsState'> | null | undefined,
): VoiceTtsProvider {
  if (!capability || capability.tts === 'none') {
    return capability?.ttsState === 'warming' ? 'pcm' : 'none';
  }
  return capability.tts;
}

export type VoiceBridgeState = 'warming' | 'ready' | 'installing' | 'unavailable' | 'stopped';
export type VoiceSttEngine = 'mlx' | 'whisper';
export type VoiceInstallStage = 'preparing_runtime' | 'runtime_download' | 'runtime_extract' | 'runtime_ready' | 'package' | 'package_repair' | 'model' | 'verifying' | 'complete' | 'fallback';

// These are deliberately stage updates rather than package-manager logs or
// download details. The trusted renderer gets enough information to show a
// useful install progress bar without exposing subprocess output.
export interface VoiceInstallProgress {
  stage: VoiceInstallStage;
  engine?: VoiceSttEngine;
  model?: string | null;
  receivedBytes?: number;
  totalBytes?: number;
}

export type VoiceTtsInstallStage = 'runtime_prepare' | 'package' | 'runtime_download' | 'runtime_extract' | 'runtime_ready' | 'model_download' | 'model_verify' | 'profile_verify' | 'ready';
export interface VoiceTtsInstallProgress {
  stage: VoiceTtsInstallStage;
  component: 'tts';
  receivedBytes?: number;
  totalBytes?: number;
}

// The bridge exposes a short, stable category rather than asking the renderer
// to infer recovery steps from a subprocess exit code or English text.
export type VoiceDaemonErrorCode =
  | 'mlx_not_installed'
  | 'mlx_unsupported'
  | 'whisper_not_installed'
  | 'model_missing'
  | 'model_load_failed'
  | 'startup_failed'
  | 'python_missing'
  | 'launch_failed'
  | 'install_failed'
  | 'daemon_exited';

export interface VoiceBridgeStatus {
  state?: VoiceBridgeState;
  progress?: VoiceInstallProgress;
  engine?: VoiceSttEngine;
  model?: string | null;
  warm?: boolean;
  error?: string;
  code?: VoiceDaemonErrorCode;
  installCommand?: string;
}

export type VoiceConversationState =
  | 'idle'
  | 'arming'
  | 'armed'
  | 'capturing'
  | 'finalizing'
  | 'thinking'
  | 'speaking'
  | 'awaiting_approval'
  | 'error';

export const VOICE_NARRATION_VERBOSITIES = ['off', 'minimal', 'normal', 'detailed'] as const;

export type VoiceNarrationVerbosity = typeof VOICE_NARRATION_VERBOSITIES[number];

export interface VoiceTurnOptions {
  voice: true;
  // False only when the renderer knows this turn will remain text-only because
  // no TTS provider is currently available. Absent preserves older clients.
  voiceSpoken?: boolean;
  // This is the language resolved from the committed STT result, never merely
  // the operating-system locale. It is safe to use for the speech prompt.
  language: string;
  narration?: VoiceNarrationVerbosity;
  interruptedHeardPrefix?: string;
  // Set by a Claude voice call, which speaks for itself: no local speech, the
  // final reply goes back to the caller, and approvals stay on screen.
  onReply?: (reply: string) => void;
  onApproval?: () => void;
}

export function isVoiceTurnOptions(value: unknown): value is VoiceTurnOptions {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<VoiceTurnOptions>;
  return candidate.voice === true
    && (candidate.voiceSpoken === undefined || typeof candidate.voiceSpoken === 'boolean')
    && typeof candidate.language === 'string'
    && (candidate.narration === undefined || isVoiceNarrationVerbosity(candidate.narration))
    && (candidate.interruptedHeardPrefix === undefined || typeof candidate.interruptedHeardPrefix === 'string');
}

export function isVoiceNarrationVerbosity(value: unknown): value is VoiceNarrationVerbosity {
  return typeof value === 'string' && (VOICE_NARRATION_VERBOSITIES as readonly string[]).includes(value);
}

export function normalizeVoiceNarrationVerbosity(value: unknown, fallback: VoiceNarrationVerbosity = 'normal'): VoiceNarrationVerbosity {
  return isVoiceNarrationVerbosity(value) ? value : fallback;
}

export function isVoiceModePreference(value: unknown): value is VoiceModePreference {
  return typeof value === 'string' && (VOICE_MODE_PREFERENCES as readonly string[]).includes(value);
}

export function normalizeVoiceModePreference(value: unknown, fallback: VoiceModePreference = DEFAULT_VOICE_MODE_PREFERENCE): VoiceModePreference {
  return isVoiceModePreference(value) ? value : fallback;
}

export function isVoiceFilterPreset(value: unknown): value is VoiceFilterPreset {
  return typeof value === 'string' && (VOICE_FILTER_PRESETS as readonly string[]).includes(value);
}

export function normalizeVoiceFilterPreset(
  value: unknown,
  fallback: VoiceFilterPreset = DEFAULT_VOICE_FILTER_PRESET,
): VoiceFilterPreset {
  return isVoiceFilterPreset(value) ? value : fallback;
}

export function voiceOutputResolution(requested: VoiceFilterPreset, state: VoiceOutputResolutionState = requested === 'voice-conversion' ? 'unavailable-bypass' : 'ready'): VoiceOutputResolution {
  return {
    requested,
    active: requested === 'cinematic' ? 'cinematic' : 'original',
    state,
  };
}

/** Normalize detected STT metadata before it reaches prompts or playback. */
export function normalizeVoiceLanguage(value: unknown, fallback = 'auto'): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  if (clean === 'auto') return 'auto';
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(clean)) return fallback;
  return clean;
}
