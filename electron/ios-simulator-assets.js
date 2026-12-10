'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RESOURCE_DIRECTORY = 'ios-simulator';
const HELPER_NAME = 'axe';
const DESCRIPTOR_NAME = 'runtime-descriptor.json';
const NOTICE_NAMES = ['LICENSE.AXe', 'THIRD_PARTY_LICENSES.AXe', 'UPSTREAM.md'];
const DESCRIPTOR_KEYS = new Set([
  'schemaVersion',
  'mobileBuildMcpVersion',
  'axeVersion',
  'axeSha256',
  'frameworksSha256',
  'frameworkNames',
  'upstreamRepository',
  'upstreamTag',
  'upstreamCommit',
  'architectures',
]);

function assetError(message, code = 'ios_simulator_asset_invalid') {
  return Object.assign(new Error(message), { code });
}

function sha256(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function treeSha256(root) {
  const entries = [];
  function visit(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
      const absolute = path.join(directory, name);
      const stat = fs.lstatSync(absolute);
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      if (stat.isSymbolicLink()) throw assetError(`The AXe frameworks tree contains a symlink: ${relative}`);
      if (stat.isDirectory()) {
        entries.push(['d', relative, '']);
        visit(absolute);
      } else if (stat.isFile()) {
        entries.push(['f', relative, sha256(absolute)]);
      } else {
        throw assetError(`The AXe frameworks tree contains a special file: ${relative}`);
      }
    }
  }
  assertDirectory(root, 'AXe frameworks directory');
  visit(root);
  const hash = crypto.createHash('sha256');
  for (const entry of entries) hash.update(`${entry.join('\0')}\n`);
  return Object.freeze({ entries: entries.length, sha256: hash.digest('hex') });
}

function assertRegularFile(file, label, { executable = false } = {}) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { throw assetError(`${label} is missing.`); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw assetError(`${label} must be a regular non-symlink file.`);
  if (executable && process.platform !== 'win32' && (stat.mode & 0o111) === 0) {
    throw assetError(`${label} must be executable.`);
  }
  return stat;
}

function assertDirectory(directory, label) {
  let stat;
  try { stat = fs.lstatSync(directory); } catch { throw assetError(`${label} is missing.`); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw assetError(`${label} must be a real directory.`);
  return stat;
}

function exactRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw assetError(`${label} must be an object.`);
  const keys = Object.keys(value);
  if (keys.some((key) => !DESCRIPTOR_KEYS.has(key)) || keys.length !== DESCRIPTOR_KEYS.size) {
    throw assetError(`${label} has unexpected or missing fields.`);
  }
  return value;
}

function readDescriptor(projectDir) {
  const descriptorPath = path.join(projectDir, 'native', 'ios-simulator', DESCRIPTOR_NAME);
  assertRegularFile(descriptorPath, 'iOS Simulator runtime descriptor');
  let raw;
  try { raw = JSON.parse(fs.readFileSync(descriptorPath, 'utf8')); } catch { throw assetError('The iOS Simulator runtime descriptor is invalid JSON.'); }
  const value = exactRecord(raw, 'The iOS Simulator runtime descriptor');
  if (value.schemaVersion !== 1
    || typeof value.mobileBuildMcpVersion !== 'string'
    || !/^\d+\.\d+\.\d+$/.test(value.mobileBuildMcpVersion)
    || typeof value.axeVersion !== 'string'
    || !/^\d+\.\d+\.\d+$/.test(value.axeVersion)
    || typeof value.axeSha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.axeSha256)
    || typeof value.frameworksSha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.frameworksSha256)
    || !Array.isArray(value.frameworkNames)
    || value.frameworkNames.join(',') !== 'FBControlCore.framework,XCTestBootstrap.framework,FBSimulatorControl.framework,FBDeviceControl.framework'
    || value.upstreamRepository !== 'https://github.com/cameroncooke/AXe'
    || typeof value.upstreamTag !== 'string'
    || typeof value.upstreamCommit !== 'string'
    || !/^[a-f0-9]{40}$/.test(value.upstreamCommit)
    || !Array.isArray(value.architectures)
    || value.architectures.length !== 2
    || value.architectures[0] !== 'x86_64'
    || value.architectures[1] !== 'arm64') {
    throw assetError('The iOS Simulator runtime descriptor has an invalid contract.');
  }
  return Object.freeze({
    ...value,
    architectures: Object.freeze([...value.architectures]),
    frameworkNames: Object.freeze([...value.frameworkNames]),
    descriptorPath,
  });
}

function commandText(command, args, run = execFileSync) {
  try {
    return String(run(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 })).trim();
  } catch {
    throw assetError(`Could not inspect ${path.basename(command)}.`);
  }
}

function inspectIosSimulatorBuildInput({ projectDir, run = execFileSync }) {
  const descriptor = readDescriptor(projectDir);
  const rootPackagePath = path.join(projectDir, 'package.json');
  const installedPackagePath = path.join(projectDir, 'node_modules', 'mobilebuildmcp', 'package.json');
  assertRegularFile(rootPackagePath, 'Cortex package manifest');
  assertRegularFile(installedPackagePath, 'Installed MobileBuildMCP package manifest');
  const rootPackage = JSON.parse(fs.readFileSync(rootPackagePath, 'utf8'));
  const installedPackage = JSON.parse(fs.readFileSync(installedPackagePath, 'utf8'));
  if (rootPackage.devDependencies?.mobilebuildmcp !== descriptor.mobileBuildMcpVersion) {
    throw assetError('Cortex must pin the exact reviewed MobileBuildMCP version.');
  }
  if (installedPackage.name !== 'mobilebuildmcp' || installedPackage.version !== descriptor.mobileBuildMcpVersion) {
    throw assetError('The installed MobileBuildMCP package does not match the reviewed descriptor.');
  }

  const helperPath = path.join(projectDir, 'node_modules', 'mobilebuildmcp', 'bundled', HELPER_NAME);
  assertRegularFile(helperPath, 'MobileBuildMCP AXe helper', { executable: true });
  if (sha256(helperPath) !== descriptor.axeSha256) throw assetError('The MobileBuildMCP AXe helper hash does not match the reviewed descriptor.');
  if (commandText(helperPath, ['--version'], run) !== descriptor.axeVersion) throw assetError('The MobileBuildMCP AXe helper version does not match the reviewed descriptor.');
  const archs = commandText('/usr/bin/lipo', ['-archs', helperPath], run).split(/\s+/).filter(Boolean);
  if (archs.join(',') !== descriptor.architectures.join(',')) throw assetError('The MobileBuildMCP AXe helper architectures do not match the reviewed descriptor.');
  const frameworksRoot = path.join(projectDir, 'node_modules', 'mobilebuildmcp', 'bundled', 'Frameworks');
  assertDirectory(frameworksRoot, 'MobileBuildMCP AXe frameworks');
  const frameworkNames = fs.readdirSync(frameworksRoot).sort();
  if (frameworkNames.join(',') !== [...descriptor.frameworkNames].sort().join(',')) {
    throw assetError('The MobileBuildMCP AXe framework set does not match the reviewed descriptor.');
  }
  const frameworks = treeSha256(frameworksRoot);
  if (frameworks.sha256 !== descriptor.frameworksSha256) throw assetError('The MobileBuildMCP AXe frameworks hash does not match the reviewed descriptor.');

  const noticeRoot = path.join(projectDir, 'native', 'ios-simulator');
  const notices = NOTICE_NAMES.map((name) => {
    const file = path.join(noticeRoot, name);
    const stat = assertRegularFile(file, `iOS Simulator notice ${name}`);
    if (stat.size < 16 || stat.size > 128 * 1024) throw assetError(`iOS Simulator notice ${name} has an invalid size.`);
    return { name, file };
  });
  return Object.freeze({ descriptor, helperPath, frameworksRoot, notices });
}

function copyIosSimulatorAssetsToStandalone({ projectDir, standaloneDir, platform = process.platform, run = execFileSync }) {
  const destination = path.join(standaloneDir, RESOURCE_DIRECTORY);
  fs.rmSync(destination, { recursive: true, force: true });
  if (platform !== 'darwin') return Object.freeze({ copied: false, destination });
  const inspected = inspectIosSimulatorBuildInput({ projectDir, run });
  fs.mkdirSync(destination, { recursive: false });
  const helper = path.join(destination, HELPER_NAME);
  fs.copyFileSync(inspected.helperPath, helper, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(helper, 0o555);
  fs.cpSync(inspected.frameworksRoot, path.join(destination, 'Frameworks'), {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  fs.copyFileSync(inspected.descriptor.descriptorPath, path.join(destination, DESCRIPTOR_NAME), fs.constants.COPYFILE_EXCL);
  fs.chmodSync(path.join(destination, DESCRIPTOR_NAME), 0o444);
  for (const notice of inspected.notices) {
    fs.copyFileSync(notice.file, path.join(destination, notice.name), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(path.join(destination, notice.name), 0o444);
  }
  assertStandaloneIosSimulatorAssets(destination, {
    expectedSha256: inspected.descriptor.axeSha256,
    expectedFrameworksSha256: inspected.descriptor.frameworksSha256,
    expectedArchs: inspected.descriptor.architectures,
    run,
  });
  return Object.freeze({ copied: true, destination, helper, axeVersion: inspected.descriptor.axeVersion });
}

function assertStandaloneIosSimulatorAssets(directory, { expectedSha256, expectedFrameworksSha256, expectedArchs, run = execFileSync } = {}) {
  const descriptor = exactRecord(JSON.parse(fs.readFileSync(path.join(directory, DESCRIPTOR_NAME), 'utf8')), 'Packaged iOS Simulator descriptor');
  const helper = path.join(directory, HELPER_NAME);
  assertRegularFile(helper, 'Packaged AXe helper', { executable: true });
  for (const name of NOTICE_NAMES) assertRegularFile(path.join(directory, name), `Packaged iOS Simulator notice ${name}`);
  const frameworks = treeSha256(path.join(directory, 'Frameworks'));
  if (expectedFrameworksSha256 && frameworks.sha256 !== expectedFrameworksSha256) {
    throw assetError('The standalone AXe framework bytes changed during copy.');
  }
  const actualHash = sha256(helper);
  if (expectedSha256 && actualHash !== expectedSha256) throw assetError('The standalone AXe helper bytes changed during copy.');
  const actualArchs = commandText('/usr/bin/lipo', ['-archs', helper], run).split(/\s+/).filter(Boolean);
  if (expectedArchs && actualArchs.join(',') !== [...expectedArchs].join(',')) throw assetError('The standalone AXe helper architectures are invalid.');
  return Object.freeze({ descriptor, helper, sha256: actualHash, architectures: actualArchs, frameworks });
}

function thinPackagedIosSimulatorHelper({ standaloneDir, targetArch, run = execFileSync }) {
  const directory = path.join(standaloneDir, RESOURCE_DIRECTORY);
  const helper = path.join(directory, HELPER_NAME);
  const descriptor = readPackagedDescriptor(directory);
  assertRegularFile(helper, 'Packaged AXe helper', { executable: true });
  const lipoArch = targetArch === 'x64' ? 'x86_64' : targetArch;
  if (!['x86_64', 'arm64'].includes(lipoArch)) throw assetError(`Unsupported iOS Simulator target architecture: ${targetArch}`);
  const binaries = [
    helper,
    ...descriptor.frameworkNames.map((name) => path.join(directory, 'Frameworks', name, 'Versions', 'A', name.replace(/\.framework$/, ''))),
  ];
  for (const binary of binaries) {
    assertRegularFile(binary, `Packaged AXe binary ${path.basename(binary)}`, { executable: true });
    const temporary = `${binary}.${lipoArch}.thin`;
    try {
      run('/usr/bin/lipo', [binary, '-thin', lipoArch, '-output', temporary], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
      assertRegularFile(temporary, `Thinned AXe binary ${path.basename(binary)}`);
      fs.chmodSync(temporary, 0o555);
      fs.renameSync(temporary, binary);
    } finally {
      try { fs.unlinkSync(temporary); } catch { /* The successful rename consumes it. */ }
    }
    const actual = commandText('/usr/bin/lipo', ['-archs', binary], run);
    if (actual !== lipoArch) throw assetError(`Packaged AXe binary ${path.basename(binary)} was not thinned to ${lipoArch}.`);
  }
  for (const name of descriptor.frameworkNames) {
    const framework = path.join(directory, 'Frameworks', name);
    fs.rmSync(path.join(framework, 'Versions', 'A', '_CodeSignature'), { recursive: true, force: true });
    fs.rmSync(path.join(framework, 'Versions', 'A', 'Headers'), { recursive: true, force: true });
    fs.rmSync(path.join(framework, 'Versions', 'A', 'Modules'), { recursive: true, force: true });
    const binary = name.replace(/\.framework$/, '');
    const links = [
      [path.join('Versions', 'Current'), 'A', 'dir'],
      [binary, path.join('Versions', 'Current', binary), 'file'],
      ['Resources', path.join('Versions', 'Current', 'Resources'), 'dir'],
    ];
    for (const [relative, target, type] of links) {
      const link = path.join(framework, relative);
      if (fs.existsSync(link) || fs.lstatSync(link, { throwIfNoEntry: false })) {
        throw assetError(`Packaged AXe framework link already exists: ${name}/${relative}`);
      }
      fs.symlinkSync(target, link, type);
    }
  }
  return Object.freeze({ helper, architecture: lipoArch, axeVersion: descriptor.axeVersion, sha256: sha256(helper) });
}

function readPackagedDescriptor(directory) {
  const file = path.join(directory, DESCRIPTOR_NAME);
  assertRegularFile(file, 'Packaged iOS Simulator descriptor');
  try { return exactRecord(JSON.parse(fs.readFileSync(file, 'utf8')), 'Packaged iOS Simulator descriptor'); }
  catch (error) { if (error?.code) throw error; throw assetError('Packaged iOS Simulator descriptor is invalid JSON.'); }
}

module.exports = {
  DESCRIPTOR_NAME,
  HELPER_NAME,
  NOTICE_NAMES,
  RESOURCE_DIRECTORY,
  assertStandaloneIosSimulatorAssets,
  copyIosSimulatorAssetsToStandalone,
  inspectIosSimulatorBuildInput,
  readDescriptor,
  sha256,
  treeSha256,
  thinPackagedIosSimulatorHelper,
};
