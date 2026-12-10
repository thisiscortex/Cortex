import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const REQUEST = 'cortex:google-cloud-key-request/v1';
const RESPONSE = 'cortex:google-cloud-key-response/v1';
const FORMAT = 'cortex-google-account/v1';
const KEY_LENGTH = 32;
const stateKey = Symbol.for('cortex.googleAccount.credentialVault');
const state = globalThis[stateKey] ??= { key: null, pending: null };

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function unavailable() {
  return failure('google_secure_storage_unavailable', 'Secure local storage is unavailable.');
}

/** Internal only. Callers are the native host, its consent helper, and fixtures. */
export function installGoogleCloudCredentialKey(bytes) {
  if (!ArrayBuffer.isView(bytes) || bytes.byteLength !== KEY_LENGTH) throw unavailable();
  const key = Buffer.from(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (state.key) {
    if (!state.key.equals(key)) {
      key.fill(0);
      throw unavailable();
    }
    key.fill(0);
    return;
  }
  state.key = key;
}

/** Only the packaged Next utility process has the private Electron parent port. */
export function initializeGoogleCloudCredentialVault() {
  if (state.key) return Promise.resolve(true);
  if (state.pending) return state.pending;
  const port = process.parentPort;
  if (!port) return waitForDevelopmentKey();
  state.pending = new Promise((resolve) => {
    let timeout;
    function finish(ready) {
      clearTimeout(timeout);
      port.off('message', receive);
      resolve(ready);
    }
    function receive(event) {
      if (event.data?.type !== RESPONSE) return;
      const key = event.data.key;
      try {
        installGoogleCloudCredentialKey(key);
        finish(true);
      } catch {
        finish(false);
      } finally {
        if (ArrayBuffer.isView(key)) new Uint8Array(key.buffer, key.byteOffset, key.byteLength).fill(0);
      }
    }
    timeout = setTimeout(() => finish(false), 15_000);
    port.on('message', receive);
    try { port.postMessage({ type: REQUEST }); } catch { finish(false); }
  }).finally(() => { state.pending = null; });
  return state.pending;
}

/**
 * `electron:dev` runs Next as a sibling process with no parentPort. Electron
 * main delivers the key to /api/google-cloud/dev-vault-key once Next answers,
 * so a request that arrives first waits briefly. Packaged and plain `next dev`
 * launches have no per-launch token and stay unavailable.
 */
export function isDevelopmentVaultDeliveryEnabled(env = process.env) {
  return env.NODE_ENV !== 'production' && env.CORTEX_ELECTRON_DEV_INSTANCE === '1'
    && /^[a-f0-9]{64}$/.test(env.ELECTRON_GOOGLE_VAULT_TOKEN || '');
}

function waitForDevelopmentKey(timeoutMs = 15_000) {
  if (!isDevelopmentVaultDeliveryEnabled()) return Promise.resolve(false);
  state.pending = new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      if (state.key) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 100);
    };
    check();
  }).finally(() => { state.pending = null; });
  return state.pending;
}

/** Private, temporary copy for the one-use pipe to the detached consent helper. */
export function copyGoogleCloudCredentialKey() {
  if (!state.key) throw unavailable();
  return Buffer.from(state.key);
}

export async function readGoogleCloudCredentialKeyFromStdin(input = process.stdin) {
  const key = Buffer.alloc(KEY_LENGTH);
  let size = 0;
  const timer = setTimeout(() => input.destroy(unavailable()), 2500);
  try {
    for await (const chunk of input) {
      if (!Buffer.isBuffer(chunk) || size + chunk.length > key.length) throw unavailable();
      chunk.copy(key, size);
      size += chunk.length;
      chunk.fill(0);
    }
    if (size !== key.length) throw unavailable();
    installGoogleCloudCredentialKey(key);
  } finally {
    clearTimeout(timer);
    key.fill(0);
  }
}

export function isSealedGoogleCloudCredential(value) {
  return value?.format === FORMAT;
}

export function sealGoogleCloudCredential(kind, value) {
  if (!state.key) throw unavailable();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', state.key, iv);
  cipher.setAAD(Buffer.from(`${FORMAT}/${kind}`));
  const data = Buffer.from(JSON.stringify(value), 'utf8');
  try {
    const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
    return { format: FORMAT, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  } finally {
    data.fill(0);
  }
}

export function openGoogleCloudCredential(kind, value) {
  if (!state.key) throw unavailable();
  let data;
  try {
    const iv = Buffer.from(value.iv, 'base64');
    const tag = Buffer.from(value.tag, 'base64');
    if (!isSealedGoogleCloudCredential(value) || iv.length !== 12 || tag.length !== 16) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', state.key, iv);
    decipher.setAAD(Buffer.from(`${FORMAT}/${kind}`));
    decipher.setAuthTag(tag);
    data = Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]);
    return JSON.parse(data.toString('utf8'));
  } catch {
    throw failure('google_credentials_unreadable', 'Secure local credentials could not be opened.');
  } finally {
    data?.fill(0);
  }
}
