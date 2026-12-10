'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_KEYS = 512;
const MAX_KEY_BYTES = 256;
const MAX_VALUE_BYTES = 256 * 1024;
const MAX_STORE_BYTES = 2 * 1024 * 1024;
const MAX_OPERATIONS = 64;
const LOCK_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 30_000;
const lockWait = new Int32Array(new SharedArrayBuffer(4));

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function validId(id) {
  return typeof id === 'string' && ID.test(id);
}

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}

function waitForLock(milliseconds) {
  Atomics.wait(lockWait, 0, 0, milliseconds);
}

function keyOf(value, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value) || value !== value.trim()
    || /[\u0000-\u001f\u007f]/.test(value) || Buffer.byteLength(value) > MAX_KEY_BYTES) {
    throw failure('Portable storage keys must be bounded printable strings.', 'INSTALLED_APP_STORAGE_KEY_INVALID');
  }
  return value;
}

function normalizedJson(value) {
  let serialized;
  try { serialized = JSON.stringify(value); } catch {
    throw failure('Portable storage values must be JSON-serializable.', 'INSTALLED_APP_STORAGE_VALUE_INVALID');
  }
  if (serialized === undefined) throw failure('Portable storage values must be JSON-serializable.', 'INSTALLED_APP_STORAGE_VALUE_INVALID');
  if (Buffer.byteLength(serialized) > MAX_VALUE_BYTES) {
    throw failure('A portable storage value exceeds 256 KiB.', 'INSTALLED_APP_STORAGE_VALUE_TOO_LARGE');
  }
  return JSON.parse(serialized);
}

function emptyStore() {
  return { version: 1, revision: 0, data: Object.create(null) };
}

function validateStore(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.version !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !value.data || typeof value.data !== 'object' || Array.isArray(value.data)
    || Object.keys(value).some((key) => !['version', 'revision', 'data'].includes(key))) {
    throw failure('Portable app storage is corrupt.', 'INSTALLED_APP_STORAGE_CORRUPT');
  }
  const entries = Object.entries(value.data);
  if (entries.length > MAX_KEYS) throw failure('Portable app storage is corrupt.', 'INSTALLED_APP_STORAGE_CORRUPT');
  const data = Object.create(null);
  for (const [key, item] of entries) {
    keyOf(key);
    data[key] = normalizedJson(item);
  }
  const checked = { version: 1, revision: value.revision, data };
  if (Buffer.byteLength(JSON.stringify(checked)) > MAX_STORE_BYTES) {
    throw failure('Portable app storage is corrupt.', 'INSTALLED_APP_STORAGE_CORRUPT');
  }
  return checked;
}

function ensureDirectory(directory) {
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch (error) {
    if (error.code !== 'ENOENT') throw failure('Portable app storage is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
    try { fs.mkdirSync(directory, { mode: 0o700 }); stat = fs.lstatSync(directory); }
    catch { throw failure('Portable app storage is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE'); }
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw failure('Portable app storage has an unsafe directory.', 'INSTALLED_APP_STORAGE_UNSAFE');
  }
  try { fs.chmodSync(directory, 0o700); } catch { /* Windows. */ }
  return fs.realpathSync(directory);
}

function createInstalledAppPortableStorage({ root }) {
  const portableRoot = path.join(root, 'portable-data');

  function appDirectory(id, create = false) {
    if (!validId(id)) throw failure('Installed app identity is invalid.', 'INSTALLED_APP_STORAGE_FORBIDDEN');
    let canonicalRoot;
    if (create) {
      const installedRoot = ensureDirectory(root);
      canonicalRoot = ensureDirectory(path.join(installedRoot, 'portable-data'));
    }
    else {
      try {
        const stat = fs.lstatSync(portableRoot);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('Portable app storage has an unsafe directory.', 'INSTALLED_APP_STORAGE_UNSAFE');
        canonicalRoot = fs.realpathSync(portableRoot);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        if (typeof error.code === 'string' && error.code.startsWith('INSTALLED_APP_')) throw error;
        throw failure('Portable app storage is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
      }
    }
    const directory = path.join(canonicalRoot, id);
    if (!create) {
      try {
        const stat = fs.lstatSync(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('Portable app storage has an unsafe app directory.', 'INSTALLED_APP_STORAGE_UNSAFE');
        return fs.realpathSync(directory);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        if (typeof error.code === 'string' && error.code.startsWith('INSTALLED_APP_')) throw error;
        throw failure('Portable app storage is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
      }
    }
    return ensureDirectory(directory);
  }

  function withWriteLock(id, run) {
    const directory = appDirectory(id, true);
    const lockFile = path.join(directory, '.store.lock');
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    let descriptor;
    while (descriptor === undefined) {
      let candidate;
      try {
        candidate = fs.openSync(lockFile, 'wx', 0o600);
        fs.writeFileSync(candidate, `${JSON.stringify({ pid: process.pid, createdAt: Date.now() })}\n`);
        fs.fsyncSync(candidate);
        descriptor = candidate;
      } catch (error) {
        if (candidate !== undefined) {
          try { fs.closeSync(candidate); } catch { /* best effort */ }
          try { fs.unlinkSync(lockFile); } catch { /* best effort */ }
        }
        if (error?.code !== 'EEXIST') {
          throw failure('Portable storage write lock is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
        }
        let stale = false;
        try {
          const stat = fs.lstatSync(lockFile);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024) {
            throw failure('Portable storage write lock is unsafe.', 'INSTALLED_APP_STORAGE_UNSAFE');
          }
          let owner = null;
          try { owner = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { /* age check remains authoritative */ }
          stale = Date.now() - stat.mtimeMs > STALE_LOCK_MS
            || (Number.isSafeInteger(owner?.pid) && !processAlive(owner.pid));
        } catch (lockError) {
          if (lockError?.code === 'ENOENT') continue;
          if (String(lockError?.code || '').startsWith('INSTALLED_APP_')) throw lockError;
          throw failure('Portable storage write lock is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
        }
        if (stale) {
          try { fs.unlinkSync(lockFile); } catch (unlinkError) { if (unlinkError?.code !== 'ENOENT') waitForLock(20); }
          continue;
        }
        if (Date.now() >= deadline) throw failure('Portable storage is busy.', 'INSTALLED_APP_STORAGE_BUSY');
        waitForLock(20);
      }
    }
    try { return run(); }
    finally {
      try { fs.closeSync(descriptor); } catch { /* already closed */ }
      try { fs.unlinkSync(lockFile); } catch { /* app removal or crash cleanup */ }
    }
  }

  function read(id) {
    const directory = appDirectory(id, false);
    if (!directory) return emptyStore();
    const file = path.join(directory, 'store.json');
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STORE_BYTES) {
        throw failure('Portable app storage is corrupt.', 'INSTALLED_APP_STORAGE_CORRUPT');
      }
      return validateStore(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') return emptyStore();
      if (typeof error.code === 'string' && error.code.startsWith('INSTALLED_APP_')) throw error;
      if (error.code) throw failure('Portable app storage is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE');
      throw failure('Portable app storage is corrupt.', 'INSTALLED_APP_STORAGE_CORRUPT');
    }
  }

  function write(id, store) {
    const checked = validateStore(store);
    const payload = `${JSON.stringify(checked)}\n`;
    if (Buffer.byteLength(payload) > MAX_STORE_BYTES) {
      throw failure('Portable app storage exceeds 2 MiB.', 'INSTALLED_APP_STORAGE_FULL');
    }
    const directory = appDirectory(id, true);
    const file = path.join(directory, 'store.json');
    const temporary = path.join(directory, `.store-${process.pid}-${crypto.randomUUID()}.tmp`);
    let fd;
    try {
      fd = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(fd, payload);
      fs.fsyncSync(fd);
      fs.closeSync(fd); fd = undefined;
      fs.renameSync(temporary, file);
      try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch { /* best effort */ }
      try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
      if (typeof error.code === 'string' && error.code.startsWith('INSTALLED_APP_')) throw error;
      throw failure('Portable app storage could not be saved.', 'INSTALLED_APP_STORAGE_WRITE_FAILED');
    }
    return checked;
  }

  function applyOperationsLocked(id, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || !Array.isArray(input.operations) || input.operations.length > MAX_OPERATIONS
      || Object.keys(input).some((key) => !['operations', 'expectedRevision'].includes(key))) {
      throw failure('Portable storage transaction is invalid.', 'INSTALLED_APP_STORAGE_TRANSACTION_INVALID');
    }
    const current = read(id);
    if (input.expectedRevision !== undefined
      && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== current.revision)) {
      throw failure('Portable storage changed before this transaction.', 'INSTALLED_APP_STORAGE_CONFLICT');
    }
    const data = Object.assign(Object.create(null), current.data);
    let changed = false;
    for (const raw of input.operations) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !['set', 'delete'].includes(raw.type)) {
        throw failure('Portable storage transaction operation is invalid.', 'INSTALLED_APP_STORAGE_TRANSACTION_INVALID');
      }
      const key = keyOf(raw.key);
      if (raw.type === 'set') {
        if (Object.keys(raw).some((field) => !['type', 'key', 'value'].includes(field)) || !hasOwn(raw, 'value')) {
          throw failure('Portable storage set operation is invalid.', 'INSTALLED_APP_STORAGE_TRANSACTION_INVALID');
        }
        const value = normalizedJson(raw.value);
        if (!hasOwn(data, key)) changed = true;
        else changed ||= JSON.stringify(data[key]) !== JSON.stringify(value);
        data[key] = value;
      } else {
        if (Object.keys(raw).some((field) => !['type', 'key'].includes(field))) {
          throw failure('Portable storage delete operation is invalid.', 'INSTALLED_APP_STORAGE_TRANSACTION_INVALID');
        }
        if (hasOwn(data, key)) { delete data[key]; changed = true; }
      }
      if (Object.keys(data).length > MAX_KEYS) throw failure('Portable app storage supports at most 512 keys.', 'INSTALLED_APP_STORAGE_FULL');
    }
    if (!changed) return { revision: current.revision, changed: false };
    const next = write(id, { version: 1, revision: current.revision + 1, data });
    return { revision: next.revision, changed: true };
  }

  function applyOperations(id, input) {
    return withWriteLock(id, () => applyOperationsLocked(id, input));
  }

  function handle(id, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.action !== 'string') {
      throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
    }
    let requestBytes;
    try { requestBytes = Buffer.byteLength(JSON.stringify(input)); }
    catch { throw failure('Portable storage request must be JSON-serializable.', 'INSTALLED_APP_STORAGE_VALUE_INVALID'); }
    if (requestBytes > MAX_VALUE_BYTES * 2) throw failure('Portable storage request is too large.', 'INSTALLED_APP_STORAGE_VALUE_TOO_LARGE');
    if (input.action === 'get') {
      if (Object.keys(input).some((key) => !['action', 'key'].includes(key))) throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      const key = keyOf(input.key);
      const store = read(id);
      return { exists: hasOwn(store.data, key), value: store.data[key], revision: store.revision };
    }
    if (input.action === 'keys') {
      if (Object.keys(input).some((key) => !['action', 'prefix'].includes(key))) throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      const prefix = keyOf(input.prefix ?? '', true);
      const store = read(id);
      return { keys: Object.keys(store.data).filter((key) => key.startsWith(prefix)).sort(), revision: store.revision };
    }
    if (input.action === 'info') {
      if (Object.keys(input).some((key) => key !== 'action')) throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      const store = read(id);
      return { version: 1, revision: store.revision, keyCount: Object.keys(store.data).length, maxBytes: MAX_STORE_BYTES };
    }
    if (input.action === 'set') {
      if (Object.keys(input).some((key) => !['action', 'key', 'value'].includes(key)) || !hasOwn(input, 'value')) {
        throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      }
      return applyOperations(id, { operations: [{ type: 'set', key: input.key, value: input.value }] });
    }
    if (input.action === 'delete') {
      if (Object.keys(input).some((key) => !['action', 'key'].includes(key))) throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      return applyOperations(id, { operations: [{ type: 'delete', key: input.key }] });
    }
    if (input.action === 'transaction') {
      if (Object.keys(input).some((key) => !['action', 'transaction'].includes(key))) throw failure('Portable storage request is invalid.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
      return applyOperations(id, input.transaction);
    }
    throw failure('Portable storage action is unsupported.', 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
  }

  function remove(id) {
    const directory = appDirectory(id, false);
    if (!directory) return false;
    try { fs.rmSync(directory, { recursive: true, force: true }); }
    catch { throw failure('Portable app storage could not be removed.', 'INSTALLED_APP_STORAGE_UNAVAILABLE'); }
    return true;
  }

  return { handle, read, remove };
}

module.exports = { createInstalledAppPortableStorage, __testUtils: { MAX_KEYS, MAX_STORE_BYTES, MAX_VALUE_BYTES, keyOf, normalizedJson, validateStore } };
