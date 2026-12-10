const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const tar = require('tar');
const { VOICE_RUNTIME_ROOT, installedVoiceRuntime } = require('./voice-runtime-main');

const execFileAsync = promisify(execFile);
const RELEASE_TAG = 'v0.1.1';
const QUALIFIED_RELEASE_TAG = 'v0.1.1-macos14-15';
const RELEASES = Object.freeze({
  stt: Object.freeze({
    releaseTag: RELEASE_TAG,
    target: 'darwin-arm64-macos26',
    archive: 'cortex-voice-stt-0.1.1-darwin-arm64-macos26.tar.gz',
    bytes: 307024512,
    sha256: '4dae7d13457e7fded62aecce2127b96ca9aa3577809085704c6dc3811b60d441',
  }),
  tts: Object.freeze({
    releaseTag: RELEASE_TAG,
    target: 'darwin-arm64-macos26',
    archive: 'cortex-voice-tts-0.1.1-darwin-arm64-macos26.tar.gz',
    bytes: 209106969,
    sha256: '17e9b65a3ee967b1c52b56af1e9bd3c4403d12d9f2c297cd07393cfe4a24df0a',
  }),
});
const RELEASES_BY_MACOS_MAJOR = Object.freeze({
  14: Object.freeze({
    stt: Object.freeze({
      releaseTag: QUALIFIED_RELEASE_TAG,
      target: 'darwin-arm64-macos14',
      archive: 'cortex-voice-stt-0.1.1-darwin-arm64-macos14.tar.gz',
      bytes: 283213475,
      sha256: '6cf17a2d015540c0ac217afbd2e9493b3de8a8f0271c31939522ee84febff0c4',
    }),
    tts: Object.freeze({
      releaseTag: QUALIFIED_RELEASE_TAG,
      target: 'darwin-arm64-macos14',
      archive: 'cortex-voice-tts-0.1.1-darwin-arm64-macos14.tar.gz',
      bytes: 207124985,
      sha256: '24f17878263082548fcee6d16d9e5b2cd44f34aed2b3a8f268a9044d71ecb826',
    }),
  }),
  15: Object.freeze({
    stt: Object.freeze({
      releaseTag: QUALIFIED_RELEASE_TAG,
      target: 'darwin-arm64-macos15',
      archive: 'cortex-voice-stt-0.1.1-darwin-arm64-macos15.tar.gz',
      bytes: 283208555,
      sha256: 'de19d4cb1e25edc09abb00bfd27db4dc4ce48e44b815f23aeb3fb52141c252e6',
    }),
    tts: Object.freeze({
      releaseTag: QUALIFIED_RELEASE_TAG,
      target: 'darwin-arm64-macos15',
      archive: 'cortex-voice-tts-0.1.1-darwin-arm64-macos15.tar.gz',
      bytes: 207127906,
      sha256: '0ebf224de4f242b814021cab2b734abe0944a90e4aa28371b81f6126fc0619f0',
    }),
  }),
  26: RELEASES,
});

function selectVoiceRuntimeRelease(component, options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const version = options.macosVersion
    || (typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '');
  const major = Number(String(version).split('.')[0]);
  if (platform !== 'darwin' || arch !== 'arm64' || !Number.isInteger(major)) return null;
  return RELEASES_BY_MACOS_MAJOR[major]?.[component] || null;
}

function safeArchiveEntry(entry, seen) {
  const raw = String(entry.path || '').replace(/^\.\//, '').replace(/\/+$/, '');
  const name = path.posix.normalize(raw);
  if (!raw && entry.type === 'Directory') return;
  if (!raw || raw.includes('\0') || path.posix.isAbsolute(raw)
    || raw.split('/').some((part) => part === '..' || part === '')
    || name.startsWith('../') || !['File', 'Directory', 'SymbolicLink'].includes(entry.type)) {
    throw new Error('Voice release contains an unsafe archive entry');
  }
  if (seen.has(name)) throw new Error('Voice release contains a duplicate path');
  seen.add(name);
  if (entry.type === 'SymbolicLink') {
    const link = String(entry.linkpath || '');
    if (!link || path.posix.isAbsolute(link) || link.split('/').some((part) => part === '..')
      || path.posix.normalize(path.posix.join(path.posix.dirname(name), link)).startsWith('../')) {
      throw new Error('Voice release contains an unsafe symlink');
    }
  }
}

async function inspectArchive(file) {
  const seen = new Set();
  let bytes = 0;
  await tar.t({ file, strict: true, onReadEntry(entry) {
    safeArchiveEntry(entry, seen);
    bytes += entry.size || 0;
    if (seen.size > 50_000 || bytes > 2 * 1024 ** 3) throw new Error('Voice release exceeds archive limits');
  } });
  if (!seen.has('manifest.json') || !seen.has('requirements.lock.txt')) {
    throw new Error('Voice release is missing its manifest or package lock');
  }
}

function allowedReleaseUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && (parsed.hostname === 'github.com' && parsed.pathname.startsWith('/thisiscortex/cortex-voice-runtime/releases/download/')
        || ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(parsed.hostname));
  } catch { return false; }
}

/** Install one reviewed Mac artifact. `unavailable` leaves the old voice path usable. */
async function installVoiceRuntime(component, options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const version = options.macosVersion || (typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '');
  const release = selectVoiceRuntimeRelease(component, { platform, arch, macosVersion: version });
  if (!release) return { state: 'unsupported' };
  const root = options.root || VOICE_RUNTIME_ROOT;
  const inspectOptions = { root, ...(options.platform ? { platform: options.platform } : {}),
    ...(options.arch ? { arch: options.arch } : {}),
    ...(options.macosVersion ? { macosVersion: options.macosVersion } : {}) };
  const currentVersion = installedVoiceRuntime(component, inspectOptions);
  if (currentVersion?.version === '0.1.1' && currentVersion.target === release.target) {
    if (options.qualify) await options.qualify(currentVersion);
    return { state: 'ready', runtime: currentVersion };
  }
  const releaseRoot = `https://github.com/thisiscortex/cortex-voice-runtime/releases/download/${release.releaseTag}/`;
  const url = new URL(release.archive, releaseRoot).toString();
  let response;
  try { response = await (options.fetchImpl || fetch)(url, { redirect: 'follow', signal: options.signal }); }
  catch { return { state: 'unavailable' }; }
  if (response.status === 404 || response.status >= 500) return { state: 'unavailable' };
  if (!response.ok || !response.body || !allowedReleaseUrl(response.url)) {
    throw new Error('Voice release did not resolve to the reviewed repository');
  }
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()
    || (typeof process.getuid === 'function' && rootStat.uid !== process.getuid())) {
    throw new Error('Voice runtime root has an unsafe owner or type');
  }
  const componentRoot = path.join(root, component);
  fs.mkdirSync(componentRoot, { recursive: true, mode: 0o700 });
  const componentStat = fs.lstatSync(componentRoot);
  if (!componentStat.isDirectory() || componentStat.isSymbolicLink()) {
    throw new Error('Voice component root is not a regular directory');
  }
  const scratch = path.join(componentRoot, `.staging-${randomUUID()}`);
  const archive = path.join(scratch, 'download.tar.gz');
  const candidateRoot = path.join(scratch, component, 'current');
  fs.mkdirSync(candidateRoot, { recursive: true, mode: 0o700 });
  try {
    let received = 0;
    let lastReported = 0;
    const digest = createHash('sha256');
    await pipeline(
      Readable.fromWeb(response.body),
      new Transform({ transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > release.bytes) return callback(new Error('Voice release exceeded its pinned byte count'));
        digest.update(chunk);
        if (received - lastReported >= 1024 * 1024 || received === release.bytes) {
          lastReported = received;
          options.onProgress?.({ stage: 'runtime_download', component, receivedBytes: received, totalBytes: release.bytes });
        }
        callback(null, chunk);
      } }),
      fs.createWriteStream(archive, { flags: 'wx', mode: 0o600 }),
    );
    if (received !== release.bytes || digest.digest('hex') !== release.sha256) {
      throw new Error('Voice release failed exact byte and SHA-256 verification');
    }
    options.onProgress?.({ stage: 'runtime_extract', component });
    await inspectArchive(archive);
    await tar.x({ file: archive, cwd: candidateRoot, strict: true, preservePaths: false });
    const candidate = installedVoiceRuntime(component, { ...inspectOptions, root: scratch });
    if (!candidate || candidate.target !== release.target || candidate.version !== '0.1.1') {
      throw new Error('Voice release failed installed runtime qualification');
    }
    const importProbe = component === 'stt'
      ? 'import mlx_whisper,mlx.core,numpy'
      : 'import pocket_tts,torch,numpy';
    await execFileAsync(candidate.python, ['-c', importProbe], {
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1' },
      timeout: 120_000,
      maxBuffer: 16 * 1024,
    }).catch(() => { throw new Error('Voice release failed Python import qualification'); });
    if (options.qualify) await options.qualify(candidate);
    const current = path.join(componentRoot, 'current');
    if (fs.existsSync(current)) {
      const installed = installedVoiceRuntime(component, inspectOptions);
      if (!installed) throw new Error('Existing voice runtime needs inspection before replacement');
      const previous = path.join(componentRoot, `previous-${installed.version}`);
      if (fs.existsSync(previous)) throw new Error('Prior voice runtime backup needs inspection before replacement');
      fs.renameSync(current, previous);
      try { fs.renameSync(candidateRoot, current); }
      catch (error) { fs.renameSync(previous, current); throw error; }
    } else {
      fs.renameSync(candidateRoot, current);
    }
    const activated = installedVoiceRuntime(component, inspectOptions);
    if (!activated) throw new Error('Voice release activation was not readable');
    options.onProgress?.({ stage: 'runtime_ready', component });
    return { state: 'ready', runtime: activated };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

module.exports = {
  RELEASES,
  RELEASES_BY_MACOS_MAJOR,
  allowedReleaseUrl,
  installVoiceRuntime,
  safeArchiveEntry,
  selectVoiceRuntimeRelease,
};
