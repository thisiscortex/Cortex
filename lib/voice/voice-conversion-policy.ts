/** Versioned limits shared by the future VC service and its protocol helper. */
export const VOICE_CONVERSION_POLICY_V1 = Object.freeze({
  protocolVersion: 1 as const,
  maxHeaderBytes: 16_384,
  maxPayloadBytes: 393_216,
  maxAudioMsPerConvert: 2_000,
  maxIdUtf8Bytes: 128,
  maxStreamIdUtf8Bytes: 128,
  maxPublicCodeUtf8Bytes: 64,
  maxPublicReasonUtf8Bytes: 512,
  maxStderrTailBytes: 4_096,
  maxInFlight: 1,
  maxQueueTotal: 8,
  maxQueueRealtime: 1,
  maxQueueHosted: 7,
  maxActiveStreams: 8,
  readyTimeoutMs: 120_000,
  controlTimeoutMs: 5_000,
  hostedConvertTimeoutMs: 2_500,
  hostedStreamIdleTtlMs: 30_000,
  realtimeStreamIdleTtlMs: 15_000,
  maxHostedStreamAudioMs: 600_000,
  maxHostedStreamPcmBytes: 33_554_432,
  maxHostedStreamSpeaks: 512,
  maxRetainedPcmBytesPerStream: 4_194_304,
  maxRetainedPcmBytesProcess: 16_777_216,
  maxRealtimeSessions: 1,
  maxRealtimeStreamAudioMs: 1_800_000,
  maxRealtimeStreamChunks: 36_000,
  maxRealtimeBufferedMs: 350,
  maxRealtimeStartupMs: 350,
  realtimeSlowBlocksToLatch: 3,
});

export type VoiceConversionOperation =
  | 'ready' | 'health' | 'convert' | 'flush' | 'reset' | 'release'
  | 'shutdown' | 'result' | 'error';

export type VoiceConversionHeader = {
  version: 1;
  id: string;
  streamId?: string;
  op: VoiceConversionOperation;
  generation?: number;
  sequence?: number;
  sampleRate?: number;
  channels?: 1;
  payloadBytes: number;
  outputSamples?: number;
  backend?: string;
  state?: 'warming' | 'ready' | 'unavailable';
  code?: string;
  reason?: string;
};
