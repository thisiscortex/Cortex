'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { isExactMainTopFrame } = require('./task-notification-permission-main');

const IPC = Object.freeze({
  status: 'chat-lock:status', create: 'chat-lock:create', unlockPin: 'chat-lock:unlock-pin',
  unlockTouchId: 'chat-lock:unlock-touch-id', lock: 'chat-lock:lock', remove: 'chat-lock:remove',
  delete: 'chat-lock:delete', focus: 'chat-lock:focus', capabilities: 'chat-lock:capabilities',
});
const PIN = /^(?:\d{4}|\d{6})$/;
const LOCK_ID = /^[a-f0-9]{32}$/;
const MAX_COOLDOWN_MS = 5 * 60_000;
const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1 });

function exactObject(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw Object.assign(new Error('Invalid chat lock request.'), { code: 'chat_lock_invalid' });
  }
  return value;
}

function atomicWrite(fsImpl, file, value) {
  fsImpl.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fsImpl.writeFileSync(temporary, value, { mode: 0o600, flag: 'wx' });
    fsImpl.renameSync(temporary, file);
    try { fsImpl.chmodSync(file, 0o600); } catch {}
  } finally { try { fsImpl.rmSync(temporary, { force: true }); } catch {} }
}

function createChatLockController({ app, ipcMain, safeStorage, systemPreferences, getAppUrl, getMainWindow, isTrustedSecondarySender = () => false, notifySecondary = () => {}, fs: fsImpl = fs }) {
  const token = String(process.env.ELECTRON_CHAT_LOCK_TOKEN || '');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Chat lock host token is unavailable.');
  const root = path.join(app.getPath('userData'), 'chat-lock');
  const secretFile = path.join(root, 'device-secret.safe');
  const timers = new Map();
  const guardians = new Map();
  const focusedSurfaces = new Map();
  const observedSenders = new Set();

  const assertSender = (event) => {
    if (!isExactMainTopFrame(event, () => getMainWindow?.()?.webContents ?? null, getAppUrl) && !isTrustedSecondarySender(event)) throw Object.assign(new Error('Chat lock is available only in a trusted Cortex chat surface.'), { code: 'chat_lock_forbidden' });
  };
  const privateHeaders = { 'content-type': 'application/json', 'x-cortex-chat-lock-token': token };
  async function api(action, payload = {}) {
    const response = await fetch(new URL('/api/chat-lock/private', getAppUrl()), { method: 'POST', headers: privateHeaders, body: JSON.stringify({ action, ...payload }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || 'Chat lock operation failed.'), { code: body.code || 'chat_lock_failed' });
    return body;
  }
  // A pooled connection can be closed by the standalone server just as
  // Electron quits. Use a fresh socket for this state-changing request. A
  // lost response does not prove the request is safe to send a second time.
  let lockingAll = null;
  function lockAll() {
    if (lockingAll) return lockingAll;
    lockingAll = new Promise((resolve, reject) => {
      const url = new URL('/api/chat-lock/private', getAppUrl());
      const request = http.request(url, {
        method: 'POST', headers: privateHeaders, agent: false,
      }, (response) => {
        let json = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { json += chunk; });
        response.once('error', reject);
        response.once('end', () => {
          try {
            if (response.statusCode !== 200) throw new Error(`Chat lock failed (HTTP ${response.statusCode}).`);
            const result = JSON.parse(json);
            if (!Array.isArray(result?.locks)) throw new Error('Invalid chat lock response.');
            for (const lock of result.locks) if (lock.state === 'sealed') stopGuardian(lock.id);
            resolve(result);
          } catch (error) { reject(error); }
        });
      });
      request.once('error', reject);
      request.end(JSON.stringify({ action: 'lock-all' }));
    }).finally(() => { lockingAll = null; });
    return lockingAll;
  }
  function scheduleAutoLock(lockId, minutes = 15) {
    const old = timers.get(lockId); if (old) clearTimeout(old);
    const timer = setTimeout(() => { timers.delete(lockId); void changed(() => api('lock', { lockId })); }, minutes * 60_000);
    timer.unref?.(); timers.set(lockId, timer);
  }
  async function keyMaterial(lockId) {
    const url = new URL('/api/chat-lock/private', getAppUrl()); url.searchParams.set('lockId', lockId);
    const response = await fetch(url, { headers: { 'x-cortex-chat-lock-token': token } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || 'Encrypted key material is unavailable.'), { code: body.code || 'chat_lock_failed' });
    return body;
  }
  async function status() {
    const response = await fetch(new URL('/api/chat-lock/private', getAppUrl()), { headers: { 'x-cortex-chat-lock-token': token } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(body.locks)) throw new Error('Chat lock status is unavailable.');
    return body.locks;
  }
  function secureStorageAvailable() {
    if (!safeStorage?.isEncryptionAvailable?.()) return false;
    return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }
  function deviceSecret() {
    if (!secureStorageAvailable()) throw Object.assign(new Error('Secure OS storage is required for chat lock.'), { code: 'chat_lock_secure_storage_unavailable' });
    try {
      const encrypted = Buffer.from(fsImpl.readFileSync(secretFile, 'utf8').trim(), 'base64');
      const secret = Buffer.from(safeStorage.decryptString(encrypted), 'base64');
      if (secret.length === 32) return secret;
    } catch {}
    const secret = crypto.randomBytes(32);
    atomicWrite(fsImpl, secretFile, safeStorage.encryptString(secret.toString('base64')).toString('base64'));
    return secret;
  }
  async function deriveKek(pin, salt, parameters = SCRYPT) {
    const secret = deviceSecret();
    let pinKey;
    try {
      pinKey = await new Promise((resolve, reject) => {
        crypto.scrypt(pin, salt, 32, { ...parameters, maxmem: 64 * 1024 * 1024 }, (error, key) => {
          if (error) reject(error); else resolve(key);
        });
      });
      try { return Buffer.from(crypto.hkdfSync('sha256', Buffer.concat([pinKey, secret]), salt, Buffer.from('cortex-chat-lock-v1'), 32)); }
      finally { pinKey.fill(0); }
    } finally { secret.fill(0); }
  }
  async function wrapPrivateKey(privateKeyPem, pin) {
    const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12); const key = await deriveKek(pin, salt);
    try {
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from('cortex-chat-lock-private-v1'));
      const ciphertext = Buffer.concat([cipher.update(privateKeyPem, 'utf8'), cipher.final()]);
      return { algorithm: 'aes-256-gcm+scrypt+device-v1', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64'), scrypt: SCRYPT };
    } finally { key.fill(0); }
  }
  async function unwrapPrivateKey(wrapper, pin) {
    const salt = Buffer.from(String(wrapper.salt || ''), 'base64'); const iv = Buffer.from(String(wrapper.iv || ''), 'base64');
    if (salt.length !== 16 || iv.length !== 12 || wrapper.algorithm !== 'aes-256-gcm+scrypt+device-v1') throw new Error('Invalid private key wrapper.');
    const key = await deriveKek(pin, salt, wrapper.scrypt);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv); decipher.setAAD(Buffer.from('cortex-chat-lock-private-v1')); decipher.setAuthTag(Buffer.from(String(wrapper.tag || ''), 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(String(wrapper.ciphertext || ''), 'base64')), decipher.final()]);
    } finally { key.fill(0); }
  }
  const runtimeDir = (lockId) => path.join(root, 'policies', lockId);
  const attemptsFile = (lockId) => path.join(runtimeDir(lockId), 'pin-attempts.safe');
  const biometricFile = (lockId) => path.join(runtimeDir(lockId), 'biometric-private-key.safe');
  const recoveryFile = (lockId) => path.join(runtimeDir(lockId), 'recovery-route.safe');
  const cancelFile = (lockId) => path.join(runtimeDir(lockId), 'guardian.cancel');
  function stopGuardian(lockId) {
    const timer = timers.get(lockId); if (timer) clearTimeout(timer); timers.delete(lockId);
    const file = cancelFile(lockId); fsImpl.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { fsImpl.writeFileSync(file, `${Date.now()}\n`, { mode: 0o600 }); } catch {}
    const pid = guardians.get(lockId); if (pid) try { process.kill(pid, 'SIGTERM'); } catch {}
    guardians.delete(lockId);
  }
  function startGuardian(lockId, recovery) {
    stopGuardian(lockId); fsImpl.rmSync(cancelFile(lockId), { force: true });
    const handoffFile = path.join(runtimeDir(lockId), `guardian-${crypto.randomUUID()}.json`);
    atomicWrite(fsImpl, handoffFile, `${JSON.stringify({ ...recovery, ownerPid: process.pid, cancelFile: cancelFile(lockId) })}\n`);
    const env = { ELECTRON_RUN_AS_NODE: '1' };
    for (const key of ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'SystemRoot', 'WINDIR']) if (process.env[key]) env[key] = process.env[key];
    const child = spawn(process.execPath, [path.join(__dirname, 'chat-lock-guardian.js'), handoffFile], { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.once('error', () => {}); child.unref(); guardians.set(lockId, child.pid);
  }
  function saveSafeJson(file, value) { atomicWrite(fsImpl, file, safeStorage.encryptString(JSON.stringify(value)).toString('base64')); }
  function readSafeJson(file) { return JSON.parse(safeStorage.decryptString(Buffer.from(fsImpl.readFileSync(file, 'utf8').trim(), 'base64'))); }
  function attempts(lockId) {
    try {
      const value = readSafeJson(attemptsFile(lockId));
      if (Number.isInteger(value.failures) && Number.isFinite(value.notBefore)) return value;
    } catch {}
    const value = { failures: 8, notBefore: Date.now() + MAX_COOLDOWN_MS };
    saveSafeJson(attemptsFile(lockId), value); return value;
  }
  function requireAttempt(lockId) {
    const value = attempts(lockId); const remainingMs = Math.max(0, value.notBefore - Date.now());
    if (remainingMs > 0) throw Object.assign(new Error(`Try again in ${Math.ceil(remainingMs / 1000)} seconds.`), { code: 'chat_lock_pin_backoff', retryAfterMs: remainingMs });
  }
  function failedAttempt(lockId) {
    const current = attempts(lockId); const failures = Math.min(20, current.failures + 1);
    const delays = [0, 1000, 2000, 5000, 15000, 60000, MAX_COOLDOWN_MS];
    saveSafeJson(attemptsFile(lockId), { failures, notBefore: Date.now() + delays[Math.min(failures, delays.length - 1)] });
  }
  function clearAttempts(lockId) { saveSafeJson(attemptsFile(lockId), { failures: 0, notBefore: 0 }); }
  function unwrapDek(privateKeyPem, wrappedDek) {
    return crypto.privateDecrypt({ key: privateKeyPem, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(wrappedDek, 'base64'));
  }
  async function create(input) {
    const value = exactObject(input, ['scope', 'provider', 'slug', 'sessionId', 'pin', 'confirmPin', 'touchId', 'autoLockMinutes']);
    if (!PIN.test(value.pin) || value.pin !== value.confirmPin) throw Object.assign(new Error('Enter matching 4- or 6-digit PINs.'), { code: 'chat_lock_pin_invalid' });
    if (!['session', 'project'].includes(value.scope) || typeof value.provider !== 'string' || typeof value.slug !== 'string') throw new Error('Invalid chat lock target.');
    const pair = await new Promise((resolve, reject) => {
      crypto.generateKeyPair('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }, (error, publicKey, privateKey) => {
        if (error) reject(error); else resolve({ publicKey, privateKey });
      });
    });
    const privateWrapper = await wrapPrivateKey(pair.privateKey, value.pin);
    const body = await api('create', { scope: value.scope, provider: value.provider, slug: value.slug, sessionId: value.sessionId, publicKeyPem: pair.publicKey, privateWrapper, touchIdEnabled: value.touchId === true, autoLockMinutes: value.autoLockMinutes });
    const lockId = body.lock?.id;
    if (!LOCK_ID.test(lockId || '')) throw new Error('Chat lock returned an invalid identity.');
    clearAttempts(lockId);
    if (value.touchId === true) atomicWrite(fsImpl, biometricFile(lockId), safeStorage.encryptString(pair.privateKey).toString('base64'));
    return body.lock;
  }
  async function unlockPin(lockId, pin) {
    if (!LOCK_ID.test(lockId) || !PIN.test(pin)) throw Object.assign(new Error('Enter the 4- or 6-digit PIN.'), { code: 'chat_lock_pin_invalid' });
    requireAttempt(lockId);
    const material = await keyMaterial(lockId); let privateKey; let dek;
    try { privateKey = await unwrapPrivateKey(material.privateWrapper, pin); dek = unwrapDek(privateKey, material.wrappedDek); }
    catch { privateKey?.fill(0); failedAttempt(lockId); throw Object.assign(new Error('Incorrect PIN.'), { code: 'chat_lock_pin_incorrect' }); }
    try { const result = await api('unlock', { lockId, dek: dek.toString('base64') }); clearAttempts(lockId); if (result.recovery) { saveSafeJson(recoveryFile(lockId), result.recovery); startGuardian(lockId, result.recovery); } scheduleAutoLock(lockId, result.lock?.autoLockMinutes); return result.lock; }
    finally { dek.fill(0); privateKey.fill(0); }
  }
  async function unlockTouchId(lockId) {
    if (!LOCK_ID.test(lockId) || process.platform !== 'darwin' || !systemPreferences.canPromptTouchID?.()) throw Object.assign(new Error('Touch ID is unavailable.'), { code: 'chat_lock_touch_id_unavailable' });
    await systemPreferences.promptTouchID('Unlock this Cortex conversation');
    const privateKey = Buffer.from(safeStorage.decryptString(Buffer.from(fsImpl.readFileSync(biometricFile(lockId), 'utf8').trim(), 'base64')), 'utf8');
    let dek;
    try { const material = await keyMaterial(lockId); dek = unwrapDek(privateKey, material.wrappedDek); }
    catch (error) { privateKey.fill(0); throw error; }
    try { const result = await api('unlock', { lockId, dek: dek.toString('base64') }); clearAttempts(lockId); if (result.recovery) { saveSafeJson(recoveryFile(lockId), result.recovery); startGuardian(lockId, result.recovery); } scheduleAutoLock(lockId, result.lock?.autoLockMinutes); return result.lock; }
    finally { dek.fill(0); privateKey.fill(0); }
  }
  function emitChanged() { const window = getMainWindow?.(); if (window && !window.isDestroyed()) window.webContents.send('chat-lock:changed'); notifySecondary('chat-lock:changed'); }
  async function changed(work) { const result = await work(); emitChanged(); return result; }
  async function remove(lockId, pin) { await unlockPin(lockId, pin); await api('remove', { lockId }); stopGuardian(lockId); fsImpl.rmSync(runtimeDir(lockId), { recursive: true, force: true }); }
  async function deleteEncrypted(lockId) { await api('delete', { lockId, confirm: 'delete-encrypted-chat' }); stopGuardian(lockId); fsImpl.rmSync(runtimeDir(lockId), { recursive: true, force: true }); }
  async function recoverAll() {
    const locks = await status();
    for (const lock of locks) {
      if (!['materialized', 'pending_seal', 'recovery_required'].includes(lock.state)) continue;
      try {
        const recovery = readSafeJson(recoveryFile(lock.id));
        await api('recover', { lockId: lock.id, recovery });
        fsImpl.rmSync(recoveryFile(lock.id), { force: true });
      } catch {
        // Keep the policy recovery-required and the workspace closed to it.
      }
    }
    return status();
  }
  async function setFocused(event, input) {
    const value = exactObject(input, ['lockId', 'focused']); const lockId = value.lockId;
    if (!LOCK_ID.test(lockId || '') || typeof value.focused !== 'boolean') throw new Error('Invalid chat focus state.');
    const senderId = event.sender.id;
    let surfaces = focusedSurfaces.get(lockId);
    if (!surfaces) { surfaces = new Set(); focusedSurfaces.set(lockId, surfaces); }
    if (!observedSenders.has(senderId)) {
      observedSenders.add(senderId);
      event.sender.once('destroyed', () => {
        observedSenders.delete(senderId);
        for (const [id, senders] of focusedSurfaces) {
          if (!senders.delete(senderId) || senders.size) continue;
          focusedSurfaces.delete(id);
          void status().then((locks) => scheduleAutoLock(id, locks.find((lock) => lock.id === id)?.autoLockMinutes || 15)).catch(() => {});
        }
      });
    }
    if (value.focused) surfaces.add(senderId); else surfaces.delete(senderId);
    const old = timers.get(lockId); if (old) { clearTimeout(old); timers.delete(lockId); }
    if (!surfaces.size) {
      focusedSurfaces.delete(lockId);
      const lock = (await status()).find((item) => item.id === lockId); const minutes = lock?.autoLockMinutes || 15;
      scheduleAutoLock(lockId, minutes);
    }
    return { ok: true };
  }
  const handlers = {
    [IPC.status]: async () => status(),
    [IPC.capabilities]: async () => ({ available: secureStorageAvailable(), touchId: process.platform === 'darwin' && !!systemPreferences.canPromptTouchID?.() }),
    [IPC.create]: (_event, input) => changed(() => create(input)),
    [IPC.unlockPin]: (_event, input) => { const value = exactObject(input, ['lockId', 'pin']); return changed(() => unlockPin(value.lockId, value.pin)); },
    [IPC.unlockTouchId]: (_event, input) => { const value = exactObject(input, ['lockId']); return changed(() => unlockTouchId(value.lockId)); },
    [IPC.lock]: (_event, input) => { const value = exactObject(input, ['lockId']); return changed(async () => { const result = await api('lock', { lockId: value.lockId }); if (result.lock?.state === 'sealed') { stopGuardian(value.lockId); fsImpl.rmSync(recoveryFile(value.lockId), { force: true }); } return result.lock; }); },
    [IPC.remove]: (_event, input) => { const value = exactObject(input, ['lockId', 'pin']); return changed(async () => { await remove(value.lockId, value.pin); return { ok: true }; }); },
    [IPC.delete]: (_event, input) => { const value = exactObject(input, ['lockId']); return changed(async () => { await deleteEncrypted(value.lockId); return { ok: true }; }); },
    [IPC.focus]: (event, input) => setFocused(event, input),
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, async (event, ...args) => { assertSender(event); return handler(event, ...args); });
  return {
    status, recoverAll, lockAll,
    dispose() { for (const timer of timers.values()) clearTimeout(timer); timers.clear(); focusedSurfaces.clear(); observedSenders.clear(); for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel); },
  };
}

module.exports = { createChatLockController, IPC };
