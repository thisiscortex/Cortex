/** Metadata only: never send transcript text, audio, or arbitrary event fields. */
export interface RealtimeResponseDiagnostic {
  stage: string;
  seq: number;
  role: 'user' | 'assistant' | 'unknown';
  responseId: string;
  turnId: string;
  itemId: string;
  textChars: number;
  /** Renderer-local monotonic receipt time. Never subtract from server time. */
  elapsedMs?: number;
  outputMuted?: boolean;
  gateMuted?: boolean;
  userDeaf?: boolean;
  inputTrackLive?: boolean;
  filterOwnsOutput?: boolean;
  outputAudioEnergy?: number;
  playbackMs?: number;
  outboundPacketsDelta?: number;
  captureAudioLevel?: number;
  captureEnergyDelta?: number;
}

const token = (value: unknown): string => typeof value === 'string'
  && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : '';
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object'
  && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function realtimeResponseDiagnostic(value: unknown, seq: number): RealtimeResponseDiagnostic | null {
  const event = object(value);
  if (typeof event.type !== 'string' || !/^[a-z][a-z0-9_.]{0,79}$/.test(event.type)) return null;
  const turn = object(event.turn);
  const item = object(event.item);
  const role = turn.role ?? item.role ?? event.role;
  const text = turn.transcript ?? item.text;
  return {
    stage: event.type,
    seq,
    role: role === 'assistant' || role === 'user' ? role : 'unknown',
    responseId: token(object(event.response).id ?? event.response_id),
    turnId: token(turn.id ?? event.turn_id),
    itemId: token(item.id ?? event.item_id),
    textChars: typeof text === 'string' ? Math.min(text.length, 1_000_000) : 0,
  };
}

export function isRealtimeResponseDiagnostic(value: unknown): value is RealtimeResponseDiagnostic {
  const data = object(value);
  return Object.keys(data).every(key => ['stage', 'seq', 'role', 'responseId', 'turnId', 'itemId', 'textChars', 'elapsedMs', 'outputMuted', 'gateMuted', 'userDeaf', 'inputTrackLive', 'filterOwnsOutput', 'outputAudioEnergy', 'playbackMs', 'outboundPacketsDelta', 'captureAudioLevel', 'captureEnergyDelta'].includes(key))
    && typeof data.stage === 'string' && /^[a-z][a-z0-9_.]{0,79}$/.test(data.stage)
    && Number.isSafeInteger(data.seq) && Number(data.seq) > 0 && Number(data.seq) <= 1024
    && (data.role === 'user' || data.role === 'assistant' || data.role === 'unknown')
    && ['responseId', 'turnId', 'itemId'].every((key) => data[key] === '' || token(data[key]) === data[key])
    && Number.isInteger(data.textChars) && Number(data.textChars) >= 0 && Number(data.textChars) <= 1_000_000
    && (data.elapsedMs === undefined || (typeof data.elapsedMs === 'number' && Number.isFinite(data.elapsedMs) && data.elapsedMs >= 0 && data.elapsedMs <= 86_400_000))
    && ['outputMuted', 'gateMuted', 'userDeaf', 'inputTrackLive', 'filterOwnsOutput'].every(key => data[key] === undefined || typeof data[key] === 'boolean')
    && ['outputAudioEnergy', 'playbackMs', 'outboundPacketsDelta', 'captureAudioLevel', 'captureEnergyDelta'].every(key => data[key] === undefined
      || (typeof data[key] === 'number' && Number.isFinite(data[key]) && Number(data[key]) >= 0 && Number(data[key]) <= 1_000_000_000));
}

/** These v3 edges are not equivalent to individual model responses. */
export const REALTIME_DIAGNOSTIC_EDGES = new Set([
  'turn.created', 'turn.done', 'session.context.appended',
  'output_transcript.added', 'input_transcript.added',
  'input_audio_buffer.speech_started',
  'input_audio_buffer.speech_stopped', 'delegation.created',
  'response.created', 'response.cancelled', 'response.done',
]);
