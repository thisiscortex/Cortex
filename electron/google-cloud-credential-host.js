const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REQUEST = 'cortex:google-cloud-key-request/v1';
const RESPONSE = 'cortex:google-cloud-key-response/v1';
const KEY_LENGTH = 32;

function storageError() {
  return Object.assign(new Error('Secure local storage is unavailable.'), { code: 'google_secure_storage_unavailable' });
}

function createGoogleCloudCredentialHost({ safeStorage, dataDir, scriptsDir }) {
  const root = path.join(dataDir, 'google-cloud');
  const keyFile = path.join(root, 'credentials', 'device-key.safe');
  const load = (file) => {
    if (!['credential-vault.mjs', 'paths.mjs', 'credentials.mjs'].includes(file)) throw storageError();
    return import(pathToFileURL(path.join(scriptsDir, 'google-cloud-mcp', file)).href);
  };
  // The asynchronous Linux provider can fall back independently of the
  // synchronous getSelectedStorageBackend(), so keep the verified keyring path.
  const asyncStorage = process.platform !== 'linux' && typeof safeStorage.isAsyncEncryptionAvailable === 'function'
    && typeof safeStorage.decryptStringAsync === 'function' && typeof safeStorage.encryptStringAsync === 'function';
  let pendingKey = null;

  async function wrapKey(key, replace) {
    const temporary = `${keyFile}.${randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
      const encoded = key.toString('base64');
      const wrapped = asyncStorage ? await safeStorage.encryptStringAsync(encoded) : safeStorage.encryptString(encoded);
      fs.writeFileSync(temporary, `${wrapped.toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
      if (replace) fs.renameSync(temporary, keyFile);
      else fs.linkSync(temporary, keyFile);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  async function readKey() {
    const stat = fs.lstatSync(keyFile);
    if (!stat.isFile() || stat.size > 16 * 1024) throw storageError();
    const wrapped = Buffer.from(fs.readFileSync(keyFile, 'ascii').trim(), 'base64');
    const decoded = asyncStorage ? await safeStorage.decryptStringAsync(wrapped) : { result: safeStorage.decryptString(wrapped) };
    if (decoded.isTemporarilyUnavailable || typeof decoded.result !== 'string') throw storageError();
    const key = Buffer.from(decoded.result, 'base64');
    if (key.length !== KEY_LENGTH) {
      key.fill(0);
      throw storageError();
    }
    if (decoded.shouldReEncrypt) {
      try { await wrapKey(key, true); } catch (error) { key.fill(0); throw error; }
    }
    return key;
  }

  async function loadDeviceKey() {
    try {
      const available = asyncStorage ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
      if (!available || (process.platform === 'linux'
        && !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend?.()))) throw storageError();
      try { return await readKey(); } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }

      // A lost key cannot be recreated for an existing encrypted vault.
      for (const name of ['client.json', 'adc.json']) {
        const file = path.join(path.dirname(keyFile), name);
        if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'))?.format === 'cortex-google-account/v1') throw storageError();
      }

      const key = randomBytes(KEY_LENGTH);
      try {
        try { await wrapKey(key, false); } catch (error) {
          if (error?.code !== 'EEXIST') throw error;
          return await readKey();
        }
        return Buffer.from(key);
      } finally {
        key.fill(0);
      }
    } catch {
      // A missing platform secret or a copy from another device must never
      // generate a replacement over unreadable credentials.
      throw storageError();
    }
  }

  function deviceKey() {
    if (!pendingKey) {
      pendingKey = loadDeviceKey().then(key => {
        // Each waiter copies these bytes before the shared buffer is cleared.
        setImmediate(() => key.fill(0));
        return key;
      }).finally(() => { pendingKey = null; });
    }
    return pendingKey.then(key => Buffer.from(key));
  }

  function attachUtilityProcess(child) {
    // This is only the private Electron ↔ utilityProcess channel, never a
    // renderer IPC handler or a loopback endpoint reachable by a provider.
    child.on('message', async (message) => {
      if (message?.type !== REQUEST) return;
      let key;
      try {
        key = await deviceKey();
        child.postMessage({ type: RESPONSE, key: Uint8Array.from(key) });
      } catch {
        try { child.postMessage({ type: RESPONSE, key: null }); } catch { /* server exited */ }
      } finally {
        key?.fill(0);
      }
    });
  }

  // Development only: `electron:dev` runs Next as a sibling process with no
  // parentPort. Deliver the same device key over loopback with the per-launch
  // token minted by scripts/electron-dev.js. Returns false when not enabled.
  async function deliverToDevelopmentServer(appUrl) {
    const token = String(process.env.ELECTRON_GOOGLE_VAULT_TOKEN || '');
    if (process.env.CORTEX_ELECTRON_DEV_INSTANCE !== '1' || !/^[a-f0-9]{64}$/.test(token)) return false;
    const target = new URL('/api/google-cloud/dev-vault-key', appUrl);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) return false;
    let key;
    try {
      key = await deviceKey();
      const response = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-cortex-google-vault-token': token },
        body: JSON.stringify({ key: key.toString('base64') }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      return response.status === 204;
    } catch {
      return false;
    } finally {
      key?.fill(0);
    }
  }

  async function openCredentials() {
    const [{ installGoogleCloudCredentialKey }, { googleCloudPaths }, credentials] = await Promise.all([
      load('credential-vault.mjs'), load('paths.mjs'), load('credentials.mjs'),
    ]);
    const key = await deviceKey();
    try { installGoogleCloudCredentialKey(key); } finally { key.fill(0); }
    return { credentials, paths: googleCloudPaths(root) };
  }

  function identity(client) {
    return client ? { clientId: client.clientId, projectId: client.projectId, audience: client.audience } : null;
  }

  async function saveClient(input) {
    const { credentials, paths } = await openCredentials();
    const client = credentials.validateClientInput({ clientId: input.clientId, clientSecret: input.clientSecret,
      projectId: input.projectId, audience: input.audience });
    const previous = credentials.readClient(paths);
    // Secret rotation is valid only for the same pinned OAuth client/project.
    // credentials.saveClient atomically seals the replacement and clears the
    // previous grant because that grant still embeds the retired secret.
    if (previous && (previous.clientId !== client.clientId || previous.projectId !== client.projectId)
      && input.replaceExisting !== true) {
      throw Object.assign(new Error('An existing Google connection needs attention.'), { code: 'google_existing_client' });
    }
    credentials.saveClient(paths, client);
    return identity(client);
  }

  async function readClientIdentity() {
    if (!fs.existsSync(path.join(path.dirname(keyFile), 'client.json'))) return null;
    const { credentials, paths } = await openCredentials();
    return identity(credentials.readClient(paths));
  }

  async function updateAudience({ clientId, projectId, audience }) {
    const { credentials, paths } = await openCredentials();
    const existing = credentials.readClient(paths);
    if (!existing || existing.clientId !== clientId || (existing.projectId && existing.projectId !== projectId)) {
      throw Object.assign(new Error('An existing Google connection needs attention.'), { code: 'google_existing_client' });
    }
    const client = credentials.validateClientInput({ clientId, clientSecret: existing.clientSecret, projectId, audience });
    credentials.saveClient(paths, client);
    return identity(client);
  }

  return { attachUtilityProcess, deliverToDevelopmentServer, saveClient, readClientIdentity, updateAudience };
}

module.exports = { createGoogleCloudCredentialHost };
