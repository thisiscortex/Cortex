const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tar = require('tar');

const APPSTORE_NODE_VERSION = '24.22.2';
const APPSTORE_NODE_MANIFEST = 'cortex-appstore-node.json';
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;

const TARGETS = Object.freeze({
  'mac-arm64': Object.freeze({
    archive: `node-v${APPSTORE_NODE_VERSION}-darwin-arm64.tar.gz`,
    sha256: 'aa9549349e47dffaa42dcf95d6e06ade8c4bdafc980979883b88767670df385a',
    kind: 'tar.gz',
    root: `node-v${APPSTORE_NODE_VERSION}-darwin-arm64`,
    runtimeTarget: 'darwin-arm64',
  }),
  'mac-x64': Object.freeze({
    archive: `node-v${APPSTORE_NODE_VERSION}-darwin-x64.tar.gz`,
    sha256: 'd5e336d588c45be0c37dbd52cc29895593009ca4997a77a1fd02815131ed0e52',
    kind: 'tar.gz',
    root: `node-v${APPSTORE_NODE_VERSION}-darwin-x64`,
    runtimeTarget: 'darwin-x64',
  }),
  'windows-x64': Object.freeze({
    archive: `node-v${APPSTORE_NODE_VERSION}-win-x64.zip`,
    sha256: 'ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2',
    kind: 'zip',
    root: `node-v${APPSTORE_NODE_VERSION}-win-x64`,
    runtimeTarget: 'win32-x64',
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
  if (!target) {
    throw new Error(`The bundled App Store Node runtime does not support ${key}.`);
  }
  return { key, ...target };
}

function requireSafeRegularFile(file, label, executable = false) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`App Store Node ${label} is missing or unsafe: ${file}`);
  }
  if (executable && process.platform !== 'win32') fs.chmodSync(file, 0o755);
}

function assertContainedLinks(root) {
  const canonicalRoot = fs.realpathSync(root);
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isSymbolicLink()) {
        const target = fs.realpathSync(absolute);
        const relative = path.relative(canonicalRoot, target);
        if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) continue;
        throw new Error(`App Store Node archive contains an escaping symlink: ${absolute}`);
      }
    }
  }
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
      headers: { 'User-Agent': 'Cortex-AppStore-Node-Packager/1', 'Accept-Encoding': 'identity' },
    });
    if (!response.ok || !response.body) throw new Error(`Node archive returned HTTP ${response.status}.`);
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    const hash = crypto.createHash('sha256');
    const reader = response.body.getReader();
    let bytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = Buffer.from(part.value);
      bytes += chunk.length;
      if (bytes > MAX_ARCHIVE_BYTES) throw new Error('Node archive exceeded its size limit.');
      fs.writeSync(descriptor, chunk);
      hash.update(chunk);
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    if (hash.digest('hex') !== expectedSha256) throw new Error('Node archive failed SHA-256 verification.');
    fs.renameSync(temporary, destination);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}

async function extractArchive(archive, target, destination) {
  const extraction = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-node-'));
  try {
    if (target.kind === 'tar.gz') {
      await tar.x({ file: archive, cwd: extraction, strip: 1, preserveOwner: false });
      fs.cpSync(extraction, destination, { recursive: true, verbatimSymlinks: true });
    } else {
      const extractZip = require('extract-zip');
      await extractZip(archive, { dir: extraction });
      const source = path.join(extraction, target.root);
      if (!fs.existsSync(source)) throw new Error(`Node ZIP is missing ${target.root}.`);
      fs.cpSync(source, destination, { recursive: true, verbatimSymlinks: true });
    }
  } finally {
    fs.rmSync(extraction, { recursive: true, force: true });
  }
}

function runtimeFiles(root, runtimeTarget) {
  const windows = runtimeTarget.startsWith('win32-');
  const npmRoot = windows ? path.join(root, 'node_modules', 'npm') : path.join(root, 'lib', 'node_modules', 'npm');
  return {
    node: path.join(root, windows ? 'node.exe' : 'bin/node'),
    npmCli: path.join(npmRoot, 'bin', 'npm-cli.js'),
    npxCli: path.join(npmRoot, 'bin', 'npx-cli.js'),
    license: path.join(root, 'LICENSE'),
  };
}

function verifyAndDescribeRuntime(root, target) {
  assertContainedLinks(root);
  const files = runtimeFiles(root, target.runtimeTarget);
  requireSafeRegularFile(files.node, 'executable', true);
  requireSafeRegularFile(files.npmCli, 'npm CLI');
  requireSafeRegularFile(files.npxCli, 'npx CLI');
  requireSafeRegularFile(files.license, 'license');
  const relative = (file) => path.relative(root, file).split(path.sep).join('/');
  return {
    schemaVersion: 1,
    version: APPSTORE_NODE_VERSION,
    target: target.runtimeTarget,
    archive: target.archive,
    archiveSha256: target.sha256,
    files: {
      node: relative(files.node),
      npmCli: relative(files.npmCli),
      npxCli: relative(files.npxCli),
      license: relative(files.license),
    },
    sha256: {
      node: sha256File(files.node),
      npmCli: sha256File(files.npmCli),
      npxCli: sha256File(files.npxCli),
    },
  };
}

async function prepareAppStoreNodeRuntime({ projectDir, resourcesDir, platformName, arch, fetchImpl }) {
  const target = targetFor(platformName, arch);
  const cacheDir = path.join(projectDir, '.cortex-run', 'appstore-node-runtime', APPSTORE_NODE_VERSION);
  const archiveOverride = process.env.CORTEX_APPSTORE_NODE_ARCHIVE;
  const archive = archiveOverride ? path.resolve(archiveOverride) : path.join(cacheDir, target.archive);
  if (archiveOverride) {
    requireSafeRegularFile(archive, 'archive override');
    if (sha256File(archive) !== target.sha256) throw new Error('CORTEX_APPSTORE_NODE_ARCHIVE failed SHA-256 verification.');
  } else {
    await downloadArchive(
      `https://nodejs.org/download/release/v${APPSTORE_NODE_VERSION}/${target.archive}`,
      archive,
      target.sha256,
      fetchImpl,
    );
  }

  const runtimeDir = path.join(resourcesDir, 'appstore-node');
  const staging = `${runtimeDir}.staging-${process.pid}-${crypto.randomUUID()}`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    await extractArchive(archive, target, staging);
    const manifest = verifyAndDescribeRuntime(staging, target);
    fs.writeFileSync(path.join(staging, APPSTORE_NODE_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o444 });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
    fs.renameSync(staging, runtimeDir);
    return { runtimeDir, manifest };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

module.exports = {
  APPSTORE_NODE_MANIFEST,
  APPSTORE_NODE_VERSION,
  TARGETS,
  prepareAppStoreNodeRuntime,
  runtimeFiles,
  sha256File,
  targetFor,
  verifyAndDescribeRuntime,
};
