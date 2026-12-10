/**
 * Wire contract for the Codex app-server's experimental `thread/realtime/*`
 * surface — the same protocol the Codex desktop app uses for voice chat.
 *
 * These shapes are not in the app-server's generated TypeScript bindings (only
 * the notifications are). They were read from the shipped desktop client, so
 * they match the real client but are not contract-guaranteed. Keep protocol
 * drift fixes here, with the focused verifier as the compatibility alarm.
 *
 * See plans/codex-realtime-voice/02-protocol-contract.md.
 */

/** Equivalent to `--enable realtime_conversation` for `codex app-server`. */
export const REALTIME_FEATURE_CONFIG = 'features.realtime_conversation=true';

/** Data channel name the realtime backend expects. */
export const REALTIME_EVENT_CHANNEL = 'oai-events';

/** Prefixes agent output supplied to the speech model as silent context. */
export const CODEX_RESPONSE_ITEM_PREFIX = '[BACKEND] ';

export type RealtimeVoice =
  | 'alloy' | 'arbor' | 'ash' | 'ballad' | 'breeze' | 'cedar' | 'coral'
  | 'cove' | 'echo' | 'ember' | 'juniper' | 'maple' | 'marin' | 'sage'
  | 'shimmer' | 'sol' | 'spruce' | 'vale' | 'verse';

export type RealtimeOutputModality = 'text' | 'audio';
export type RealtimeConversationVersion = 'v1' | 'v2' | 'v3';

/**
 * WebRTC must use the current Frameless-Bidi Codex voice wire. The legacy v1
 * endpoint returns `Voice session access denied` for an otherwise-valid
 * ChatGPT/Codex login, while v3 is accepted by the same app-server and account.
 * V3 preserves the v1 Codex voice-name surface; v2 is not supported for AVAS
 * WebRTC.
 */
export const REALTIME_WEBRTC_VERSION: RealtimeConversationVersion = 'v3';

/** Response shape of `thread/realtime/listVoices`. */
export interface RealtimeVoicesList {
  v1: RealtimeVoice[];
  v2: RealtimeVoice[];
  defaultV1: RealtimeVoice;
  defaultV2: RealtimeVoice;
}

/**
 * V3 preserves the v1 Codex Voice voice-name surface, so it intentionally uses
 * the v1 discovery default. V2 is a different Realtime Voice protocol and is
 * not available over this WebRTC transport.
 */
export function defaultRealtimeVoice(voices: RealtimeVoicesList): RealtimeVoice {
  return voices.defaultV1;
}

export type RealtimeTransport =
  | { type: 'websocket' }
  | { type: 'webrtc'; sdp: string };

export interface RealtimeStartOptions {
  threadId: string;
  /** SDP offer from a peer connection that already has audio and the data channel. */
  offerSdp: string;
  voice: RealtimeVoice | string;
  /** Resume a prior realtime session when continuing a paused call. */
  realtimeSessionId?: string | null;
  /** Role-bearing text seeded into the session before the first user turn. */
  initialItems?: Array<{ role: 'user' | 'assistant' | 'developer'; text: string }>;
  /** Session-level speech behavior and personality instructions. */
  prompt?: string;
  /** Experimental app-server narration routing. Keep disabled until a live
   * voice audition confirms host-appended progress is actually spoken. */
  codexResponseHandoffMode?: 'thinking' | 'commentary' | 'bemTags';
}

export interface RealtimeStartParams extends Record<string, unknown> {
  threadId: string;
  transport: RealtimeTransport;
  version: RealtimeConversationVersion;
  voice: string;
  outputModality: RealtimeOutputModality;
  codexResponseItemPrefix: string;
  codexResponsesAsItems: boolean;
  includeStartupContext: boolean;
  flushTranscriptTailOnSessionEnd: boolean;
  prompt?: string;
  codexResponseHandoffMode?: 'thinking' | 'commentary' | 'bemTags';
}

/**
 * Build `thread/realtime/start` params.
 *
 * The current app-server schema exposes `prompt` directly. Handoff tuning stays
 * on server defaults until Cortex has measured a concrete routing improvement.
 */
export function realtimeStartParams(options: RealtimeStartOptions): RealtimeStartParams {
  const { threadId, offerSdp, voice, realtimeSessionId, initialItems, prompt, codexResponseHandoffMode } = options;
  return {
    threadId,
    transport: { type: 'webrtc', sdp: offerSdp },
    version: REALTIME_WEBRTC_VERSION,
    voice,
    outputModality: 'audio',
    codexResponseItemPrefix: CODEX_RESPONSE_ITEM_PREFIX,
    codexResponsesAsItems: true,
    // The app-server assembles its own startup context; duplicating it would
    // inject the environment preamble twice into the spoken conversation.
    includeStartupContext: false,
    // Stop must not create a new provider turn after the realtime session has
    // ended. That tail flush can leave an unterminated task_started rollout,
    // which makes Codex report the session active and hides the voice control.
    flushTranscriptTailOnSessionEnd: false,
    ...(realtimeSessionId ? { realtimeSessionId } : {}),
    ...(initialItems?.length ? { initialItems } : {}),
    ...(prompt ? { prompt } : {}),
    ...(codexResponseHandoffMode ? { codexResponseHandoffMode } : {}),
  };
}

/** Single source for both the wire knob and host progress-speaker selection. */
export function realtimeHandoffModeFromEnv(
  env: Record<string, string | undefined> = process.env,
): 'commentary' | null {
  return env.CORTEX_REALTIME_HANDOFF_MODE === 'commentary' ? 'commentary' : null;
}

/** Notification methods emitted for an active realtime session. */
export const REALTIME_NOTIFICATIONS = [
  'thread/realtime/started',
  'thread/realtime/sdp',
  'thread/realtime/transcript/delta',
  'thread/realtime/transcript/done',
  'thread/realtime/itemAdded',
  'thread/realtime/outputAudio/delta',
  'thread/realtime/error',
  'thread/realtime/closed',
] as const;

/** Ordinary turn notifications emitted when speech delegates work to Codex. */
export const REALTIME_TURN_NOTIFICATIONS = [
  'turn/started',
  'turn/completed',
  'item/started',
  'item/completed',
  'item/agentMessage/delta',
  'thread/archived',
] as const;

export function isRealtimeNotification(method: string): boolean {
  return method.startsWith('thread/realtime/');
}
