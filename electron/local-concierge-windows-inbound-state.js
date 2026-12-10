'use strict';

const fsDefault = require('node:fs');
const path = require('node:path');

const WINDOWS_INBOUND_STATE_VERSION = 1;
const MAX_STATE_BYTES = 1024;

function disabledRecord(now = Date.now) {
  return Object.freeze({
    version: WINDOWS_INBOUND_STATE_VERSION,
    enabled: false,
    updatedAt: new Date(now()).toISOString(),
  });
}

function exactRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.join(',') !== 'enabled,updatedAt,version'
    || value.version !== WINDOWS_INBOUND_STATE_VERSION
    || typeof value.enabled !== 'boolean'
    || typeof value.updatedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.updatedAt)
    || Number.isNaN(Date.parse(value.updatedAt))) return null;
  return Object.freeze({ ...value });
}

function createWindowsInboundStateStore({ filePath, fs = fsDefault, now = Date.now } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fs || typeof now !== 'function') {
    throw new TypeError('The Windows inbound state store dependencies are invalid.');
  }
  let corrupt = false;

  function read() {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > MAX_STATE_BYTES) throw new Error('invalid');
      const record = exactRecord(JSON.parse(fs.readFileSync(filePath, 'utf8')));
      if (!record) throw new Error('invalid');
      corrupt = false;
      return record;
    } catch (error) {
      corrupt = error?.code !== 'ENOENT';
      return disabledRecord(now);
    }
  }

  function write(enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('The Windows inbound enabled state is invalid.');
    const record = Object.freeze({
      version: WINDOWS_INBOUND_STATE_VERSION,
      enabled,
      updatedAt: new Date(now()).toISOString(),
    });
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filePath);
    } finally {
      try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { }
    }
    corrupt = false;
    return record;
  }

  return Object.freeze({
    read,
    write,
    wasCorrupt: () => corrupt,
  });
}

module.exports = {
  WINDOWS_INBOUND_STATE_VERSION,
  MAX_STATE_BYTES,
  createWindowsInboundStateStore,
};
