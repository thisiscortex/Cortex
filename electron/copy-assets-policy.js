const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function relativeParts(root, source) {
  const relative = path.relative(root, source);
  if (relative === '') return [];
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep);
}

function portablePath(parts) {
  return parts.join('/');
}

function shouldCopyScriptAsset(scriptsRoot, source) {
  const parts = relativeParts(scriptsRoot, source);
  if (!parts) return false;
  const basename = path.basename(source);
  if (parts[0] === 'observability') return false;
  if (parts.length === 1 && basename.startsWith('verify-')
    && !['verify-session-transcript-parser-artifact.mjs', 'verify-session-transcript-worker-packaged.mjs'].includes(basename)) return false;
  if (parts.some((part) => /\.test\.[^.]+$/.test(part) || part === 'bench')) return false;
  if (parts[0] === 'fixtures') return false;
  if (parts[0] === 'voice-tests') return false;
  if (parts.length === 1 && basename.startsWith('electron-dev')) return false;
  if (parts.length === 1 && ['build-macos-architectures.mjs', 'prepare-target-arch-modules.mjs', 'release-candidate.mjs'].includes(basename)) return false;
  return !parts.some((part) => (
    part === '.venv'
    || part === '__pycache__'
    || part === '.mypy_cache'
    || part === '.pytest_cache'
    || (parts.includes('voice-assets') && parts.includes('pocket-model') && (
      path.basename(source) === 'model.safetensors'
      || path.basename(source) === 'tokenizer.model'
    ))
  ));
}

function shouldCopyBundledAddonAsset(addonsRoot, source) {
  const parts = relativeParts(addonsRoot, source);
  if (!parts) return false;
  const basename = path.basename(source);
  if (basename === '.env' || (basename.startsWith('.env.') && basename !== '.env.example')) return false;
  return !parts.some((part) => (
    part === '.git'
    || part === 'node_modules'
    || part === '.runtime'
    || part === 'run'
    || part === '.venv'
    || part === '__pycache__'
    || part === '.mypy_cache'
    || part === '.pytest_cache'
  ));
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertRegularFile(filePath, label) {
  let stat;
  try { stat = fs.lstatSync(filePath); }
  catch { throw new Error(`${label} is missing`); }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) {
    throw new Error(`${label} must be a regular non-symlink, non-hardlinked file`);
  }
  return stat;
}

// cua-driver's bundled tree is just a descriptor + notices (the runtime itself
// is downloaded at install time), so it uses a flat file inventory with
// size/sha256 evidence for the post-copy assertion.
function createCuaDriverPackagingPlan(sourceAddonsRoot) {
  const cuaDriverRoot = path.join(sourceAddonsRoot, 'cua-driver');
  const files = new Map();
  const pending = [cuaDriverRoot];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (!shouldCopyBundledAddonAsset(sourceAddonsRoot, candidate)) continue;
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) throw new Error(`cua-driver packaging policy: source tree contains a symlink: ${candidate}`);
      if (stat.isDirectory()) pending.push(candidate);
      else if (stat.isFile()) {
        const relative = portablePath(relativeParts(cuaDriverRoot, candidate));
        files.set(relative, { size: stat.size, sha256: sha256(candidate) });
      }
    }
  }
  if (!files.has('runtime-descriptor.json')) {
    throw new Error('cua-driver packaging policy: runtime-descriptor.json is missing from addons/cua-driver');
  }
  return Object.freeze({ sourceAddonsRoot, files });
}

function assertPackagedCuaDriverAssets(cuaDriverPlan, packagedAddonsRoot) {
  if (!cuaDriverPlan || !(cuaDriverPlan.files instanceof Map)) {
    throw new Error('cua-driver packaging policy: a validated source plan is required for post-copy verification');
  }
  const addonRoot = path.join(packagedAddonsRoot, 'cua-driver');
  const actualFiles = [];
  const pending = [addonRoot];
  while (pending.length > 0) {
    const directory = pending.pop();
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch { throw new Error('cua-driver packaging policy: packaged add-on root is missing'); }
    for (const entry of entries) {
      const candidate = path.join(directory, entry.name);
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) throw new Error(`cua-driver packaging policy: packaged tree contains a symlink: ${candidate}`);
      if (stat.isDirectory()) pending.push(candidate);
      else if (stat.isFile()) actualFiles.push(portablePath(relativeParts(addonRoot, candidate)));
    }
  }
  actualFiles.sort();
  const expectedFiles = [...cuaDriverPlan.files.keys()].sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
    const actual = new Set(actualFiles);
    const expected = new Set(expectedFiles);
    const extras = actualFiles.filter((relative) => !expected.has(relative));
    const missing = expectedFiles.filter((relative) => !actual.has(relative));
    throw new Error(`cua-driver packaging policy: packaged graph mismatch (extra: ${extras.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'})`);
  }
  let totalBytes = 0;
  for (const relative of expectedFiles) {
    const evidence = cuaDriverPlan.files.get(relative);
    const packaged = path.join(addonRoot, ...relative.split('/'));
    const stat = assertRegularFile(packaged, `packaged cua-driver/${relative}`);
    if (stat.size !== evidence.size || sha256(packaged) !== evidence.sha256) {
      throw new Error(`cua-driver packaging policy: packaged bytes differ from the reviewed source graph: ${relative}`);
    }
    totalBytes += stat.size;
  }
  return Object.freeze({ fileCount: expectedFiles.length, totalBytes });
}

function createBundledAddonCopyPolicy(sourceAddonsRoot) {
  const cuaDriverRoot = path.join(sourceAddonsRoot, 'cua-driver');
  const cuaDriverPlan = fs.existsSync(cuaDriverRoot) ? createCuaDriverPackagingPlan(sourceAddonsRoot) : null;
  return Object.freeze({
    cuaDriverPlan,
    filter(source) { return shouldCopyBundledAddonAsset(sourceAddonsRoot, source); },
  });
}

module.exports = {
  assertPackagedCuaDriverAssets,
  createBundledAddonCopyPolicy,
  createCuaDriverPackagingPlan,
  shouldCopyScriptAsset,
  shouldCopyBundledAddonAsset,
};
