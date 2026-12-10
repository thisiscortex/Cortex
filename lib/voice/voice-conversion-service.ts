import { readVoiceConversionStatus, type VoiceConversionRuntimeStatus } from '@/lib/voice/voice-conversion-config';

export type VoiceConversionDecisionState =
  | 'ready' | 'active' | 'warming-bypass' | 'pocket-skip' | 'unavailable-bypass'
  | 'failed-bypass' | 'latency-disabled-bypass' | 'source-not-qualified-bypass'
  | 'platform-unsupported-bypass' | 'repair-required-bypass' | 'realtime-busy-bypass'
  | 'hosted-busy-bypass';

export interface VoiceConversionServiceStatus {
  state: VoiceConversionRuntimeStatus['state'];
  reason: string;
  runtimeId: string | null;
  backend: string | null;
  hosted: boolean;
  realtimeMode: 'none' | 'half-duplex' | 'full-duplex';
}

export class VoiceConversionUnavailableError extends Error {
  readonly code = 'conversion-unavailable';
  constructor(message = 'No reviewed voice-conversion runtime is installed.') {
    super(message);
  }
}

export class VoiceConversionService {
  status(): VoiceConversionServiceStatus {
    const status = readVoiceConversionStatus();
    return {
      state: status.state,
      reason: status.reason,
      runtimeId: status.manifest?.runtimeId || null,
      backend: status.manifest?.backend || null,
      hosted: status.manifest?.hosted === true,
      realtimeMode: status.manifest?.realtimeMode || 'none',
    };
  }

  async warm(): Promise<VoiceConversionServiceStatus> {
    // Runtime preparation is intentionally owned by the fixed installer. A
    // request/capability probe may observe it, but may not download or mutate
    // model state.
    return this.status();
  }

  async convert(): Promise<never> {
    throw new VoiceConversionUnavailableError();
  }
}

type VoiceConversionGlobal = typeof globalThis & { __cortexVoiceConversionService?: VoiceConversionService };
export function voiceConversionService(): VoiceConversionService {
  const runtime = globalThis as VoiceConversionGlobal;
  return runtime.__cortexVoiceConversionService ||= new VoiceConversionService();
}
