const crypto = require('crypto');
const path = require('path');
const {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} = require('fs');

const RESOURCE_DIRECTORY = 'cortex-call-audio';
const PACKAGED_MANIFEST_NAME = 'CortexCallAudio.release.json';
const PACKAGED_SHA256_NAME = 'CortexCallAudio.release.sha256';
const PACKAGED_DOCTOR_NAME = 'cortex-call-audio-doctor';
const PACKAGE_ID = 'com.local.cortex.call-audio.pkg';
const DRIVER_BUNDLE_ID = 'com.local.cortex.call-audio';
const DRIVER_INSTALL_PATH = '/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver';
const DRIVER_INFO_PLIST_PATH = `${DRIVER_INSTALL_PATH}/Contents/Info.plist`;
const ARTIFACT_ID = 'cortex-call-audio-macos';
const STATUS = Object.freeze({
  unavailable: 'unavailable',
  installRequired: 'install_required',
  restartRequired: 'restart_required',
  ready: 'ready',
  blocked: 'blocked',
});
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:[.-][0-9A-Za-z][0-9A-Za-z.-]*)?$/;
const BUILD = /^[1-9][0-9]*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;
const NOTARY_ID = /^[0-9A-Fa-f-]{36}$/;
const CANONICAL_DEVICES = Object.freeze([
  Object.freeze({ name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output' }),
  Object.freeze({ name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input' }),
  Object.freeze({ name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output' }),
  Object.freeze({ name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input' }),
]);
const PACKAGED_FEATURE_FLAGS = Object.freeze([
  'CORTEX_LOCAL_CONCIERGE_ENABLED',
  'CORTEX_LOCAL_CONCIERGE_UI',
  'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL',
  'CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL',
  'CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF',
  'CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME',
]);

function assetError(message, code = 'call_audio_asset_invalid') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function exactKeys(value, required, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw assetError(`${label} must be an object.`);
  }
  const actual = Object.keys(value).sort();
  const expected = [...required].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw assetError(`${label} has an unexpected schema.`);
  }
}

function requiredString(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw assetError(`${label} is invalid.`);
  }
  return value;
}

function validateReleaseManifest(value, { expectedVersion, expectedTeamId } = {}) {
  exactKeys(value, [
    'schemaVersion', 'artifactId', 'releaseVersion', 'buildNumber', 'package',
    'driver', 'signing', 'receipt', 'canonicalDevices',
  ], 'release manifest');
  if (value.schemaVersion !== 1 || value.artifactId !== ARTIFACT_ID) {
    throw assetError('Release manifest identity is invalid.');
  }
  const releaseVersion = requiredString(value.releaseVersion, VERSION, 'releaseVersion');
  const buildNumber = requiredString(value.buildNumber, BUILD, 'buildNumber');
  if (expectedVersion !== undefined && releaseVersion !== expectedVersion) {
    throw assetError('Release manifest version does not match the pinned package version.');
  }

  exactKeys(value.package, ['file', 'identifier', 'version', 'sha256', 'teamId', 'notarizationSubmissionId'], 'package');
  const expectedPackageFile = `CortexCallAudio-${releaseVersion}.pkg`;
  if (value.package.file !== expectedPackageFile || path.basename(value.package.file) !== value.package.file) {
    throw assetError('Release package filename is invalid.');
  }
  if (value.package.identifier !== PACKAGE_ID || value.package.version !== releaseVersion) {
    throw assetError('Release package identity or version is invalid.');
  }
  requiredString(value.package.sha256, SHA256, 'package.sha256');
  const teamId = requiredString(value.package.teamId, TEAM_ID, 'package.teamId');
  requiredString(value.package.notarizationSubmissionId, NOTARY_ID, 'package.notarizationSubmissionId');
  if (expectedTeamId !== undefined && teamId !== expectedTeamId) {
    throw assetError('Release package Team ID does not match the pinned application Team ID.');
  }

  exactKeys(value.driver, [
    'bundleIdentifier', 'bundleVersion', 'shortVersion', 'teamId', 'installPath',
    'executableSha256', 'infoPlistSha256',
  ], 'driver');
  if (
    value.driver.bundleIdentifier !== DRIVER_BUNDLE_ID
    || value.driver.bundleVersion !== buildNumber
    || value.driver.shortVersion !== releaseVersion
    || value.driver.teamId !== teamId
    || value.driver.installPath !== DRIVER_INSTALL_PATH
  ) throw assetError('Release driver identity, version, or ownership is invalid.');
  requiredString(value.driver.executableSha256, SHA256, 'driver.executableSha256');
  requiredString(value.driver.infoPlistSha256, SHA256, 'driver.infoPlistSha256');

  exactKeys(value.signing, [
    'teamId', 'applicationIdentity', 'installerIdentity', 'hardenedRuntime',
    'timestamped', 'notarized', 'stapled',
  ], 'signing');
  if (
    value.signing.teamId !== teamId
    || value.signing.hardenedRuntime !== true
    || value.signing.timestamped !== true
    || value.signing.notarized !== true
    || value.signing.stapled !== true
  ) throw assetError('Release signing policy is invalid.');
  const escapedTeam = teamId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  requiredString(value.signing.applicationIdentity, new RegExp(`^Developer ID Application: .+ \\(${escapedTeam}\\)$`), 'signing.applicationIdentity');
  requiredString(value.signing.installerIdentity, new RegExp(`^Developer ID Installer: .+ \\(${escapedTeam}\\)$`), 'signing.installerIdentity');

  exactKeys(value.receipt, ['packageIdentifier', 'packageVersion', 'ownership', 'installerScripts'], 'receipt');
  if (
    value.receipt.packageIdentifier !== PACKAGE_ID
    || value.receipt.packageVersion !== releaseVersion
    || value.receipt.ownership !== 'recommended'
    || value.receipt.installerScripts !== false
  ) throw assetError('Release package receipt policy is invalid.');

  if (!Array.isArray(value.canonicalDevices) || value.canonicalDevices.length !== CANONICAL_DEVICES.length) {
    throw assetError('Release canonical device list is invalid.');
  }
  for (let index = 0; index < CANONICAL_DEVICES.length; index += 1) {
    exactKeys(value.canonicalDevices[index], ['name', 'uid', 'direction'], `canonicalDevices[${index}]`);
    const expected = CANONICAL_DEVICES[index];
    const actual = value.canonicalDevices[index];
    if (actual.name !== expected.name || actual.uid !== expected.uid || actual.direction !== expected.direction) {
      throw assetError('Release canonical device identity is invalid.');
    }
  }
  return value;
}

function assertRealRegularFile(file, label) {
  let stat;
  try {
    stat = lstatSync(file);
  } catch {
    throw assetError(`${label} is missing.`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw assetError(`${label} must be a real regular file.`);
  return realpathSync(file);
}

function assertRealDirectory(directory, label) {
  let stat;
  try {
    stat = lstatSync(directory);
  } catch {
    throw assetError(`${label} is missing.`);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw assetError(`${label} must be a real directory.`);
  return realpathSync(directory);
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function sha256FileSync(file) {
  return crypto.createHash('sha256').update(readFileSync(file)).digest('hex');
}

function inspectReleaseAssetDirectory({ sourceDir, releaseVersion, expectedTeamId }) {
  if (!path.isAbsolute(sourceDir || '')) throw assetError('Release asset directory must be absolute.');
  requiredString(releaseVersion, VERSION, 'pinned release version');
  requiredString(expectedTeamId, TEAM_ID, 'pinned application Team ID');
  const realSourceDir = assertRealDirectory(sourceDir, 'Release asset directory');
  const manifestPath = path.join(sourceDir, `CortexCallAudio-${releaseVersion}.release.json`);
  if (!isWithin(realSourceDir, assertRealRegularFile(manifestPath, 'Release manifest'))) {
    throw assetError('Release manifest escaped the release asset directory.');
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    throw assetError('Release manifest is not valid JSON.');
  }
  validateReleaseManifest(manifest, { expectedVersion: releaseVersion, expectedTeamId });
  const packagePath = path.join(sourceDir, manifest.package.file);
  if (!isWithin(realSourceDir, assertRealRegularFile(packagePath, 'Release package'))) {
    throw assetError('Release package escaped the release asset directory.');
  }
  if (sha256FileSync(packagePath) !== manifest.package.sha256) {
    throw assetError('Release package SHA-256 does not match the signed manifest resource.');
  }
  const sha256Path = path.join(sourceDir, `${manifest.package.file}.sha256`);
  if (!isWithin(realSourceDir, assertRealRegularFile(sha256Path, 'Release SHA-256 sidecar'))) {
    throw assetError('Release SHA-256 sidecar escaped the release asset directory.');
  }
  if (readFileSync(sha256Path, 'utf8') !== `${manifest.package.sha256}  ${manifest.package.file}\n`) {
    throw assetError('Release SHA-256 sidecar does not exactly match the release manifest.');
  }
  return Object.freeze({ manifest, manifestPath, packagePath, sha256Path });
}

function inspectPackagedReleaseAssets({ resourcesPath, requireDoctor = true }) {
  try {
    const assetDir = path.join(resourcesPath, RESOURCE_DIRECTORY);
    const realAssetDir = assertRealDirectory(assetDir, 'Packaged Call Audio resource directory');
    const manifestPath = path.join(assetDir, PACKAGED_MANIFEST_NAME);
    if (!isWithin(realAssetDir, assertRealRegularFile(manifestPath, 'Packaged release manifest'))) {
      throw assetError('Packaged release manifest escaped its signed resource directory.');
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    validateReleaseManifest(manifest);
    const sha256Path = path.join(assetDir, PACKAGED_SHA256_NAME);
    if (!isWithin(realAssetDir, assertRealRegularFile(sha256Path, 'Packaged release SHA-256 sidecar'))) {
      throw assetError('Packaged release SHA-256 sidecar escaped its signed resource directory.');
    }
    if (readFileSync(sha256Path, 'utf8') !== `${sha256FileSync(manifestPath)}\n`) {
      throw assetError('Packaged release manifest SHA-256 pin is invalid.');
    }
    const packagePath = path.join(assetDir, manifest.package.file);
    if (!isWithin(realAssetDir, assertRealRegularFile(packagePath, 'Packaged release package'))) {
      throw assetError('Packaged release package escaped its signed resource directory.');
    }
    if (sha256FileSync(packagePath) !== manifest.package.sha256) throw assetError('Packaged release package hash is invalid.');
    let doctorPath;
    if (requireDoctor) {
      doctorPath = path.join(assetDir, PACKAGED_DOCTOR_NAME);
      if (!isWithin(realAssetDir, assertRealRegularFile(doctorPath, 'Packaged Call Audio doctor'))) {
        throw assetError('Packaged Call Audio doctor escaped its signed resource directory.');
      }
      const doctorStat = lstatSync(doctorPath);
      const magic = readFileSync(doctorPath).subarray(0, 4).toString('hex');
      if (doctorStat.size < 4 || doctorStat.size > 8 * 1024 * 1024 || (doctorStat.mode & 0o111) === 0
          || !new Set(['feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca']).has(magic)) {
        throw assetError('Packaged Call Audio doctor is invalid.');
      }
    }
    return Object.freeze({ available: true, manifest, packagePath, doctorPath });
  } catch {
    return Object.freeze({ available: false });
  }
}

/**
 * A signed packaged release that contains the complete, validated Call Audio
 * asset set ships the reviewed renderer/direct-call/Phone handoff path as a
 * product feature. Preserve any explicit operator override, including "0";
 * only fill flags that are genuinely absent. Development and tampered or
 * incomplete bundles remain disabled.
 */
function enablePackagedCallAudioFeatureDefaults({
  env = process.env,
  resourcesPath,
  isPackaged,
  platform = process.platform,
}) {
  if (platform !== 'darwin' || isPackaged !== true) return false;
  if (!inspectPackagedReleaseAssets({ resourcesPath }).available) return false;
  for (const flag of PACKAGED_FEATURE_FLAGS) {
    if (typeof env[flag] !== 'string') env[flag] = '1';
  }
  return true;
}

function copyReleaseAssetsBeforeSigning({ sourceDir, releaseVersion, expectedTeamId, resourcesDir }) {
  const validated = inspectReleaseAssetDirectory({ sourceDir, releaseVersion, expectedTeamId });
  const destination = path.join(resourcesDir, RESOURCE_DIRECTORY);
  if (existsSync(destination)) throw assetError('Packaged Call Audio resource destination already exists.');
  mkdirSync(destination, { recursive: false });
  try {
    copyFileSync(validated.manifestPath, path.join(destination, PACKAGED_MANIFEST_NAME), constants.COPYFILE_EXCL);
    // The source sidecar authenticates the released package and was checked by
    // inspectReleaseAssetDirectory. The fixed signed-resource pin is instead
    // the SHA-256 of the exact manifest bytes consumed by the production
    // authorization doctor; conflating the two would make every valid runtime
    // manifest fail closed.
    writeFileSync(
      path.join(destination, PACKAGED_SHA256_NAME),
      `${sha256FileSync(validated.manifestPath)}\n`,
      { encoding: 'utf8', flag: 'wx', mode: 0o644 },
    );
    copyFileSync(validated.packagePath, path.join(destination, validated.manifest.package.file), constants.COPYFILE_EXCL);
    const packaged = inspectPackagedReleaseAssets({ resourcesPath: resourcesDir, requireDoctor: false });
    if (!packaged.available) throw assetError('Copied Call Audio release assets failed packaged validation.');
  } catch (error) {
    // afterPack operates on a fresh app bundle. Fail the build and leave its
    // partial output for inspection; never try to recursively remove a path
    // derived from packaging inputs here.
    throw error;
  }
  return Object.freeze({ copied: true, releaseVersion });
}

function packagedDoctorReportsReady(stdout) {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > 4 * 1024) return false;
  let value;
  try { value = JSON.parse(stdout); } catch { return false; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.keys(value).sort().join('\0') !== ['blocker', 'devices', 'schemaVersion', 'status'].join('\0')
      || value.schemaVersion !== 1 || value.status !== 'ready' || value.blocker !== null
      || !Array.isArray(value.devices) || value.devices.length !== CANONICAL_DEVICES.length) return false;
  return value.devices.every((device, index) => {
    const expected = CANONICAL_DEVICES[index];
    return device && typeof device === 'object' && !Array.isArray(device)
      && Object.keys(device).sort().join('\0') === ['channelCount', 'direction', 'name', 'sampleRate', 'transport', 'uid'].join('\0')
      && device.name === expected.name && device.uid === expected.uid && device.direction === expected.direction
      && device.sampleRate === 48_000 && device.channelCount === 2 && device.transport === 'virtual';
  });
}

/**
 * The renderer status is advisory only; the Next-side production doctor still
 * owns authorization. This reader upgrades "restart required" to "ready"
 * only when the app-signature-owned fixed probe observes all four endpoints.
 */
function createPackagedCallAudioInstalledStateReader(
  runFixedDoctor,
  readDiskState = defaultInstalledState,
  installedReleaseMatches = defaultInstalledReleaseMatches,
) {
  if (typeof runFixedDoctor !== 'function') throw assetError('Call Audio doctor runner is required.');
  if (typeof readDiskState !== 'function') throw assetError('Call Audio installed-state reader is required.');
  if (typeof installedReleaseMatches !== 'function') throw assetError('Call Audio installed release reader is required.');
  return async (manifest, assets) => {
    const diskState = readDiskState(manifest, assets);
    if (diskState !== STATUS.restartRequired) return diskState;
    try {
      if (await installedReleaseMatches(manifest, assets) !== true) return STATUS.restartRequired;
    } catch {
      return STATUS.restartRequired;
    }
    try {
      return packagedDoctorReportsReady(await runFixedDoctor(assets.doctorPath)) ? STATUS.ready : STATUS.restartRequired;
    } catch {
      return STATUS.restartRequired;
    }
  };
}

function copyCallAudioDoctorBeforeSigning({ doctorPath, resourcesDir }) {
  const source = assertRealRegularFile(doctorPath, 'Production Call Audio doctor');
  const stat = lstatSync(source);
  if (stat.size < 4 || stat.size > 8 * 1024 * 1024 || (stat.mode & 0o111) === 0) {
    throw assetError('Production Call Audio doctor must be a bounded executable file.');
  }
  const magic = readFileSync(source).subarray(0, 4).toString('hex');
  if (!new Set(['feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca']).has(magic)) {
    throw assetError('Production Call Audio doctor must be a Mach-O executable.');
  }
  const assetDir = path.join(resourcesDir, RESOURCE_DIRECTORY);
  assertRealDirectory(assetDir, 'Packaged Call Audio resource directory');
  const destination = path.join(assetDir, PACKAGED_DOCTOR_NAME);
  if (existsSync(destination)) throw assetError('Packaged Call Audio doctor destination already exists.');
  copyFileSync(source, destination, constants.COPYFILE_EXCL);
  const copied = lstatSync(destination);
  if (copied.isSymbolicLink() || !copied.isFile() || (copied.mode & 0o111) === 0) {
    throw assetError('Copied Call Audio doctor is not an executable regular file.');
  }
  return Object.freeze({ copied: true });
}

function isExactTrustedTopFrame(event, mainWindow, appUrl) {
  if (!event?.sender || !event.senderFrame || !event.sender.mainFrame) return false;
  if (!mainWindow || mainWindow.isDestroyed?.()) return false;
  if (event.sender.id !== mainWindow.webContents?.id || event.senderFrame !== event.sender.mainFrame) return false;
  try {
    return new URL(event.senderFrame.url).href === new URL(appUrl).href;
  } catch {
    return false;
  }
}

function defaultInstalledState() {
  try {
    const stat = lstatSync(DRIVER_INSTALL_PATH);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return STATUS.blocked;
    // Files on disk do not prove Core Audio enumerated the signed driver. The
    // production doctor may inject a stronger probe and return ready.
    return STATUS.restartRequired;
  } catch (error) {
    return error?.code === 'ENOENT' ? STATUS.installRequired : STATUS.blocked;
  }
}

function readExactPlistString(xml, key) {
  const matches = [...xml.matchAll(new RegExp(`<key>${key}<\\/key>\\s*<string>([^<]{1,128})<\\/string>`, 'g'))];
  return matches.length === 1 ? matches[0][1] : null;
}

function installedDriverIdentityMatches(manifest, infoPlistBytes) {
  if (!manifest?.driver || !(Buffer.isBuffer(infoPlistBytes) || infoPlistBytes instanceof Uint8Array)) return false;
  if (infoPlistBytes.byteLength < 1 || infoPlistBytes.byteLength > 1024 * 1024) return false;
  const xml = Buffer.from(infoPlistBytes).toString('utf8');
  return readExactPlistString(xml, 'CFBundleIdentifier') === manifest.driver.bundleIdentifier
    && readExactPlistString(xml, 'CFBundleShortVersionString') === manifest.driver.shortVersion
    && readExactPlistString(xml, 'CFBundleVersion') === manifest.driver.bundleVersion;
}

/**
 * Keep the setup UI version-aware with one bounded read of the fixed driver
 * plist. A mismatch only offers the packaged repair installer; it never grants
 * media authority. The complete signature/hash/receipt/device doctor still
 * owns that decision immediately before a real call starts.
 */
function defaultInstalledReleaseMatches(manifest) {
  try {
    const stat = lstatSync(DRIVER_INFO_PLIST_PATH);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size < 1 || stat.size > 1024 * 1024) return false;
    return installedDriverIdentityMatches(manifest, readFileSync(DRIVER_INFO_PLIST_PATH));
  } catch {
    return false;
  }
}

function createCallAudioInstallerController({
  ipcMain,
  shell,
  getMainWindow,
  getAppUrl,
  resourcesPath,
  isPackaged,
  platform = process.platform,
  getInstalledState = defaultInstalledState,
}) {
  const enabled = platform === 'darwin' && isPackaged === true;
  const status = async () => {
    if (!enabled) return STATUS.unavailable;
    const assets = inspectPackagedReleaseAssets({ resourcesPath });
    if (!assets.available) return STATUS.unavailable;
    try {
      const state = await getInstalledState(assets.manifest, assets);
      return Object.values(STATUS).includes(state) && state !== STATUS.unavailable ? state : STATUS.blocked;
    } catch {
      return STATUS.blocked;
    }
  };
  const assertSender = (event) => {
    if (!isExactTrustedTopFrame(event, getMainWindow(), getAppUrl())) {
      throw assetError('Call Audio setup is only available from the Cortex workspace.', 'call_audio_ui_forbidden');
    }
  };
  const openInstaller = async (event) => {
    assertSender(event);
    if (!enabled) return STATUS.unavailable;
    const assets = inspectPackagedReleaseAssets({ resourcesPath });
    if (!assets.available) return STATUS.unavailable;
    const current = await status();
    if (current === STATUS.ready || current === STATUS.blocked) return current;
    try {
      const errorMessage = await shell.openPath(assets.packagePath);
      return errorMessage ? STATUS.blocked : current;
    } catch {
      return STATUS.blocked;
    }
  };
  const registerIpc = () => {
    if (!enabled) return false;
    ipcMain.handle('local-concierge-call-audio:status', (event) => {
      assertSender(event);
      return status();
    });
    ipcMain.handle('local-concierge-call-audio:open-installer', openInstaller);
    return true;
  };
  return Object.freeze({ registerIpc, status, openInstaller });
}

module.exports = {
  ARTIFACT_ID,
  DRIVER_INSTALL_PATH,
  PACKAGED_MANIFEST_NAME,
  PACKAGED_SHA256_NAME,
  PACKAGED_DOCTOR_NAME,
  RESOURCE_DIRECTORY,
  STATUS,
  copyReleaseAssetsBeforeSigning,
  copyCallAudioDoctorBeforeSigning,
  createCallAudioInstallerController,
  createPackagedCallAudioInstalledStateReader,
  enablePackagedCallAudioFeatureDefaults,
  installedDriverIdentityMatches,
  inspectPackagedReleaseAssets,
  inspectReleaseAssetDirectory,
  isExactTrustedTopFrame,
  packagedDoctorReportsReady,
  validateReleaseManifest,
};
