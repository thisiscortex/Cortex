import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatLockTiming } from '../../lib/chat-lock/service';

const numberArg = (name: string, fallback: number): number => {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? Number(process.argv[index + 1]) : fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`Invalid ${name}.`);
  return value;
};

const targetCount = numberArg('--targets', 1);
const bytesPerTarget = numberArg('--bytes-per-target', 256 * 1024);
const messageCount = numberArg('--messages', 20);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-bench-'));
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_CHAT_LOCK_TEST_MODE = '1';

try {
  const providerDir = path.join(root, 'provider');
  fs.mkdirSync(providerDir, { recursive: true });
  const sessions = Array.from({ length: targetCount }, (_, index) => ({
    sessionId: `fixture-session-${index}`,
    title: `Fixture ${index}`,
    mtime: index + 1,
  }));
  const files = new Map<string, string>();
  const expectedHashes = new Map<string, string>();
  for (const session of sessions) {
    const file = path.join(providerDir, `${session.sessionId}.jsonl`);
    const seed = Buffer.from(`${session.sessionId}\n`);
    const fd = fs.openSync(file, 'w', 0o600);
    try {
      let written = 0;
      while (written < bytesPerTarget) {
        const chunk = seed.subarray(0, Math.min(seed.length, bytesPerTarget - written));
        fs.writeSync(fd, chunk); written += chunk.length;
      }
    } finally { fs.closeSync(fd); }
    files.set(session.sessionId, file);
    expectedHashes.set(session.sessionId, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  }
  const messages = Array.from({ length: messageCount }, (_, index) => ({
    role: index % 2 ? 'assistant' as const : 'user' as const,
    text: `fixture-message-${index}`,
    timestamp: new Date(index).toISOString(),
  }));
  const engine = {
    kind: 'claude' as const,
    listProjects: () => [{ slug: 'fixture-project', label: 'Fixture Project', sessions }],
    readSession: (_slug: string, sessionId: string) => ({ title: `Fixture ${sessionId}`, messages }),
    runTurn: async () => ({ slug: 'fixture-project', sessionId: sessions[0].sessionId, reply: '' }),
    getSessionFilePath: (_slug: string, sessionId: string) => files.get(sessionId) || null,
    getSessionArtifactPaths: (_slug: string, sessionId: string) => files.has(sessionId) ? [files.get(sessionId)!] : [],
  };
  const service = await import('../../lib/chat-lock/service');
  const store = await import('../../lib/chat-lock/store');
  const phases: ChatLockTiming[] = [];
  service.setChatLockTestEngine('claude', engine);
  service.setChatLockTimingObserverForTest((timing) => phases.push(timing));
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const measure = async <T>(work: () => Promise<T> | T) => {
    const started = performance.now(); const value = await work();
    return { value, durationMs: performance.now() - started };
  };
  const created = await measure(() => service.createChatLock({
    scope: targetCount === 1 ? 'session' : 'project', provider: 'claude', slug: 'fixture-project',
    ...(targetCount === 1 ? { sessionId: sessions[0].sessionId } : {}), publicKeyPem: pair.publicKey,
    privateWrapper: { algorithm: 'aes-256-gcm+scrypt+device-v1', salt: '', iv: '', tag: '', ciphertext: '', scrypt: { N: 1, r: 1, p: 1 } },
    touchIdEnabled: false,
  }));
  assert.equal(created.value.state, 'sealed');
  for (const file of files.values()) assert.equal(fs.existsSync(file), false);
  const unwrap = () => {
    const policy = store.readChatLockPolicy(created.value.id)!;
    return crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(policy.generation!.wrappedDek, 'base64'));
  };
  let dek = unwrap();
  const unlocked = await measure(() => service.unlockChatLock(created.value.id, dek.toString('base64')));
  dek.fill(0);
  const locked = await measure(() => service.lockChatNow(created.value.id));
  dek = unwrap();
  await service.unlockChatLock(created.value.id, dek.toString('base64')); dek.fill(0);
  const removed = await measure(() => service.removeChatLock(created.value.id));
  for (const session of sessions) {
    const file = files.get(session.sessionId)!;
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), expectedHashes.get(session.sessionId));
  }
  console.log(JSON.stringify({
    schemaVersion: 1, targetCount, bytesPerTarget, messageCount,
    sourceBytes: targetCount * bytesPerTarget,
    operations: { createMs: created.durationMs, unlockMs: unlocked.durationMs, lockMs: locked.durationMs, removeMs: removed.durationMs },
    phases,
  }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
