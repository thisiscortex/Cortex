import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decryptChatLockFile, decryptChatLockJson, encryptChatLockFile, encryptChatLockJson, randomDataKey, wrapDataKey } from '../lib/chat-lock/crypto';
import { resolveChatLockBundle } from '../lib/chat-lock/artifacts';
import { targetDigest } from '../lib/chat-lock/store';
import type { Engine } from '../lib/engines/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-verify-'));
try {
  const source = path.join(root, 'provider', 'session.jsonl');
  fs.mkdirSync(path.dirname(source), { recursive: true });
  const payload = Buffer.concat([crypto.randomBytes(1024 * 1024 + 37), Buffer.from('\n{"type":"user","message":"fixture only"}\n')]);
  fs.writeFileSync(source, payload, { mode: 0o600 });
  const key = randomDataKey();
  const encrypted = path.join(root, 'vault', 'session.clcv');
  const restored = path.join(root, 'restored', 'session.jsonl');
  encryptChatLockFile(source, encrypted, key, 'artifact:fixture');
  decryptChatLockFile(encrypted, restored, key, 'artifact:fixture');
  assert.deepEqual(fs.readFileSync(restored), payload, 'streaming artifact round-trip changed bytes');
  assert.throws(() => decryptChatLockFile(encrypted, path.join(root, 'wrong-aad'), key, 'artifact:wrong'), /identity|authenticate/i);

  const corrupt = path.join(root, 'vault', 'corrupt.clcv');
  const bytes = fs.readFileSync(encrypted); bytes[Math.floor(bytes.length / 2)] ^= 0xff; fs.writeFileSync(corrupt, bytes);
  assert.throws(() => decryptChatLockFile(corrupt, path.join(root, 'corrupt-out'), key, 'artifact:fixture'));

  const jsonFile = path.join(root, 'vault', 'manifest.clcv');
  const manifest = { schemaVersion: 1, targets: [{ provider: 'claude', sessionId: 'fixture' }] };
  encryptChatLockJson(manifest, jsonFile, key, 'manifest:fixture');
  assert.deepEqual(decryptChatLockJson(jsonFile, key, 'manifest:fixture'), manifest);

  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const wrapped = Buffer.from(wrapDataKey(pair.publicKey, key), 'base64');
  const unwrapped = crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, wrapped);
  assert.deepEqual(unwrapped, key, 'public sealing key did not round-trip the generation key');

  const fakeEngine = { getSessionArtifactPaths: () => [path.dirname(source)] } as unknown as Engine;
  const bundle = resolveChatLockBundle(fakeEngine, 'slug', 'session');
  assert.equal(bundle.files.length, 1); assert.equal(bundle.files[0].absolutePath, fs.realpathSync(source));
  if (process.platform !== 'win32') {
    const link = path.join(path.dirname(source), 'linked.jsonl'); fs.symlinkSync(source, link);
    assert.throws(() => resolveChatLockBundle(fakeEngine, 'slug', 'session'), /symlink/i);
    fs.rmSync(link);
  }

  const digest = targetDigest('home-key', 'claude', 'session-id');
  assert.match(digest, /^[a-f0-9]{64}$/); assert(!digest.includes('session-id'));
  key.fill(0); unwrapped.fill(0);
  console.log('verify:chat-lock OK');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
