import { createHash } from 'node:crypto';
import type {
  LocalConciergeBusinessRealtimeAdapter,
  LocalConciergeBusinessRealtimeScope,
} from './coordinator';
import {
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV,
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX,
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV,
  type BusinessCallRealtimeDeviceMediaProfile,
  mintDeviceMediaBootstrapFromConsumedLease,
  releaseDeviceMediaBootstrapForScope,
} from './business-realtime-media';
import { localConciergeFeatureFlags } from './feature-flags';
import {
  createDefaultCortexCallAudioProductionDoctorPort,
  inspectCortexCallAudioProductionReadiness,
  loadBundledCortexCallAudioProductionDoctorInput,
  type CortexCallAudioProductionDoctorInput,
  type CortexCallAudioProductionDoctorPort,
  type CortexCallAudioProductionReadiness,
} from './call-audio-doctor';

const DEVELOPMENT_ROUTE_RECEIPT = 'cortex.local-concierge.call-audio.direct-dev-v1';
const DEVELOPMENT_ARTIFACT_RECEIPT = 'cortex.local-concierge.call-audio.unsigned-dev-driver-v1';
const DEVELOPMENT_BLACKHOLE_ROUTE_RECEIPT = 'cortex.local-concierge.call-audio.blackhole-dual-dev-route-v1';
const DEVELOPMENT_BLACKHOLE_ARTIFACT_RECEIPT = 'cortex.local-concierge.call-audio.external-blackhole-dual-dev-only-v1';

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw Object.assign(new Error('The business-call audio start was cancelled.'), {
      code: 'business_call_audio_cancelled',
    });
  }
}

/**
 * Development-only adapter for the direct four-device CoreAudio route.
 *
 * This adapter never probes, installs, selects, or changes a system device.
 * The renderer must still prove the exact Cortex endpoint labels exist before
 * it can capture/play audio, so an absent or ambiguous driver remains a hard
 * failure with no physical/default-device fallback.
 */
export function createDevelopmentBusinessRealtimeAdapter(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): LocalConciergeBusinessRealtimeAdapter | null {
  const flags = localConciergeFeatureFlags(env, platform);
  if (!flags.developmentCallAudio) return null;

  const requestedProfile = env.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE;
  const voicemeeterEnabled = platform === 'win32'
    && env.CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER === '1';
  if (requestedProfile !== undefined
    && requestedProfile !== ''
    && requestedProfile !== BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
    && requestedProfile !== BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX
    && requestedProfile !== BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV) return null;
  // Each platform accepts only its own special development profile. A copied
  // environment must never make Windows select BlackHole or macOS select
  // Voicemeeter.
  if ((platform === 'win32' && requestedProfile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV)
    || (platform === 'darwin' && requestedProfile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV)) return null;
  const profile: BusinessCallRealtimeDeviceMediaProfile = requestedProfile === undefined || requestedProfile === ''
    ? voicemeeterEnabled ? BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV : BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX
    : requestedProfile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
      ? BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
      : requestedProfile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
        ? BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
        : BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX;
  const blackHoleDevelopment = platform === 'darwin'
    && profile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV;

  const adapter: LocalConciergeBusinessRealtimeAdapter = {
    async prepare(input) {
      throwIfAborted(input.signal);
      return {
        nativeRouteDigest: digest(
          platform === 'win32'
            ? 'cortex.local-concierge.call-audio.windows-four-endpoint-dev-route-v1'
            : blackHoleDevelopment ? DEVELOPMENT_BLACKHOLE_ROUTE_RECEIPT : DEVELOPMENT_ROUTE_RECEIPT,
        ),
        nativeReceiptDigest: digest(
          platform === 'win32'
            ? profile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
              ? 'cortex.local-concierge.call-audio.windows-voicemeeter-banana-dev-v1'
              : 'cortex.local-concierge.call-audio.windows-unsigned-dev-driver-v1'
            : blackHoleDevelopment ? DEVELOPMENT_BLACKHOLE_ARTIFACT_RECEIPT : DEVELOPMENT_ARTIFACT_RECEIPT,
        ),
      };
    },

    async startMuted({ lease, callBrief, kind, signal }) {
      throwIfAborted(signal);
      const mediaBootstrap = mintDeviceMediaBootstrapFromConsumedLease({ lease, callBrief, profile, kind });
      throwIfAborted(signal);
      return { muted: true as const, mediaBootstrap };
    },

    async stop(scope: LocalConciergeBusinessRealtimeScope) {
      releaseDeviceMediaBootstrapForScope(scope);
    },
  };
  return Object.freeze(adapter);
}

export interface CreateProductionBusinessRealtimeAdapterOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Signed application resource bytes; never renderer or env-selected data. */
  doctorInput?: CortexCallAudioProductionDoctorInput | null;
  /** Electron/native CoreAudio evidence port; it accepts no caller selector. */
  doctorPort?: CortexCallAudioProductionDoctorPort;
}

function productionAdapterFromReadiness(
  readiness: Extract<CortexCallAudioProductionReadiness, { status: 'ready' }>,
  doctorInput: CortexCallAudioProductionDoctorInput,
  doctorPort: CortexCallAudioProductionDoctorPort,
): LocalConciergeBusinessRealtimeAdapter {
  const requireFreshReadiness = (): Extract<CortexCallAudioProductionReadiness, { status: 'ready' }> => {
    const current = inspectCortexCallAudioProductionReadiness(doctorInput, doctorPort);
    if (current.status !== 'ready'
      || current.nativeRouteDigest !== readiness.nativeRouteDigest
      || current.nativeReceiptDigest !== readiness.nativeReceiptDigest) {
      throw Object.assign(new Error('The production Call Audio evidence changed or is no longer ready.'), {
        code: 'business_call_audio_production_evidence_invalid',
      });
    }
    return current;
  };
  const adapter: LocalConciergeBusinessRealtimeAdapter = {
    async prepare(input) {
      throwIfAborted(input.signal);
      const current = requireFreshReadiness();
      throwIfAborted(input.signal);
      return {
        nativeRouteDigest: current.nativeRouteDigest,
        nativeReceiptDigest: current.nativeReceiptDigest,
      };
    },
    async startMuted({ lease, callBrief, kind, signal }) {
      throwIfAborted(signal);
      const current = requireFreshReadiness();
      if (lease.nativeRouteDigest !== current.nativeRouteDigest
        || lease.nativeReceiptDigest !== current.nativeReceiptDigest) {
        throw Object.assign(new Error('The production Call Audio lease no longer matches current evidence.'), {
          code: 'business_call_audio_production_evidence_invalid',
        });
      }
      throwIfAborted(signal);
      const mediaBootstrap = mintDeviceMediaBootstrapFromConsumedLease({
        lease,
        callBrief,
        profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX,
        kind,
      });
      throwIfAborted(signal);
      return { muted: true as const, mediaBootstrap };
    },
    async stop(scope) {
      releaseDeviceMediaBootstrapForScope(scope);
    },
  };
  return Object.freeze(adapter);
}

/**
 * Production never selects BlackHole or trusts a feature flag as readiness.
 * Construction succeeds only from fresh, complete doctor evidence.
 */
export function createProductionBusinessRealtimeAdapter(
  options: CreateProductionBusinessRealtimeAdapterOptions = {},
): LocalConciergeBusinessRealtimeAdapter | null {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  if (!localConciergeFeatureFlags(env, platform).productionCallAudio) return null;
  const doctorInput = options.doctorInput === undefined
    ? loadBundledCortexCallAudioProductionDoctorInput()
    : options.doctorInput;
  if (!doctorInput) return null;
  const doctorPort = options.doctorPort || createDefaultCortexCallAudioProductionDoctorPort();
  const readiness = inspectCortexCallAudioProductionReadiness(
    doctorInput,
    doctorPort,
  );
  return readiness.status === 'ready'
    ? productionAdapterFromReadiness(readiness, doctorInput, doctorPort)
    : null;
}
