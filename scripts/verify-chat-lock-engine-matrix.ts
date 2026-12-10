import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_KINDS, type Engine, type EngineKind } from '../lib/engines/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-engine-matrix-'));
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_CHAT_LOCK_TEST_MODE = '1';

try {
  const service = await import('../lib/chat-lock/service');
  const store = await import('../lib/chat-lock/store');
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  for (const provider of ENGINE_KINDS) {
    const slug = `${provider}-project`;
    const sessionId = `${provider}-session`;
    const transcript = path.join(root, provider, 'session.jsonl');
    fs.mkdirSync(path.dirname(transcript), { recursive: true });
    fs.writeFileSync(transcript, `${provider} private fixture\n`, { mode: 0o600 });
    const digest = crypto.createHash('sha256').update(fs.readFileSync(transcript)).digest('hex');
    const engine: Engine = {
      kind: provider,
      listProjects: () => [{ slug, label: provider, sessions: [{ sessionId, title: provider, mtime: 1 }] }],
      readSession: () => ({ title: provider, messages: [{ role: 'user', text: `${provider} private fixture` }] }),
      runTurn: async () => ({ slug, sessionId, reply: '' }),
      getSessionFilePath: () => transcript,
      getSessionArtifactPaths: () => [transcript],
    };
    service.setChatLockTestEngine(provider as EngineKind, engine);
    const lock = await service.createChatLock({
      scope: 'session', provider, slug, sessionId, publicKeyPem: pair.publicKey,
      privateWrapper: { algorithm: 'aes-256-gcm+scrypt+device-v1', salt: '', iv: '', tag: '', ciphertext: '', scrypt: { N: 1, r: 1, p: 1 } },
      touchIdEnabled: false,
    });
    assert.equal(fs.existsSync(transcript), false, `${provider} plaintext must be removed`);
    const policy = store.readChatLockPolicy(lock.id)!;
    const dek = crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(policy.generation!.wrappedDek, 'base64'));
    await service.unlockChatLock(lock.id, dek.toString('base64'));
    assert.equal(service.readChatLockConversation({ provider, slug, sessionId })?.messages[0].text, `${provider} private fixture`);
    service.removeChatLock(lock.id); dek.fill(0);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(transcript)).digest('hex'), digest, `${provider} artifact must restore byte-exactly`);
  }
  console.log('chat lock seven-engine contract verification passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
