import { createHash } from 'node:crypto';
import {
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS,
  mintBusinessCallRealtimeDeviceMediaBootstrapFromConsumedLease,
  type BusinessCallRealtimeDeviceMediaStartLease,
} from '@/lib/local-concierge/business-realtime-media';
import type { BusinessCallRealtimeAttemptLease } from '@/lib/local-concierge/business-realtime-attempt';
import {
  createLocalConciergeNativeBridge,
  type WindowsInboundMediaState,
  type WindowsInboundPending,
  type WindowsInboundState,
} from '@/lib/local-concierge/native-bridge';
import { consumeInboundCallResult, readInboundCallResult } from '@/lib/voice/inbound-call-result';
import { writeWindowsInboundNote } from './notes';

const RUNTIME_KEY = '__cortexWindowsInboundServerRuntime';

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

class WindowsInboundServerRuntime {
  private readonly bridge = createLocalConciergeNativeBridge({ timeoutMs: 60_000 });
  private readonly bootstraps = new Map<string, string>();

  state(): Promise<WindowsInboundState> { return this.bridge.windowsInboundState(); }
  enable(): Promise<WindowsInboundState> { return this.bridge.windowsInboundEnable(); }
  disable(): Promise<WindowsInboundState> { return this.bridge.windowsInboundDisable(); }
  pending(): Promise<readonly WindowsInboundPending[]> { return this.bridge.windowsInboundPending(); }

  async startMedia(origin: string): Promise<{ pending: WindowsInboundPending; callAudio: { state: 'active_muted' }; mediaBootstrap: string }> {
    const [pending] = await this.pending();
    if (!pending) throw Object.assign(new Error('No Windows inbound call is awaiting media.'), { code: 'local_concierge_windows_inbound_unavailable' });
    let mediaBootstrap = this.bootstraps.get(pending.campaignId);
    if (!mediaBootstrap) {
      const lease: BusinessCallRealtimeAttemptLease = Object.freeze({
        owner: pending.owner,
        campaignId: pending.campaignId,
        attemptId: `attempt-${pending.campaignId}`,
        origin,
        nativeRouteDigest: sha(`windows-inbound-route:${pending.campaignId}`),
        nativeReceiptDigest: sha(`windows-inbound-ring:${pending.campaignId}`),
        expiresAt: Date.now() + 60_000,
      });
      mediaBootstrap = mintBusinessCallRealtimeDeviceMediaBootstrapFromConsumedLease({
        lease,
        kind: 'inbound',
        inboundPlatform: 'windows',
        callBrief: 'Receive a message for the user from this incoming caller.',
        profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS,
        ttlMs: 60_000,
      });
      this.bootstraps.set(pending.campaignId, mediaBootstrap);
    }
    return { pending, callAudio: { state: 'active_muted' }, mediaBootstrap };
  }

  reportMediaState(sessionId: string, state: WindowsInboundMediaState): Promise<WindowsInboundState> {
    return this.bridge.windowsInboundMediaState({ sessionId, state });
  }

  async completeFromAgent(lease: BusinessCallRealtimeDeviceMediaStartLease): Promise<void> {
    if (lease.kind !== 'inbound' || lease.inboundPlatform !== 'windows') return;
    const result = readInboundCallResult(lease.campaignId, lease.attemptId);
    if (!result) throw new Error('The Windows inbound result is unavailable.');
    const pending = (await this.pending()).find((item) => item.campaignId === lease.campaignId);
    const receivedAt = pending ? Date.parse(pending.dialStartedAt) : result.createdAt;
    await this.bridge.windowsInboundComplete({ sessionId: lease.campaignId });
    try {
      const noteId = writeWindowsInboundNote(result, receivedAt, Math.floor((Date.now() - receivedAt) / 1000));
      await this.bridge.windowsInboundNoteSaved({ sessionId: lease.campaignId, noteId }).catch(() => undefined);
    } finally {
      consumeInboundCallResult(lease.campaignId, lease.attemptId);
      this.bootstraps.delete(lease.campaignId);
    }
  }

  async end(sessionId: string): Promise<WindowsInboundState> {
    this.bootstraps.delete(sessionId);
    return this.bridge.windowsInboundEnd({ sessionId });
  }
}

export function windowsInboundRuntime(): WindowsInboundServerRuntime {
  const root = globalThis as typeof globalThis & { [RUNTIME_KEY]?: WindowsInboundServerRuntime };
  root[RUNTIME_KEY] ||= new WindowsInboundServerRuntime();
  return root[RUNTIME_KEY]!;
}
