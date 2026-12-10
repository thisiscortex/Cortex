// Build-time policy shared by staging, afterPack and the release Mach-O gate.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TARGET_ARCHES = ['arm64', 'x64'];
const MACHO_MAGIC = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']);
const MAC_STATIC_RESOURCE_SIGN_IGNORE = '\\.(?:asar|bin|body|dat|icns|jpe?g|json|nib|onnx|pak|png|pt|safetensors|ttf|wasm|wav|webp|woff2?)$';
const MAC_STATIC_RESOURCE = new RegExp(MAC_STATIC_RESOURCE_SIGN_IGNORE, 'i');
const PREBUILT_PACKAGES = new Set(['node-pty', 'bufferutil', 'utf-8-validate', 'uiohook-napi']);
function assertTargetArch(arch) {
  if (!TARGET_ARCHES.includes(arch)) throw new Error(`Unsupported macOS target architecture: ${arch}`);
  return arch;
}
function targetPackages(arch) {
  assertTargetArch(arch);
  return [`@img/sharp-darwin-${arch}`, `@img/sharp-libvips-darwin-${arch}`, `@ubjs/node-darwin-${arch}`, `@trycua/cua-driver-darwin-${arch}`];
}
function machoArchitectures(file) {
  const fd = fs.openSync(file, 'r');
  const magic = Buffer.alloc(4);
  try { fs.readSync(fd, magic, 0, 4, 0); } finally { fs.closeSync(fd); }
  if (!MACHO_MAGIC.has(magic.toString('hex'))) return null;
  let description;
  try { description = execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch { description = execFileSync('/usr/bin/file', ['-b', file], { encoding: 'utf8' }); }
  const architectures = [];
  if (/\barm64(?:e)?\b/.test(description)) architectures.push('arm64');
  if (/\bx86_64(?:h)?\b/.test(description)) architectures.push('x64');
  return architectures;
}
function inspectMachOTree(root, arch, { readArch = machoArchitectures, noMachO = false } = {}) {
  if (!noMachO) assertTargetArch(arch);
  const report = { binaries: [], universal: [], failures: [], foreignPackages: [] };
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      const relative = path.relative(root, candidate);
      if (entry.isSymbolicLink()) {
        const resolved = fs.realpathSync(candidate);
        if (!resolved.startsWith(`${fs.realpathSync(root)}${path.sep}`)) report.failures.push(`${relative}: symlink escapes bundle`);
      } else if (entry.isDirectory()) {
        if (!noMachO && /-darwin-(arm64|x64)$/.test(entry.name) && !entry.name.endsWith(`-${arch}`)) report.foreignPackages.push(relative);
        visit(candidate);
      } else if (entry.isFile()) {
        const arches = readArch(candidate);
        if (!arches) continue;
        report.binaries.push(relative);
        if (arches.length > 1) report.universal.push(relative);
        if (noMachO || !arches.includes(arch)) report.failures.push(`${relative}: ${arches.join(', ') || 'unknown Mach-O architecture'}`);
      }
    }
  }
  visit(root);
  report.failures.push(...report.foreignPackages.map((name) => `${name}: foreign macOS package`));
  return report;
}
// Operates on generated dependency trees only, never checkout node_modules.
function pruneNativeTree(root, arch, { readArch = machoArchitectures } = {}) {
  assertTargetArch(arch);
  function visit(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(directory, entry.name);
      if (/-darwin-(arm64|x64)$/.test(entry.name) && !entry.name.endsWith(`-${arch}`)) {
        fs.rmSync(candidate, { recursive: true, force: true });
        continue;
      }
      if (PREBUILT_PACKAGES.has(entry.name)) {
        const build = path.join(candidate, 'build');
        if (fs.existsSync(build) && inspectMachOTree(build, arch, { readArch }).failures.length) {
          const prebuilt = path.join(candidate, 'prebuilds', `darwin-${arch}`);
          if (!fs.existsSync(prebuilt) || inspectMachOTree(prebuilt, arch, { readArch }).failures.length) {
            throw new Error(`${entry.name} needs a darwin-${arch} prebuild; rebuild in target staging with @electron/rebuild --arch ${arch}.`);
          }
          fs.rmSync(build, { recursive: true, force: true });
        }
        const prebuilds = path.join(candidate, 'prebuilds');
        if (fs.existsSync(prebuilds)) for (const name of fs.readdirSync(prebuilds)) {
          if (name !== `darwin-${arch}`) fs.rmSync(path.join(prebuilds, name), { recursive: true, force: true });
        }
      }
      visit(candidate);
    }
  }
  visit(root);
}
function assertNativePackages(root, names) {
  for (const name of names) if (!fs.existsSync(path.join(root, name, 'package.json'))) {
    throw new Error(`Missing target runtime package ${name}; run scripts/prepare-target-arch-modules.mjs for this architecture.`);
  }
}
function normalizeMacStaticResourceModes(root) {
  let normalized = 0;
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(candidate);
      else if (entry.isFile() && MAC_STATIC_RESOURCE.test(candidate)) {
        const stat = fs.lstatSync(candidate);
        if ((stat.mode & 0o111) !== 0) {
          fs.chmodSync(candidate, stat.mode & ~0o111);
          normalized += 1;
        }
      }
    }
  }
  visit(root);
  return normalized;
}
module.exports = {
  MAC_STATIC_RESOURCE_SIGN_IGNORE,
  assertTargetArch,
  targetPackages,
  machoArchitectures,
  inspectMachOTree,
  pruneNativeTree,
  assertNativePackages,
  normalizeMacStaticResourceModes,
};
