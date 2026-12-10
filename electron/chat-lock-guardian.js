'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAGIC = Buffer.from('CLCV0001');
const CHUNK_BYTES = 1024 * 1024;
const STABILIZATION = Object.freeze({
  claude: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
  codex: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  meta: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  local: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  antigravity: { maxPasses: 3, quietMs: 1_000, deadlineMs: 45_000 },
  grok: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
  kimi: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
});

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function writeAll(fd, value) { let offset = 0; while (offset < value.length) offset += fs.writeSync(fd, value, offset, value.length - offset); }
function nonce(prefix, index) { const value = Buffer.alloc(12); prefix.copy(value); value.writeUInt32BE(index, 8); return value; }
function atomicJson(file, value) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
}
function encryptFile(source, destination, key, aad) {
  const sourceFd = fs.openSync(source, 'r'); fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const destinationFd = fs.openSync(destination, 'wx', 0o600); const prefix = crypto.randomBytes(8); const stat = fs.fstatSync(sourceFd);
  const header = Buffer.from(JSON.stringify({ aad, size: stat.size, chunkBytes: CHUNK_BYTES, noncePrefix: prefix.toString('base64') }));
  try {
    writeAll(destinationFd, MAGIC); const length = Buffer.alloc(4); length.writeUInt32BE(header.length); writeAll(destinationFd, length); writeAll(destinationFd, header);
    const buffer = Buffer.alloc(CHUNK_BYTES); let position = 0; let index = 0;
    while (position < stat.size) {
      const count = fs.readSync(sourceFd, buffer, 0, Math.min(buffer.length, stat.size - position), position); if (!count) throw new Error('source changed');
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce(prefix, index)); cipher.setAAD(Buffer.from(`${aad}:${index}`));
      const ciphertext = Buffer.concat([cipher.update(buffer.subarray(0, count)), cipher.final()]); const record = Buffer.alloc(4); record.writeUInt32BE(count);
      writeAll(destinationFd, record); writeAll(destinationFd, ciphertext); writeAll(destinationFd, cipher.getAuthTag()); position += count; index += 1;
    }
    fs.fsyncSync(destinationFd);
  } finally { fs.closeSync(sourceFd); fs.closeSync(destinationFd); }
}
function encryptJson(value, destination, key, aad) {
  const plain = `${destination}.${crypto.randomUUID()}.plain`;
  try { fs.writeFileSync(plain, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' }); encryptFile(plain, destination, key, aad); }
  finally { fs.rmSync(plain, { force: true }); }
}
function filesBelow(directory, out, root = directory) {
  let entries; try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name); const leaf = fs.lstatSync(candidate);
    if (leaf.isSymbolicLink()) throw new Error('symlink');
    const real = fs.realpathSync.native(candidate); const relative = path.relative(root, real);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('escape');
    if (leaf.isDirectory()) filesBelow(real, out, root); else if (leaf.isFile() && leaf.nlink === 1) out.add(real); else throw new Error('unsupported leaf');
  }
}
function discover(handoff) {
  const files = new Set(); const directories = new Set();
  for (const target of handoff.targets) {
    for (const row of target.files || []) if (typeof row.absolutePath === 'string' && fs.existsSync(row.absolutePath)) files.add(fs.realpathSync.native(row.absolutePath));
    for (const value of target.directories || []) {
      if (typeof value !== 'string' || !fs.existsSync(value)) continue;
      const directory = fs.realpathSync.native(value); directories.add(directory); filesBelow(directory, files);
    }
    if (['codex', 'meta', 'local'].includes(target.provider)) {
      for (const row of target.files || []) {
        const directory = path.dirname(row.absolutePath || '');
        let entries; try { entries = fs.readdirSync(directory); } catch { continue; }
        for (const name of entries) if (name.includes(target.sessionId) && /^rollout-.*\.jsonl(?:\.zst)?$/.test(name)) files.add(fs.realpathSync.native(path.join(directory, name)));
      }
    }
    if (target.provider === 'antigravity') {
      for (const row of target.files || []) {
        const basename = path.basename(row.absolutePath || '');
        if (basename !== `${target.sessionId}.db` && !basename.startsWith(`${target.sessionId}.db-`)) continue;
        const directory = path.dirname(row.absolutePath);
        for (const suffix of ['', '-wal', '-shm']) {
          const candidate = path.join(directory, `${target.sessionId}.db${suffix}`);
          if (fs.existsSync(candidate)) files.add(fs.realpathSync.native(candidate));
        }
      }
    }
  }
  return { files: [...files].sort(), directories: [...directories].sort() };
}
function fingerprint(bundle) {
  return crypto.createHash('sha256').update(JSON.stringify(bundle.files.map((file) => { const stat = fs.lstatSync(file); return [file, stat.dev, stat.ino, stat.size, stat.mtimeMs]; }))).digest('hex');
}
async function stableBundle(handoff) {
  const bounds = STABILIZATION[handoff.targets[0]?.provider] || STABILIZATION.codex;
  const startedAt = Date.now();
  let previous = '';
  for (let pass = 0; pass < bounds.maxPasses && Date.now() - startedAt <= bounds.deadlineMs; pass += 1) {
    const bundle = discover(handoff); if (!bundle.files.length) return bundle;
    const current = fingerprint(bundle); if (current === previous) return bundle; previous = current;
    if (pass + 1 < bounds.maxPasses) await new Promise((resolve) => setTimeout(resolve, bounds.quietMs));
  }
  throw new Error('unstable');
}
async function seal(handoff) {
  const bundle = await stableBundle(handoff); if (!bundle.files.length) return;
  const policyDir = path.resolve(handoff.policyDir); const policyFile = path.resolve(handoff.policyFile);
  if (path.dirname(policyFile) !== policyDir || path.basename(policyFile) !== 'public.json') throw new Error('policy path');
  const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8'));
  if (policy.id !== handoff.lockId || policy.publicKeyPem !== handoff.publicKeyPem) throw new Error('policy identity');
  const generationId = crypto.randomBytes(16).toString('hex'); const generationDir = path.join(policyDir, 'generations', generationId);
  const key = crypto.randomBytes(32); const createdAt = new Date().toISOString();
  try {
    const byPath = new Map();
    handoff.targets.forEach((target) => (target.files || []).forEach((file) => byPath.set(path.resolve(file.absolutePath), { target, file })));
    const manifestTargets = handoff.targets.map((target) => ({ ...target, files: [], directories: target.directories || [] }));
    const targetById = new Map(manifestTargets.map((target) => [target.sessionId, target]));
    bundle.files.forEach((file, index) => {
      const known = byPath.get(file); const owner = known?.target || handoff.targets.find((target) => (target.directories || []).some((directory) => file.startsWith(`${path.resolve(directory)}${path.sep}`))) || handoff.targets[0];
      const stat = fs.lstatSync(file); const id = `${crypto.createHash('sha256').update(file).digest('hex').slice(0, 32)}-${index}`; const containerFile = path.join('artifacts', `${id}.clcv`);
      encryptFile(file, path.join(generationDir, containerFile), key, `artifact:${policy.id}:${generationId}:${id}`);
      const after = fs.lstatSync(file);
      if (after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('source changed');
      targetById.get(owner.sessionId).files.push({ id, absolutePath: file, containerFile, mode: stat.mode & 0o777, mtimeMs: stat.mtimeMs, size: stat.size });
    });
    const manifest = { schemaVersion: 1, policyId: policy.id, generationId, createdAt, targets: manifestTargets, recoveryRaw: true };
    encryptJson(manifest, path.join(generationDir, 'manifest.clcv'), key, `manifest:${policy.id}:${generationId}`);
    const wrappedDek = crypto.publicEncrypt({ key: policy.publicKeyPem, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, key).toString('base64');
    atomicJson(policyFile, { ...policy, state: 'recovery_required', updatedAt: createdAt, errorCode: 'chat_lock_guardian_sealed', generation: { id: generationId, wrappedDek, manifestFile: 'manifest.clcv', createdAt } });
    for (const file of bundle.files) fs.rmSync(file, { force: true });
    for (const directory of [...bundle.directories].sort((a, b) => b.length - a.length)) { try { fs.rmdirSync(directory); } catch {} }
  } finally { key.fill(0); }
}

async function main() {
  const handoffFile = process.argv[2]; if (!handoffFile || !path.isAbsolute(handoffFile)) return;
  let handoff;
  try { const stat = fs.lstatSync(handoffFile); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return; handoff = JSON.parse(fs.readFileSync(handoffFile, 'utf8')); }
  finally { try { fs.rmSync(handoffFile, { force: true }); } catch {} }
  if (!handoff || !Number.isInteger(handoff.ownerPid) || handoff.ownerPid <= 0 || !Array.isArray(handoff.targets) || !path.isAbsolute(handoff.cancelFile || '')) return;
  while (alive(handoff.ownerPid)) {
    if (fs.existsSync(handoff.cancelFile)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (fs.existsSync(handoff.cancelFile)) return;
  await seal(handoff).catch(() => {});
}

if (require.main === module) void main();
module.exports = { discover, stableBundle, seal };
