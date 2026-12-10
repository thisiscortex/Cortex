import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS,
  BusinessCallRealtimeAttemptError,
  createBusinessCallRealtimeAttemptRegistry,
} from '../lib/local-concierge/business-realtime-attempt';

const now = 1_780_000_000_000;
const base = {
  owner: { provider: 'codex' as const, sessionId: 'session-a' },
  campaignId: 'campaign-a',
  attemptId: 'attempt-a',
  origin: 'http://127.0.0.1:43123',
  nativeRouteDigest: 'a'.repeat(64),
  nativeReceiptDigest: 'b'.repeat(64),
};

function deterministicBytes(): (size: number) => Uint8Array {
  let value = 0;
  return (size) => {
    const bytes = Buffer.alloc(size, value);
    value += 1;
    return bytes;
  };
}

function errorCode(action: () => unknown, code: string): void {
  assert.throws(action, (error: unknown) => (
    error instanceof BusinessCallRealtimeAttemptError && error.code === code
  ));
}

const registry = createBusinessCallRealtimeAttemptRegistry({
  maxEntries: 4,
  randomBytes: deterministicBytes(),
});

const capability = registry.mint({ ...base, ttlMs: BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS, now });
assert.match(capability.token, /^bcrt1_[A-Za-z0-9_-]{43}$/);
assert.equal(capability.expiresAt, now + BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS);
assert.equal(registry.activeCount(now), 1);

const lease = registry.consume({ ...base, token: capability.token, now: now + 1 });
assert.deepEqual(lease, { ...base, expiresAt: capability.expiresAt });
assert.equal(registry.activeCount(now + 1), 0);
assert.equal(registry.consume({ ...base, token: capability.token, now: now + 2 }), null, 'a bearer must be one-use');

const mismatched = registry.mint({ ...base, attemptId: 'attempt-b', now: now + 3 });
assert.equal(
  registry.consume({ ...base, attemptId: 'attempt-b', token: mismatched.token, origin: 'http://127.0.0.1:43124', now: now + 4 }),
  null,
  'a mismatched loopback origin must fail closed',
);
assert.equal(
  registry.consume({ ...base, attemptId: 'attempt-b', token: mismatched.token, now: now + 5 }),
  null,
  'a mismatched bearer must be revoked rather than remain active',
);

const malformed = registry.mint({ ...base, attemptId: 'attempt-malformed', now: now + 6 });
errorCode(
  () => registry.consume({ ...base, attemptId: 'attempt/invalid', token: malformed.token, now: now + 7 }),
  'business_call_realtime_attempt_invalid',
);
assert.equal(
  registry.consume({ ...base, attemptId: 'attempt-malformed', token: malformed.token, now: now + 8 }),
  null,
  'an invalid binding shape must also retire the matching bearer',
);

const bindingMismatches: Array<Record<string, unknown>> = [
  { owner: { provider: 'claude', sessionId: base.owner.sessionId } },
  { owner: { provider: base.owner.provider, sessionId: 'session-forged' } },
  { campaignId: 'campaign-forged' },
  { attemptId: 'attempt-forged' },
  { origin: 'http://127.0.0.1:43124' },
  { nativeRouteDigest: 'c'.repeat(64) },
  { nativeReceiptDigest: 'd'.repeat(64) },
];
for (const [index, forged] of bindingMismatches.entries()) {
  const attemptId = `binding-${index}`;
  const pending = registry.mint({ ...base, attemptId, now: now + 9 + index });
  assert.equal(
    registry.consume({ ...base, attemptId, token: pending.token, now: now + 10 + index, ...forged } as any),
    null,
    `a forged binding field at index ${index} must fail closed`,
  );
  assert.equal(
    registry.consume({ ...base, attemptId, token: pending.token, now: now + 11 + index }),
    null,
    `a forged binding field at index ${index} must invalidate the bearer`,
  );
}

const pendingOne = registry.mint({ ...base, attemptId: 'attempt-c', now: now + 22 });
const pendingTwo = registry.mint({
  ...base,
  attemptId: 'attempt-c',
  nativeRouteDigest: 'c'.repeat(64),
  nativeReceiptDigest: 'd'.repeat(64),
  now: now + 22,
});
assert.equal(registry.revoke({ owner: base.owner, campaignId: base.campaignId, attemptId: 'attempt-c', now: now + 23 }), 2);
assert.equal(registry.consume({ ...base, attemptId: 'attempt-c', token: pendingOne.token, now: now + 24 }), null);
assert.equal(registry.consume({
  ...base,
  attemptId: 'attempt-c',
  nativeRouteDigest: 'c'.repeat(64),
  nativeReceiptDigest: 'd'.repeat(64),
  token: pendingTwo.token,
  now: now + 24,
}), null);

const expired = registry.mint({ ...base, attemptId: 'attempt-d', ttlMs: 1, now: now + 25 });
assert.equal(registry.activeCount(now + 26), 0, 'expiry must prune the in-memory record');
assert.equal(registry.consume({ ...base, attemptId: 'attempt-d', token: expired.token, now: now + 26 }), null);

for (const invalid of [
  { sessionId: 'session\ninvalid' },
  { campaignId: 'campaign/invalid' },
  { attemptId: 'attempt/invalid' },
  { origin: 'https://example.com' },
  { nativeRouteDigest: 'not-a-digest' },
  { nativeReceiptDigest: 'C'.repeat(64) },
]) {
  errorCode(
    () => registry.mint({ ...base, owner: { ...base.owner, ...(invalid as { sessionId?: string }) }, ...invalid, now: now + 27 }),
    'business_call_realtime_attempt_invalid',
  );
}
errorCode(
  () => registry.mint({ ...base, ttlMs: BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS + 1, now: now + 27 }),
  'business_call_realtime_attempt_expiry_invalid',
);

const bounded = createBusinessCallRealtimeAttemptRegistry({ maxEntries: 2, randomBytes: deterministicBytes() });
bounded.mint({ ...base, attemptId: 'bounded-a', now });
bounded.mint({ ...base, attemptId: 'bounded-b', now });
errorCode(
  () => bounded.mint({ ...base, attemptId: 'bounded-c', now }),
  'business_call_realtime_attempt_registry_full',
);
const shortLived = createBusinessCallRealtimeAttemptRegistry({ maxEntries: 1, randomBytes: deterministicBytes() });
shortLived.mint({ ...base, attemptId: 'short-a', ttlMs: 1, now });
assert.doesNotThrow(() => shortLived.mint({ ...base, attemptId: 'short-b', now: now + 1 }));

const source = fs.readFileSync(path.join(process.cwd(), 'lib/local-concierge/business-realtime-attempt.ts'), 'utf8');
assert.match(source, /randomBytes as secureRandomBytes/, 'production bearer source must be cryptographically random');
assert.match(source, /timingSafeEqual/, 'binding comparisons must be constant-time');
assert.match(source, /business_call_realtime_attempt_registry_full/, 'registry capacity must fail closed');
assert.doesNotMatch(source, /\b(?:phone|pcm|device)\b/i, 'the registry must not accept raw media selectors');
const realtimeStartRoute = fs.readFileSync(path.join(process.cwd(), 'app/api/voice/realtime/start/route.ts'), 'utf8');
assert.match(realtimeStartRoute, /business_call_attempt_required/, 'the generic Realtime start route must continue to reject raw business-call mode');

console.log('PASS: business-call Realtime attempt bearers are bounded, bound, one-use, and fail-closed.');
