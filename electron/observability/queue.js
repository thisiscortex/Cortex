'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes, createHmac, createHash, timingSafeEqual } = require('node:crypto');
const { sanitizeEvent } = require('./policy');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_EVENT_BYTES = 64 * 1024;
const TTL_MS = 24 * 60 * 60 * 1000;

// `sanitize`, `releaseFor` and `maxBytes` let the App Store reporting queue reuse
// this durable store under its own policy, release naming and smaller budget.
function createQueue({ directory, config, enabled = () => false, send, now = Date.now,
  sanitize = sanitizeEvent, releaseFor = () => config.release, maxBytes = MAX_BYTES }) {
  let active = null;
  let disposed = false;
  let drainPromise = null;
  let dropped = 0;
  const rates = new Map();
  const destination = createHash('sha256').update(config.dsn || 'test-destination').digest('hex');
  let key;
  function safeDirectory() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(directory).isDirectory() || fs.lstatSync(directory).isSymbolicLink()) throw new Error('Invalid report directory');
  }
  function files() {
    safeDirectory();
    {
      const keyFile = path.join(directory, '.integrity-key');
      try {
        const fd = fs.openSync(keyFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
        try { fs.writeSync(fd, randomBytes(32)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const fd = fs.openSync(keyFile, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      try {
        if (fs.lstatSync(keyFile).isSymbolicLink()) throw new Error('Invalid report integrity key');
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size !== 32) throw new Error('Invalid report integrity key');
        key = fs.readFileSync(fd);
      } finally { fs.closeSync(fd); }
    }
    return fs.readdirSync(directory).filter(name => /^[a-f0-9]{32}\.json$/.test(name)).sort();
  }
  function read(name) {
    const file = path.join(directory, name);
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Invalid queued report');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_EVENT_BYTES) throw new Error('Invalid queued report');
      const record = JSON.parse(fs.readFileSync(fd, 'utf8'));
      const signature = createHmac('sha256', key).update(JSON.stringify(record.payload)).digest('hex');
      if (typeof record.signature !== 'string' || record.signature.length !== signature.length
        || !timingSafeEqual(Buffer.from(signature), Buffer.from(record.signature))) throw new Error('Invalid queued report signature');
      return { stat, record: record.payload };
    } finally { fs.closeSync(fd); }
  }
  function remove(name) { fs.rmSync(path.join(directory, name), { force: true }); }
  function prune() {
    let bytes = 0;
    const retained = [];
    for (const name of files()) {
      try {
        const { stat, record } = read(name);
        if (!Number.isFinite(record.queuedAt) || now() - record.queuedAt > TTL_MS || record.queuedAt > now() + 60000) { remove(name); continue; }
        bytes += stat.size;
        retained.push({ name, size: stat.size, at: record.queuedAt });
      } catch { remove(name); }
    }
    retained.sort((a, b) => a.at - b.at);
    while (bytes > maxBytes - MAX_EVENT_BYTES && retained.length) {
      const oldest = retained.shift(); bytes -= oldest.size; remove(oldest.name); dropped++;
    }
    return retained;
  }
  function enqueue(event, metadata) {
    if (disposed || !enabled() || !config.configured) return false;
    try {
      const clean = sanitize(event, { ...metadata, product: config.productId });
      if (!clean) return false;
      // Preserve distinct unknown stack locations; cap only an identical storm.
      const signature = JSON.stringify([clean.tags, clean.exception?.values?.map(value => value.stacktrace)]);
      const old = rates.get(signature);
      if (old && now() - old.at < 60000 && old.count >= 20) { dropped++; return false; }
      rates.set(signature, old && now() - old.at < 60000 ? { at: old.at, count: old.count + 1 } : { at: now(), count: 1 });
      if (rates.size > 256) rates.delete(rates.keys().next().value);
      clean.event_id ||= randomUUID().replaceAll('-', '');
      clean.timestamp ||= now() / 1000;
      // Metadata comes from host configuration, never from an incoming scope.
      const report = { ...clean, release: releaseFor(clean), environment: config.environment, dist: config.dist,
        sdk: { name: 'cortex.observability', version: '1.0.0', settings: { infer_ip: 'never' } } };
      const payload = { queuedAt: now(), destination, event: report };
      prune();
      const body = JSON.stringify({ payload, signature: createHmac('sha256', key).update(JSON.stringify(payload)).digest('hex') });
      if (Buffer.byteLength(body) > MAX_EVENT_BYTES) { dropped++; return false; }
      const target = path.join(directory, `${clean.event_id}.json`);
      const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
      try { fs.writeSync(fd, body); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return true;
    } catch { dropped++; return false; }
  }
  function drain() {
    if (drainPromise) return drainPromise;
    drainPromise = (async () => {
      if (disposed || !enabled() || !config.configured) return;
      for (const { name } of prune()) {
        if (disposed || !enabled()) return;
        let record;
        try { record = read(name).record; } catch { remove(name); continue; }
        if (record.destination !== destination) { remove(name); continue; }
        // Re-sanitize persisted events. Hand-edited/corrupt queue files cannot
        // bypass the policy on relaunch. Never retain another build's release.
        const clean = sanitize(record.event);
        if (!clean) { remove(name); continue; }
        // Signed metadata retains the release that actually failed across updates.
        const report = { ...clean, release: record.event.release,
          environment: record.event.environment, dist: record.event.dist,
          sdk: { name: 'cortex.observability', version: '1.0.0', settings: { infer_ip: 'never' } } };
        active = new AbortController();
        const timer = setTimeout(() => active?.abort(), 5000);
        try {
          const status = await send(report, active.signal);
          if (status >= 200 && status < 300) remove(name);
          else if (status >= 400 && status < 500 && status !== 408 && status !== 429) { remove(name); dropped++; }
          else return;
        } catch { return; }
        finally { clearTimeout(timer); active = null; }
      }
    })().catch(() => {}).finally(() => { drainPromise = null; });
    return drainPromise;
  }
  function purge() {
    active?.abort(); rates.clear();
    try { for (const name of files()) remove(name); } catch { /* Off still gates transport. */ }
  }
  function revoke() {
    purge();
    // Revocation invalidates even an undeletable old report. A later opt-in
    // cannot resurrect reports canceled by opt-out; other queue writers reload
    // this key before reading/signing records.
    try {
      safeDirectory();
      const fresh = randomBytes(32);
      const temporary = path.join(directory, `.key-${randomUUID()}.tmp`);
      fs.writeFileSync(temporary, fresh, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, path.join(directory, '.integrity-key')); key = fresh;
    } catch { /* The persisted disabled preference still blocks all transport. */ }
  }
  return { enqueue, drain, purge, revoke, status: () => ({ dropped }), dispose() { disposed = true; active?.abort(); } };
}
module.exports = { createQueue, MAX_BYTES, MAX_EVENT_BYTES, TTL_MS };
