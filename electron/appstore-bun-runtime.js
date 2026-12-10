const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Build-time: stage the official bun release next to the bundled App Store Node
 * runtime (`Resources/appstore-node/bin/bun`, or `bun.exe` beside `node.exe` on
 * Windows). That directory is already first on every adapter's PATH
 * (`appStoreNodeEnvironment`), so apps that need bun find it with no system
 * install. Pinned version + sha256 per target, same trust model as Node.
 */
const APPSTORE_BUN_VERSION = '1.3.12';
const APPSTORE_BUN_MANIFEST = 'cortex-appstore-bun.json';
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;

const TARGETS = Object.freeze({
  'mac-arm64': Object.freeze({
    archive: 'bun-darwin-aarch64.zip',
    sha256: '6c4bb87dd013ed1a8d6a16e357a3d094959fd5530b4d7061f7f3680c3c7cea1c',
    root: 'bun-darwin-aarch64',
    runtimeTarget: 'darwin-arm64',
    file: 'bin/bun',
  }),
  'mac-x64': Object.freeze({
    archive: 'bun-darwin-x64.zip',
    sha256: '0f58c53a3e7947f1e626d2f8d285f97c14b7cadcca9c09ebafc0ae9d35b58c3d',
    root: 'bun-darwin-x64',
    runtimeTarget: 'darwin-x64',
    file: 'bin/bun',
  }),
  'windows-x64': Object.freeze({
    archive: 'bun-windows-x64.zip',
    sha256: '841ff9c5dffcaa3a2620d1e3f87ee500f32a4ca830b001cade7a3479609d4a89',
    root: 'bun-windows-x64',
    runtimeTarget: 'win32-x64',
    file: 'bun.exe',
  }),
});

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const descriptor = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    while (true) {
      const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytes === 0) break;
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

function targetFor(platformName, arch) {
  const key = `${platformName}-${arch}`;
  const target = TARGETS[key];
  if (!target) throw new Error(`The bundled App Store bun runtime does not support ${key}.`);
  return { key, ...target };
}

async function downloadArchive(url, destination, expectedSha256, fetchImpl = fetch) {
  if (fs.existsSync(destination) && sha256File(destination) === expectedSha256) return;
  fs.rmSync(destination, { force: true });
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const temporary = `${destination}.${process.pid}.${crypto.randomUUID()}.part`;
  let descriptor;
  try {
    const response = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10 * 60_000),
      headers: { 'User-Agent': 'Cortex-AppStore-Bun-Packager/1', 'Accept-Encoding': 'identity' },
    });
    if (!response.ok || !response.body) throw new Error(`bun archive returned HTTP ${response.status}.`);
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    const hash = crypto.createHash('sha256');
    const reader = response.body.getReader();
    let bytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = Buffer.from(part.value);
      bytes += chunk.length;
      if (bytes > MAX_ARCHIVE_BYTES) throw new Error('bun archive exceeded its size limit.');
      fs.writeSync(descriptor, chunk);
      hash.update(chunk);
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    if (hash.digest('hex') !== expectedSha256) throw new Error('bun archive failed SHA-256 verification.');
    fs.renameSync(temporary, destination);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}

async function prepareAppStoreBunRuntime({ projectDir, nodeRuntimeDir, platformName, arch, fetchImpl }) {
  const target = targetFor(platformName, arch);
  const cacheDir = path.join(projectDir, '.cortex-run', 'appstore-bun-runtime', APPSTORE_BUN_VERSION);
  const archiveOverride = process.env.CORTEX_APPSTORE_BUN_ARCHIVE;
  const archive = archiveOverride ? path.resolve(archiveOverride) : path.join(cacheDir, target.archive);
  if (archiveOverride) {
    if (sha256File(archive) !== target.sha256) throw new Error('CORTEX_APPSTORE_BUN_ARCHIVE failed SHA-256 verification.');
  } else {
    await downloadArchive(
      `https://github.com/oven-sh/bun/releases/download/bun-v${APPSTORE_BUN_VERSION}/${target.archive}`,
      archive,
      target.sha256,
      fetchImpl,
    );
  }

  const extraction = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-bun-'));
  try {
    const extractZip = require('extract-zip');
    await extractZip(archive, { dir: extraction });
    const source = path.join(extraction, target.root, target.file.endsWith('.exe') ? 'bun.exe' : 'bun');
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`bun archive is missing ${target.root}.`);
    const destination = path.join(nodeRuntimeDir, target.file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    if (process.platform !== 'win32') fs.chmodSync(destination, 0o755);
    const manifest = {
      schemaVersion: 1,
      version: APPSTORE_BUN_VERSION,
      target: target.runtimeTarget,
      archive: target.archive,
      archiveSha256: target.sha256,
      file: target.file,
      sha256: sha256File(destination),
    };
    fs.writeFileSync(path.join(nodeRuntimeDir, APPSTORE_BUN_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o444 });
    // bun is MIT; ship its license text beside the binary.
    const license = path.join(extraction, target.root, 'LICENSE');
    if (fs.existsSync(license)) fs.copyFileSync(license, path.join(nodeRuntimeDir, 'LICENSE.bun'));
    return { manifest };
  } finally {
    fs.rmSync(extraction, { recursive: true, force: true });
  }
}

module.exports = {
  APPSTORE_BUN_MANIFEST,
  APPSTORE_BUN_VERSION,
  TARGETS,
  prepareAppStoreBunRuntime,
  sha256File,
  targetFor,
};
