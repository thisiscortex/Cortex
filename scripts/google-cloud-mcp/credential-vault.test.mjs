import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { clearGoogleCloudGrant, migrateGoogleCloudCredentials, readAdc, readClient, saveClient, writeAdc } from './credentials.mjs';
import { initializeGoogleCloudCredentialVault, installGoogleCloudCredentialKey } from './credential-vault.mjs';
import { atomicWriteJson, googleCloudPaths } from './paths.mjs';

test('writes fail closed without the native key and legacy secrets are atomically sealed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'google-credential-vault-'));
  const paths = googleCloudPaths(dir);
  const client = { clientId: '123456789012-abcdefghijklmnopqrstuv.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-not-a-real-secret', projectId: 'cortex-test-only', audience: 'external-production' };
  const token = '1//this-is-only-a-test-fixture';
  const vaultState = globalThis[Symbol.for('cortex.googleAccount.credentialVault')];
  vaultState.key?.fill(0);
  vaultState.key = null;
  try {
    assert.equal(await initializeGoogleCloudCredentialVault(), false);
    assert.throws(() => saveClient(paths, client), { code: 'google_secure_storage_unavailable' });
    atomicWriteJson(paths.client, client);
    atomicWriteJson(paths.adc, { type: 'authorized_user', client_id: client.clientId,
      client_secret: client.clientSecret, refresh_token: token });
    assert.throws(() => readClient(paths), { code: 'google_secure_storage_unavailable' });
    assert.match(readFileSync(paths.client, 'utf8'), /GOCSPX-not-a-real-secret/);

    installGoogleCloudCredentialKey(randomBytes(32));
    migrateGoogleCloudCredentials(paths);
    for (const file of [paths.client, paths.adc]) {
      const disk = readFileSync(file, 'utf8');
      assert.equal(JSON.parse(disk).format, 'cortex-google-account/v1');
      assert.ok(!disk.includes(client.clientSecret));
      assert.ok(!disk.includes(token));
    }
    assert.deepEqual(readClient(paths), client);
    assert.equal(readAdc(paths).refresh_token, token);

    const copied = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { randomBytes } from 'node:crypto';
      import { installGoogleCloudCredentialKey } from ${JSON.stringify(new URL('./credential-vault.mjs', import.meta.url).href)};
      import { readClient } from ${JSON.stringify(new URL('./credentials.mjs', import.meta.url).href)};
      installGoogleCloudCredentialKey(randomBytes(32));
      try { readClient({ client: process.argv[1] }); process.exitCode = 1; }
      catch (error) { if (error.code !== 'google_credentials_unreadable') process.exitCode = 2; }
    `, paths.client], { encoding: 'utf8' });
    assert.equal(copied.status, 0, copied.stderr);

    // Cross-record swaps, edits and replacements fail closed.
    const adcCipher = readFileSync(paths.adc);
    writeFileSync(paths.adc, readFileSync(paths.client));
    assert.throws(() => readAdc(paths), { code: 'google_credentials_unreadable' });
    writeFileSync(paths.adc, adcCipher);
    writeAdc(paths, { client, refreshToken: token, email: 'test@example.com', scopes: [] });
    assert.deepEqual(clearGoogleCloudGrant(paths), ['adc', 'meta']);
    assert.equal(readAdc(paths), null);
    assert.deepEqual(readClient(paths), client);
  } finally {
    vaultState.key?.fill(0);
    vaultState.key = null;
    rmSync(dir, { recursive: true, force: true });
  }
});
