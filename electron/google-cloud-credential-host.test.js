const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createGoogleCloudCredentialHost } = require('./google-cloud-credential-host');
const flush = () => new Promise(resolve => setImmediate(resolve));

test('utility handoff is private, uses the same wrapped key and fails closed on another device', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'google-credential-host-'));
  const scriptsDir = path.join(__dirname, '..', 'scripts');
  let savedKey;
  let canDecrypt = true;
  let wraps = 0;
  let asyncAvailabilityChecks = 0;
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    async isAsyncEncryptionAvailable() { asyncAvailabilityChecks += 1; return true; },
    encryptString(value) {
      wraps += 1;
      savedKey = value;
      return Buffer.from('wrapped-by-test-device');
    },
    decryptString(value) {
      if (!canDecrypt || value.toString() !== 'wrapped-by-test-device') throw new Error('Wrong device');
      return savedKey;
    },
    async encryptStringAsync(value) { return this.encryptString(value); },
    async decryptStringAsync(value) { return { result: this.decryptString(value) }; },
  };
  try {
    const messages = [];
    const child = new EventEmitter();
    child.postMessage = (value) => messages.push(value);
    const host = createGoogleCloudCredentialHost({ safeStorage, dataDir, scriptsDir });
    host.attachUtilityProcess(child);
    child.emit('message', { type: 'unknown' });
    assert.equal(messages.length, 0);
    child.emit('message', { type: 'cortex:google-cloud-key-request/v1' });
    child.emit('message', { type: 'cortex:google-cloud-key-request/v1' });
    await flush();
    assert.equal(messages.length, 2);
    assert.equal(messages[0].key.length, 32);
    assert.deepEqual(messages[0], messages[1]);
    assert.equal(wraps, 1);
    assert.equal(asyncAvailabilityChecks, process.platform === 'linux' ? 0 : 1);
    const file = path.join(dataDir, 'google-cloud', 'credentials', 'device-key.safe');
    const wrapped = readFileSync(file, 'utf8');
    assert.ok(!wrapped.includes(savedKey));

    const client = { clientId: '123456789012-abcdefghijklmnopqrstuv.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-not-a-real-secret', projectId: 'cortex-test-only', audience: 'external-production' };
    assert.deepEqual(await host.saveClient(client), { clientId: client.clientId, projectId: client.projectId, audience: client.audience });
    const rotated = { ...client, clientSecret: 'GOCSPX-different-secret' };
    assert.deepEqual(await host.saveClient(rotated), { clientId: client.clientId, projectId: client.projectId, audience: client.audience });
    const replacement = { ...rotated, clientId: '999999999999-differentclientid.apps.googleusercontent.com', projectId: 'another-project' };
    await assert.rejects(host.saveClient(replacement), { code: 'google_existing_client' });
    await assert.rejects(host.saveClient({ ...rotated, projectId: 'another-project' }), { code: 'google_existing_client' });
    assert.deepEqual(await host.saveClient({ ...replacement, replaceExisting: true }), {
      clientId: replacement.clientId, projectId: replacement.projectId, audience: replacement.audience,
    });
    assert.deepEqual(await host.readClientIdentity(), { clientId: replacement.clientId, projectId: replacement.projectId, audience: replacement.audience });
    await assert.rejects(host.updateAudience({ ...replacement, projectId: 'third-project', audience: 'internal' }), { code: 'google_existing_client' });
    assert.equal((await host.updateAudience({ ...replacement, audience: 'internal' })).audience, 'internal');
    assert.ok(!readFileSync(path.join(dataDir, 'google-cloud', 'credentials', 'client.json'), 'utf8').includes(replacement.clientSecret));

    canDecrypt = false;
    child.emit('message', { type: 'cortex:google-cloud-key-request/v1' });
    await flush();
    assert.equal(messages[2].key, null);
    assert.equal(readFileSync(file, 'utf8'), wrapped);
    await assert.rejects(host.saveClient(client), { code: 'google_secure_storage_unavailable' });
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
