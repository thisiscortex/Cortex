'use strict';

const { diskFs: fs } = require('./installed-app-filesystem');
const os = require('node:os');
const path = require('node:path');

const PACKAGE_MANAGER = 'bun@1.3.14';
const BUILD_SCRIPT = 'cortex:build';
const OUTPUT_DIRECTORY = 'dist';
const MAX_FILES = 10_000;
const MAX_BYTES = 1024 * 1024 * 1024;

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INSTALLED_APP_BUILD_OUTPUT_INVALID' });
}

function safeBuildPlan(plan) {
  if (!plan || plan.packageManager !== PACKAGE_MANAGER || plan.buildScript !== BUILD_SCRIPT
    || !path.isAbsolute(plan.bunExecutable || '') || !path.isAbsolute(plan.sourceRoot || '')
    || !plan.env || typeof plan.env !== 'object' || Array.isArray(plan.env)) invalid('Cortex build contract is invalid.');
  const bun = fs.lstatSync(plan.bunExecutable, { throwIfNoEntry: false });
  const source = fs.lstatSync(plan.sourceRoot, { throwIfNoEntry: false });
  if (!bun?.isFile() || bun.isSymbolicLink() || !source?.isDirectory() || source.isSymbolicLink()) invalid('Cortex Bun build target is unsafe.');
  for (const key of Object.keys(plan.env)) {
    if (/^(?:CORTEX|OPENAI|ANTHROPIC|GITHUB|GH_|CSC_|APPLE_|AWS_|AZURE_)/i.test(key)
      || /(?:TOKEN|SECRET|PASSWORD|API_KEY|PROXY)/i.test(key) || ['NODE_OPTIONS', 'BUN_OPTIONS', 'RUSTFLAGS'].includes(key)) {
      invalid('Cortex Bun build environment contains a forbidden variable.');
    }
  }
  return plan;
}

function inspectBuildOutput(root) {
  const resolved = path.resolve(root);
  const rootStat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) invalid('cortex:build must create a regular dist directory.');
  const state = { files: 0, bytes: 0 };
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const target = path.join(directory, entry.name);
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (!stat || stat.isSymbolicLink()) invalid('cortex:build output cannot contain symlinks or unstable entries.');
      if (stat.isDirectory()) { walk(target); continue; }
      if (!stat.isFile()) invalid('cortex:build output may contain only regular files and directories.');
      state.files += 1;
      state.bytes += stat.size;
      if (state.files > MAX_FILES || state.bytes > MAX_BYTES) invalid('cortex:build output exceeds the 10,000-file or 1 GiB bound.');
    }
  };
  walk(resolved);
  const entry = path.join(resolved, 'index.html');
  const entryStat = fs.lstatSync(entry, { throwIfNoEntry: false });
  if (!entryStat?.isFile() || entryStat.isSymbolicLink()) invalid('cortex:build output must contain dist/index.html.');
  return state;
}

async function runCortexBuild(input, exec) {
  const plan = safeBuildPlan(input);
  const output = path.join(plan.sourceRoot, OUTPUT_DIRECTORY);
  fs.rmSync(output, { recursive: true, force: true });
  try {
    await exec(plan.bunExecutable, ['run', BUILD_SCRIPT], {
      cwd: plan.sourceRoot,
      env: plan.env,
      timeoutMs: 20 * 60 * 1000,
    });
  } catch (error) {
    const tail = `${error?.stdout || ''}\n${error?.stderr || ''}`
      .replaceAll(os.homedir(), '<home>')
      .split(/\r?\n/).filter(Boolean).slice(-18).join('\n').slice(-8000);
    invalid(`bun run ${BUILD_SCRIPT} failed.${tail ? `\n${tail}` : ''}`);
  }
  inspectBuildOutput(output);
  return output;
}

function copyBuildOutput(source, destination) {
  inspectBuildOutput(source);
  fs.rmSync(destination, { recursive: true, force: true });
  const copy = (from, to) => {
    const stat = fs.lstatSync(from, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) invalid('cortex:build output changed before packaging.');
    if (stat.isDirectory()) {
      fs.mkdirSync(to, { recursive: true, mode: 0o700 });
      for (const entry of fs.readdirSync(from, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        copy(path.join(from, entry.name), path.join(to, entry.name));
      }
      return;
    }
    if (!stat.isFile()) invalid('cortex:build output contains an unsupported entry.');
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
    let descriptor;
    try { descriptor = fs.openSync(from, flags); }
    catch { invalid('cortex:build output could not be opened without following links.'); }
    try {
      const before = fs.fstatSync(descriptor);
      const bytes = fs.readFileSync(descriptor);
      const after = fs.fstatSync(descriptor);
      if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
        || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
        || before.size !== stat.size) invalid('cortex:build output changed while it was copied.');
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      fs.writeFileSync(to, bytes, { mode: stat.mode & 0o777, flag: 'wx' });
    } finally { fs.closeSync(descriptor); }
  };
  copy(source, destination);
  return inspectBuildOutput(destination);
}

module.exports = {
  BUILD_SCRIPT,
  OUTPUT_DIRECTORY,
  PACKAGE_MANAGER,
  copyBuildOutput,
  inspectBuildOutput,
  runCortexBuild,
  safeBuildPlan,
};
