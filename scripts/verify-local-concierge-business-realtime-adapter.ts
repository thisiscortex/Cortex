import assert from 'node:assert/strict';
import {
  createDevelopmentBusinessRealtimeAdapter,
} from '../lib/local-concierge/business-realtime-adapter';
import {
  consumeBusinessCallRealtimeDeviceMediaStart,
} from '../lib/local-concierge/business-realtime-media';
import type { BusinessCallRealtimeAttemptLease } from '../lib/local-concierge/business-realtime-attempt';
import { decodeBusinessCallRealtimeDeviceMediaBootstrap } from '../lib/voice/codex-realtime-call-media';

const disabled = createDevelopmentBusinessRealtimeAdapter({ NODE_ENV: 'development' }, 'darwin');
assert.equal(disabled, null, 'the development route must be off by default');
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
  NODE_ENV: 'development',
}, 'win32'), null, 'the development CoreAudio route must never enable on Windows');
assert.ok(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_UI: '1',
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: '1',
  CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO: '1',
  NODE_ENV: 'development',
}, 'win32'), 'the explicit Windows virtual-audio route should enable only on Windows');
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO: '1',
  NODE_ENV: 'development',
}, 'darwin'), null, 'the Windows virtual-audio flag must not enable the macOS adapter');
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'blackhole-dual-development-v1',
  NODE_ENV: 'development',
}, 'win32'), null, 'Windows must reject the macOS BlackHole profile');
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'voicemeeter-banana-development-v1',
  NODE_ENV: 'development',
}, 'darwin'), null, 'macOS must reject the Windows VoiceMeeter profile');
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  NODE_ENV: 'production',
}, 'darwin'), null, 'a release without the call-audio flag has no unsigned route');
// macOS releases use this route too (owner decision, 2026-12-31).
assert.ok(createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
  NODE_ENV: 'production',
}, 'darwin'));

const adapter = createDevelopmentBusinessRealtimeAdapter({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
  NODE_ENV: 'development',
}, 'darwin');
assert.ok(adapter);

const origin = 'http://127.0.0.1:43123';
const lease: BusinessCallRealtimeAttemptLease = {
  owner: { provider: 'codex', sessionId: 'dev-call-audio-owner' },
  campaignId: 'dev-call-audio-campaign',
  attemptId: 'dev-call-audio-attempt',
  origin,
  nativeRouteDigest: '1'.repeat(64),
  nativeReceiptDigest: '2'.repeat(64),
  expiresAt: Date.now() + 30_000,
};
const controller = new AbortController();
const proof = await adapter.prepare({
  owner: lease.owner,
  campaignId: lease.campaignId,
  attemptId: lease.attemptId,
  signal: controller.signal,
});
assert.match(proof.nativeRouteDigest, /^[a-f0-9]{64}$/);
assert.match(proof.nativeReceiptDigest, /^[a-f0-9]{64}$/);
assert.notEqual(proof.nativeRouteDigest, proof.nativeReceiptDigest);

const started = await adapter.startMuted({
  lease,
  callBrief: 'Ask when they will arrive home and what they would like for dinner.',
  signal: controller.signal,
});
assert.equal(started.muted, true);
assert.equal(typeof started.mediaBootstrap, 'string');
const bootstrap = decodeBusinessCallRealtimeDeviceMediaBootstrap(started.mediaBootstrap!);
assert.equal(bootstrap.rendererOrigin, origin);
assert.equal(bootstrap.callCapture.name, 'Cortex Call Capture');
assert.equal(bootstrap.aiVoice.name, 'Cortex AI Voice');

await adapter.stop({ owner: lease.owner, campaignId: lease.campaignId, attemptId: lease.attemptId });
assert.equal(consumeBusinessCallRealtimeDeviceMediaStart({
  startToken: bootstrap.startToken,
  provider: lease.owner.provider,
  sessionId: lease.owner.sessionId,
  startAttemptId: bootstrap.startAttemptId,
  routeId: bootstrap.routeId,
  rendererOrigin: origin,
}), null, 'Stop must revoke a bootstrap that was never consumed by Realtime');

const aborted = new AbortController();
aborted.abort();
await assert.rejects(
  adapter.prepare({
    owner: lease.owner,
    campaignId: lease.campaignId,
    attemptId: lease.attemptId,
    signal: aborted.signal,
  }),
  /cancelled/i,
);

console.log('PASS: the macOS development business-call adapter is explicitly gated, mute-first, one-use, and Stop-revocable.');
