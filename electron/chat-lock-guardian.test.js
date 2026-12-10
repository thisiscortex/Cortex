'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { seal } = require('./chat-lock-guardian');

test('guardian public-seals stable plaintext after its owner disappears', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-guardian-'));
  try {
    const lockId = 'c'.repeat(32); const policyDir = path.join(root, 'policies', lockId); const sourceDir = path.join(root, 'provider');
    fs.mkdirSync(path.join(policyDir, 'generations'), { recursive: true }); fs.mkdirSync(sourceDir, { recursive: true });
    const source = path.join(sourceDir, 'session.jsonl'); fs.writeFileSync(source, '{"fixture":true}\n', { mode: 0o600 });
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const policyFile = path.join(policyDir, 'public.json');
    fs.writeFileSync(policyFile, JSON.stringify({ schemaVersion: 1, id: lockId, state: 'materialized', publicKeyPem: pair.publicKey, generation: { id: 'old' } }));
    await seal({ lockId, policyDir, policyFile, publicKeyPem: pair.publicKey, targets: [{ provider: 'claude', slug: 'slug', sessionId: 'session', title: 'Fixture', mtime: 1, directories: [], files: [{ absolutePath: source, mode: 0o600, mtimeMs: fs.statSync(source).mtimeMs }] }] });
    assert.equal(fs.existsSync(source), false);
    const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8'));
    assert.equal(policy.state, 'recovery_required'); assert.equal(policy.errorCode, 'chat_lock_guardian_sealed');
    assert.match(policy.generation.wrappedDek, /^[A-Za-z0-9+/=]+$/);
    assert(fs.existsSync(path.join(policyDir, 'generations', policy.generation.id, 'manifest.clcv')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
