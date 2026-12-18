// Build-time preparation of the bundled DeskDive binary. Downloads the pinned
// release archive, proves size + sha256, extracts exactly one regular file and
// stages it (with the upstream licenses) under build-resources/deskdive/<target>.
// Nothing here runs on a user's machine: the binary ships inside the app.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export class DeskDivePrepareError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'DeskDivePrepareError';
    this.code = code;
  }
}
const fail = (message, code) => { throw new DeskDivePrepareError(message, code); };

const TARGET_IDS = ['mac-arm64', 'mac-x64', 'win-x64'];
const VERIFIED_LEVELS = new Set(['runtime-verified', 'version-probed']);
const ALL_LEVELS = new Set([...VERIFIED_LEVELS, 'static-inspected']);
const LICENSE_FILES = ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE'];
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const MACHO = { arm64: 'arm64', x64: 'x86_64' };

export function validateDescriptor(value) {
  const d = value;
  if (!d || typeof d !== 'object' || d.schemaVersion !== 1) fail('Descriptor schemaVersion must be 1.', 'descriptor_invalid');
  for (const key of ['descriptorId', 'productVersion', 'upstreamCommit', 'license']) {
    if (typeof d[key] !== 'string' || !d[key]) fail(`Descriptor ${key} is missing.`, 'descriptor_invalid');
  }
  if (!/^\d+\.\d+\.\d+$/.test(d.productVersion)) fail('Descriptor productVersion must be x.y.z.', 'descriptor_invalid');
  if (!/^[0-9a-f]{40}$/.test(d.upstreamCommit)) fail('Descriptor upstreamCommit must be a full sha.', 'descriptor_invalid');
  if (!d.targets || typeof d.targets !== 'object') fail('Descriptor targets are missing.', 'descriptor_invalid');
  for (const [id, target] of Object.entries(d.targets)) {
    if (!TARGET_IDS.includes(id)) fail(`Unknown target ${id}.`, 'descriptor_invalid');
    if (!ALL_LEVELS.has(target.verification)) fail(`Target ${id} has an invalid verification level.`, 'descriptor_invalid');
    const a = target.artifact;
    if (!a || !/^[0-9a-f]{64}$/.test(a.sha256) || !Number.isSafeInteger(a.bytes) || a.bytes < 1) fail(`Target ${id} artifact pin is invalid.`, 'descriptor_invalid');
    if (a.archiveFormat !== 'tar.gz' && a.archiveFormat !== 'zip') fail(`Target ${id} archive format is invalid.`, 'descriptor_invalid');
    let url;
    try { url = new URL(a.url); } catch { return fail(`Target ${id} URL is invalid.`, 'descriptor_invalid'); }
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') fail(`Target ${id} must be an https github.com URL.`, 'descriptor_invalid');
    if (!Array.isArray(a.allowedRedirectHosts) || a.allowedRedirectHosts.some((h) => typeof h !== 'string' || !/^[a-z0-9.-]+$/.test(h))) fail(`Target ${id} redirect hosts are invalid.`, 'descriptor_invalid');
    if (!/^[A-Za-z0-9._-]+$/.test(target.binaryName) || !Number.isSafeInteger(target.binaryBytes) || target.binaryBytes < 1) fail(`Target ${id} binary pin is invalid.`, 'descriptor_invalid');
  }
  return d;
}

export function currentTargetId(platform = process.platform, arch = process.arch) {
  const os_ = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : null;
  const id = os_ && `${os_}-${arch}`;
  return id && TARGET_IDS.includes(id) ? id : null;
}

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function archiveMatches(file, artifact) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size === artifact.bytes && sha256File(file) === artifact.sha256;
  } catch { return false; }
}

async function download(artifact, destination, fetchImpl, signal) {
  const first = new URL(artifact.url);
  const allowed = new Set([first.hostname, ...artifact.allowedRedirectHosts]);
  let url = artifact.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !allowed.has(parsed.hostname)) fail(`Download host ${parsed.hostname} is not allowed.`, 'download_host_rejected');
    const response = await fetchImpl(url, { redirect: 'manual', signal });
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (!location) fail('Redirect without a location.', 'download_redirect_invalid');
      url = new URL(location, url).href;
      continue;
    }
    if (!response.ok || !response.body) fail(`Download failed with HTTP ${response.status}.`, 'download_failed');
    const temp = `${destination}.part-${process.pid}`;
    const fd = fs.openSync(temp, 'w', 0o600);
    const hash = crypto.createHash('sha256');
    let received = 0;
    try {
      for await (const chunk of response.body) {
        received += chunk.length;
        if (received > artifact.bytes) fail('Download is larger than the pinned size.', 'download_size_mismatch');
        hash.update(chunk);
        fs.writeSync(fd, chunk);
      }
    } catch (error) {
      fs.closeSync(fd);
      fs.rmSync(temp, { force: true });
      throw error;
    }
    fs.closeSync(fd);
    if (received !== artifact.bytes) { fs.rmSync(temp, { force: true }); fail('Download is smaller than the pinned size.', 'download_size_mismatch'); }
    if (hash.digest('hex') !== artifact.sha256) { fs.rmSync(temp, { force: true }); fail('Download sha256 does not match the pin.', 'download_sha256_mismatch'); }
    fs.renameSync(temp, destination);
    return;
  }
  fail('Too many redirects.', 'download_redirect_limit');
}

function extractSingleBinary(archive, artifact, binaryName, into, run) {
  const names = run('tar', ['-tf', archive]).split(/\r?\n/).filter(Boolean).map((n) => n.replace(/^\.\//, ''));
  if (names.length !== 1 || names[0] !== binaryName) fail(`Archive must contain exactly ${binaryName}.`, 'archive_layout_invalid');
  run('tar', ['-xf', archive, '-C', into, binaryName]);
  const extracted = path.join(into, binaryName);
  const st = fs.lstatSync(extracted);
  if (!st.isFile() || st.isSymbolicLink()) fail('Extracted entry is not a regular file.', 'archive_entry_invalid');
  return extracted;
}

/**
 * @returns {Promise<{targetId, binaryPath, archiveSha256, binarySha256, cached}>}
 */
export async function prepareDeskDiveTarget({
  descriptor, targetId, outRoot, cacheDir, addonDir, allowUnverified = false,
  fetchImpl = globalThis.fetch, signal, run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }), log = () => {},
}) {
  validateDescriptor(descriptor);
  const target = descriptor.targets[targetId];
  if (!target) fail(`No pinned DeskDive artifact for ${targetId}.`, 'target_unavailable');
  if (!VERIFIED_LEVELS.has(target.verification) && !allowUnverified) {
    fail(`${targetId} is ${target.verification}; pass --allow-unverified only for a build that gets its own physical proof.`, 'target_unverified');
  }
  const artifact = target.artifact;
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const archive = path.join(cacheDir, `${artifact.sha256.slice(0, 20)}-${path.basename(new URL(artifact.url).pathname)}`);
  const cached = archiveMatches(archive, artifact);
  if (!cached) {
    fs.rmSync(archive, { force: true });
    log(`downloading ${artifact.url}`);
    await download(artifact, archive, fetchImpl, signal);
  }

  fs.mkdirSync(outRoot, { recursive: true });
  const work = fs.mkdtempSync(path.join(outRoot, '.tmp-'));
  try {
    const extracted = extractSingleBinary(archive, artifact, target.binaryName, work, run);
    const st = fs.lstatSync(extracted);
    if (st.size !== target.binaryBytes) fail('Extracted binary size does not match the pin.', 'binary_size_mismatch');
    if (target.machoArch && process.platform === 'darwin') {
      const archs = run('/usr/bin/lipo', ['-archs', extracted]).trim();
      if (archs !== MACHO[target.machoArch]) fail(`Binary architecture ${archs} does not match ${targetId}.`, 'binary_arch_mismatch');
    }
    if (!targetId.startsWith('win-')) fs.chmodSync(extracted, 0o755);
    const binarySha256 = sha256File(extracted);

    for (const file of LICENSE_FILES) fs.copyFileSync(path.join(addonDir, file), path.join(work, file));
    fs.cpSync(path.join(addonDir, 'licenses'), path.join(work, 'licenses'), { recursive: true });
    fs.writeFileSync(path.join(work, 'pin.json'), `${JSON.stringify({
      descriptorId: descriptor.descriptorId, productVersion: descriptor.productVersion, targetId,
      verification: target.verification, archiveSha256: artifact.sha256, binarySha256,
    }, null, 2)}\n`);

    const finalDir = path.join(outRoot, targetId);
    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.chmodSync(work, 0o755);
    fs.renameSync(work, finalDir);
    return { targetId, binaryPath: path.join(finalDir, target.binaryName), archiveSha256: artifact.sha256, binarySha256, cached };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

export function defaultCacheDir() { return path.join(os.tmpdir(), 'cortex-deskdive-cache'); }
