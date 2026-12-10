import type { Engine, RunTurnInput } from '../lib/engines/types';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatLockTiming } from '../lib/chat-lock/service';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-service-'));
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_CHAT_LOCK_TEST_MODE = '1';

try {
  const transcript = path.join(root, 'provider', 'session.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const rows: Array<{ role: 'user' | 'assistant'; text: string }> = [{ role: 'user', text: 'private fixture prompt' }, { role: 'assistant', text: 'private fixture answer' }];
  const persist = () => fs.writeFileSync(transcript, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', { mode: 0o600 });
  persist();
  const engine = {
    kind: 'claude' as const,
    listProjects: () => [{ slug: 'fixture-project', label: 'Fixture Project', sessions: [{ sessionId: 'fixture-session', title: 'Fixture Chat', mtime: 1 }] }],
    readSession: () => ({ title: 'Fixture Chat', messages: rows.map((row, index) => ({ ...row, timestamp: new Date(index).toISOString() })) }),
    runTurn: async () => ({ slug: 'fixture-project', sessionId: 'fixture-session', reply: '' }),
    getSessionFilePath: () => transcript,
    getSessionArtifactPaths: () => [transcript],
  };
  const { withChatLock } = await import('../lib/chat-lock/engine-policy');
  const service = await import('../lib/chat-lock/service');
  const history = await import('../lib/voice/history-store');
  const voiceFile = history.voiceHistoryFile('claude', 'fixture-session');
  const voiceTarget = { provider: 'claude' as const, slug: 'fixture-project', sessionId: 'fixture-session' };
  history.appendVoiceHistoryFile(voiceFile, { id: 'before-lock', role: 'user', text: 'private voice before lock', timestamp: 1 });
  const store = await import('../lib/chat-lock/store');
  const timings: ChatLockTiming[] = [];
  service.setChatLockTestEngine('claude', engine);
  service.setChatLockTimingObserverForTest((timing) => timings.push(timing));
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const lock = await service.createChatLock({ scope: 'session', provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session', publicKeyPem: pair.publicKey,
    privateWrapper: { algorithm: 'aes-256-gcm+scrypt+device-v1', salt: '', iv: '', tag: '', ciphertext: '', scrypt: { N: 1, r: 1, p: 1 } }, touchIdEnabled: false });
  assert.equal(lock.state, 'sealed'); assert.equal(fs.existsSync(transcript), false);
  assert.equal(fs.existsSync(voiceFile), false, 'locking removes ordinary voice plaintext');
  assert.throws(() => service.readChatLockVoiceHistory(voiceTarget), /Unlock/);
  assert.throws(() => service.readChatLockConversation({ provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session' }), /Unlock/);
  const policy = store.readChatLockPolicy(lock.id)!;
  const { GET: subagentRegistryGet } = await import('../app/api/session/[slug]/[sessionId]/subagents/route');
  const { GET: subagentPageGet } = await import('../app/api/session/[slug]/[sessionId]/subagents/[agentId]/page/route');
  const registryResponse = () => subagentRegistryGet(
    new Request('http://cortex.local/api/session/fixture-project/fixture-session/subagents?provider=claude'),
    { params: Promise.resolve({ slug: 'fixture-project', sessionId: 'fixture-session' }) },
  );
  const pageResponse = () => subagentPageGet(
    new Request('http://cortex.local/api/session/fixture-project/fixture-session/subagents/child-fixture/page?provider=claude'),
    { params: Promise.resolve({ slug: 'fixture-project', sessionId: 'fixture-session', agentId: 'child-fixture' }) },
  );
  assert.equal((await registryResponse()).status, 423, 'sealed parent blocks child registry reads');
  assert.equal((await pageResponse()).status, 423, 'sealed parent blocks child transcript reads');
  store.writeChatLockPolicy({ ...policy, state: 'recovery_required', errorCode: 'chat_lock_plaintext_cleanup_failed' });
  assert.equal((await registryResponse()).status, 423, 'recovery-required parent blocks child registry reads');
  assert.equal((await pageResponse()).status, 423, 'recovery-required parent blocks child transcript reads');
  store.writeChatLockPolicy(policy);
  const dek = crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(policy.generation!.wrappedDek, 'base64'));
  const unlocked = await service.unlockChatLock(lock.id, dek.toString('base64')); assert.equal(unlocked.state, 'unlocked');
  assert.notEqual((await registryResponse()).status, 423, 'unlocked lease passes the child registry privacy gate');
  assert.notEqual((await pageResponse()).status, 423, 'unlocked lease passes the child transcript privacy gate');
  assert.equal(service.readChatLockConversation({ provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session' })?.messages[0].text, 'private fixture prompt');
  assert.equal(service.readChatLockVoiceHistory(voiceTarget)?.[0].text, 'private voice before lock');
  service.appendChatLockVoiceHistory(voiceTarget, { id: 'read-only-voice', role: 'assistant', text: 'voice under read lease', timestamp: 2 });
  assert.equal(fs.existsSync(transcript), false, 'voice recording cannot materialize provider files during a read-only unlock');
  assert.equal(fs.existsSync(voiceFile), false, 'voice under a read-only unlock stays encrypted');
  await service.lockChatNow(lock.id);
  await service.unlockChatLock(lock.id, dek.toString('base64'));
  assert.equal(service.readChatLockVoiceHistory(voiceTarget)?.length, 2, 'voice survives revoke and decrypt of the encrypted manifest');
  await service.withMaterializedChatLock({ provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session' }, async () => {
    assert.equal(fs.existsSync(transcript), true);
    assert.equal(history.readVoiceHistoryFile(voiceFile).length, 2, 'provider materialization preserves read-only voice history for public-key crash recovery');
    service.appendChatLockVoiceHistory(voiceTarget, { id: 'write-lease-voice', role: 'assistant', text: 'voice during provider work', timestamp: 3 });
    assert.equal(history.readVoiceHistoryFile(voiceFile).length, 3, 'a provider write window includes voice derivatives for crash recovery');
    rows.push({ role: 'assistant', text: 'new sealed answer' }); persist();
  });
  // A locked chat's turn must not keep its process alive with the history in memory.
  const heldInputs: RunTurnInput[] = [];
  const lockedEngine = withChatLock({ kind: 'claude', runTurn: async (input: RunTurnInput) => { heldInputs.push(input); return { slug: 'fixture-project', sessionId: 'fixture-session', reply: '' }; } } as unknown as Engine);
  await lockedEngine.runTurn({ slug: 'fixture-project', sessionId: 'fixture-session', prompt: 'x', holdProcess: true });
  assert.equal(heldInputs[0].holdProcess, false, 'a locked chat never holds its process');
  assert.equal(fs.existsSync(transcript), false);
  assert.equal(service.readChatLockConversation({ provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session' })?.messages.at(-1)?.text, 'new sealed answer');
  await service.lockChatNow(lock.id);
  assert.throws(() => service.readChatLockConversation({ provider: 'claude', slug: 'fixture-project', sessionId: 'fixture-session' }), /Unlock/);
  const next = store.readChatLockPolicy(lock.id)!;
  const nextDek = crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(next.generation!.wrappedDek, 'base64'));
  await service.unlockChatLock(lock.id, nextDek.toString('base64')); service.removeChatLock(lock.id);
  assert.equal(fs.existsSync(transcript), true); assert.match(fs.readFileSync(transcript, 'utf8'), /new sealed answer/);
  assert.equal(history.readVoiceHistoryFile(voiceFile).length, 3, 'Remove lock preserves all protected voice turns');
  assert(timings.some((timing) => timing.operation === 'create' && timing.phase === 'seal-targets'));
  assert(timings.some((timing) => timing.operation === 'unlock' && timing.phase === 'decrypt-manifest'));
  assert(timings.some((timing) => timing.operation === 'materialize' && timing.phase === 'decrypt-artifacts'));
  for (const timing of timings) {
    assert.deepEqual(Object.keys(timing).sort().filter((key) => !['operation', 'phase', 'durationMs', 'targets', 'files', 'bytes'].includes(key)), []);
    assert(Number.isFinite(timing.durationMs) && timing.durationMs >= 0);
  }
  dek.fill(0); nextDek.fill(0);
  console.log('verify:chat-lock-service OK');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
