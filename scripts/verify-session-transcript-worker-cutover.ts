import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codexSessionPageUrl, workerSessionPageUrl } from '../components/session-workspace/sessionPageUrls';
import { shouldObserveWorkerTranscript, type ReattachedTurnView } from '../components/session-workspace/workerTranscriptPolicy';

const source = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
assert.doesNotMatch(source, /if\s*\(\s*workerPagedUrl\s*&&\s*!workerProjection\s*\)/, 'worker open must not fall back to the legacy full reader');
assert.match(source, /const shouldPoll = !workerPagedUrl &&/, 'worker-qualified opens must disable the competing legacy poll');
assert.match(source, /<WorkerTranscriptChatBridge/, 'worker transcript bridge must remain mounted in the real workspace');
assert.match(source, /hasEarlierMessages=\{workerHasEarlier\s*\|\|/, 'opaque worker cursor controls must reach ChatView without pageStart arithmetic');
assert.match(source, /current\.page\?\.loadingEarlier[\s\S]{0,160}loadingEarlier:\s*false/, 'validated worker ownership must clear a stale legacy load-more flag');
assert.match(source, /shouldObserveWorkerTranscript\(\{/, 'workspace worker eligibility must use the named ownership policy');

const owner: ReattachedTurnView = {
  key: 'codex:local:fixture:session-a',
  turnId: 'turn-a',
  provider: 'codex',
  navigationEpoch: 7,
};
const policy = (overrides: Partial<Parameters<typeof shouldObserveWorkerTranscript>[0]> = {}) => (
  shouldObserveWorkerTranscript({
    workerEligible: true,
    sendPreparing: false,
    responding: false,
    activeKey: owner.key,
    navigationEpoch: owner.navigationEpoch,
    provider: owner.provider,
    reattachedTurn: null,
    ...overrides,
  })
);

assert.equal(policy({ workerEligible: false }), false, 'non-worker providers must remain completion-only');
assert.equal(policy({ sendPreparing: true }), false, 'send preparation must exclude worker observation');
assert.equal(policy(), true, 'idle/external worker-qualified sessions must remain observable');
assert.equal(policy({ responding: true }), false, 'attached NDJSON turns must not gain a parallel worker reader');
assert.equal(policy({ responding: true, reattachedTurn: owner }), true, 'exact reattached owner must enable persisted observation');
assert.equal(policy({ responding: true, reattachedTurn: { ...owner, key: 'codex:local:fixture:other' } }), false, 'stale key enabled worker observation');
assert.equal(policy({ responding: true, reattachedTurn: { ...owner, provider: 'meta' } }), false, 'wrong provider enabled worker observation');
assert.equal(policy({ responding: true, reattachedTurn: { ...owner, navigationEpoch: 6 } }), false, 'stale navigation epoch enabled worker observation');

assert.match(workerSessionPageUrl('/api/session/fixture/a?provider=codex') || '', /limit=24/, 'Codex opens must keep the bounded initial worker window');
assert.match(workerSessionPageUrl('/api/session/fixture/a?provider=meta') || '', /limit=24/, 'Meta opens must keep the bounded initial worker window');
for (const provider of ['codex', 'meta']) {
  const appConversationUrl = `/api/session/fixture/appconv%3A12345678-1234-5123-8123-123456789abc?provider=${provider}`;
  assert.equal(workerSessionPageUrl(appConversationUrl), null, `${provider} app conversations must bypass the provider rollout worker`);
  assert.equal(codexSessionPageUrl(appConversationUrl), null, `${provider} app conversations must use the Cortex-owned full reader`);
}
for (const provider of ['local', 'claude', 'antigravity', 'grok', 'kimi']) {
  assert.equal(workerSessionPageUrl(`/api/session/fixture/a?provider=${provider}`), null, `${provider} unexpectedly became worker-qualified`);
}
console.log('Session transcript worker cutover verification passed.');
