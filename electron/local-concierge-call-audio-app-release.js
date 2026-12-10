const path = require('node:path');
const {
  execFileSync,
} = require('node:child_process');
const {
  lstatSync,
  realpathSync,
} = require('node:fs');
const {
  RESOURCE_DIRECTORY,
  inspectPackagedReleaseAssets,
  inspectReleaseAssetDirectory,
} = require('./local-concierge-call-audio-assets');

const TEAM_ID = /^[A-Z0-9]{10}$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:[.-][0-9A-Za-z][0-9A-Za-z.-]*)?$/;
const APP_ID = 'com.local.cortex';
const PRODUCTION_MODE = '1';
const REQUIRED_INPUTS = Object.freeze([
  'CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR',
  'CORTEX_CALL_AUDIO_RELEASE_VERSION',
  'CORTEX_CALL_AUDIO_TEAM_ID',
  'CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY',
]);

function releaseError(message) {
  const error = new Error(message);
  error.code = 'call_audio_app_release_invalid';
  return error;
}

function exactIdentity(teamId, value) {
  return typeof value === 'string'
    && value.startsWith('Developer ID Application: ')
    && value.endsWith(` (${teamId})`)
    && value.length > `Developer ID Application:  (${teamId})`.length
    && !/[\r\n]/.test(value);
}

function identityQualifier(identity) {
  return identity.slice('Developer ID Application: '.length);
}

function notarizationCredentialStrategy(env) {
  const password = [
    ['APPLE_ID', env.APPLE_ID],
    ['APPLE_APP_SPECIFIC_PASSWORD', env.APPLE_APP_SPECIFIC_PASSWORD],
    ['APPLE_TEAM_ID', env.APPLE_TEAM_ID],
  ];
  const api = [
    ['APPLE_API_KEY', env.APPLE_API_KEY],
    ['APPLE_API_KEY_ID', env.APPLE_API_KEY_ID],
    ['APPLE_API_ISSUER', env.APPLE_API_ISSUER],
  ];
  const keychain = [
    ['APPLE_KEYCHAIN_PROFILE', env.APPLE_KEYCHAIN_PROFILE],
  ];
  const strategies = [
    ['apple-id', password],
    ['api-key', api],
    ['keychain-profile', keychain],
  ];
  const selected = [];
  for (const [name, fields] of strategies) {
    const present = fields.filter(([, value]) => typeof value === 'string' && value.length > 0);
    if (present.length === 0) continue;
    if (present.length !== fields.length) {
      const missing = fields.filter(([, value]) => typeof value !== 'string' || value.length === 0).map(([field]) => field);
      throw releaseError(`Incomplete ${name} notarization credentials; missing ${missing.join(', ')}.`);
    }
    selected.push(name);
  }
  if (selected.length !== 1) {
    throw releaseError(selected.length === 0
      ? 'Exactly one complete electron-builder notarization credential strategy is required.'
      : 'Multiple notarization credential strategies are set; select exactly one.');
  }
  if (selected[0] === 'apple-id' && env.APPLE_TEAM_ID !== env.CORTEX_CALL_AUDIO_TEAM_ID) {
    throw releaseError('APPLE_TEAM_ID must match the Call Audio release Team ID.');
  }
  if (selected[0] === 'keychain-profile') {
    if (!/^[A-Za-z0-9._-]+$/.test(env.APPLE_KEYCHAIN_PROFILE)) {
      throw releaseError('APPLE_KEYCHAIN_PROFILE must be an explicit safe profile name.');
    }
    if (typeof env.APPLE_KEYCHAIN === 'string'
        && (env.APPLE_KEYCHAIN.length === 0 || /[\0\r\n]/.test(env.APPLE_KEYCHAIN))) {
      throw releaseError('APPLE_KEYCHAIN is invalid.');
    }
  }
  return selected[0];
}

function preflightCallAudioAppRelease({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'darwin') throw releaseError('Call Audio application releases can only be built on macOS.');
  if (env.CORTEX_CALL_AUDIO_APP_RELEASE !== PRODUCTION_MODE) {
    throw releaseError('CORTEX_CALL_AUDIO_APP_RELEASE=1 is required for the production release lane.');
  }
  for (const name of REQUIRED_INPUTS) {
    if (typeof env[name] !== 'string' || env[name].length === 0) throw releaseError(`${name} must be explicitly set.`);
  }
  if (!VERSION.test(env.CORTEX_CALL_AUDIO_RELEASE_VERSION)) throw releaseError('Call Audio app release version is invalid.');
  if (!TEAM_ID.test(env.CORTEX_CALL_AUDIO_TEAM_ID)) throw releaseError('Call Audio app release Team ID is invalid.');
  if (!exactIdentity(env.CORTEX_CALL_AUDIO_TEAM_ID, env.CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY)) {
    throw releaseError('Call Audio app identity must be an exact Developer ID Application identity for the declared Team ID.');
  }
  const inspected = inspectReleaseAssetDirectory({
    sourceDir: env.CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR,
    releaseVersion: env.CORTEX_CALL_AUDIO_RELEASE_VERSION,
    expectedTeamId: env.CORTEX_CALL_AUDIO_TEAM_ID,
  });
  if (inspected.manifest.signing.applicationIdentity !== env.CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY) {
    throw releaseError('Application and embedded Call Audio driver must use the same exact Developer ID Application identity.');
  }
  const strategy = notarizationCredentialStrategy(env);
  return Object.freeze({
    teamId: env.CORTEX_CALL_AUDIO_TEAM_ID,
    releaseVersion: env.CORTEX_CALL_AUDIO_RELEASE_VERSION,
    identity: env.CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY,
    identityQualifier: identityQualifier(env.CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY),
    credentialStrategy: strategy,
  });
}

function createElectronBuilderReleaseConfig({ env = process.env, platform = process.platform } = {}) {
  const release = preflightCallAudioAppRelease({ env, platform });
  return {
    extends: 'file:package.json',
    forceCodeSigning: true,
    afterSign: 'electron/local-concierge-call-audio-after-sign.js',
    mac: {
      target: 'dmg',
      type: 'distribution',
      identity: release.identityQualifier,
      hardenedRuntime: true,
      strictVerify: true,
      notarize: true,
    },
    dmg: {
      sign: false,
    },
  };
}

function assertRealDirectory(directory, label) {
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw releaseError(`${label} must be a real directory.`);
  }
  const lexical = path.resolve(directory);
  const parent = path.dirname(lexical);
  if (realpathSync(directory) !== path.join(realpathSync(parent), path.basename(lexical))) {
    throw releaseError(`${label} must not traverse a symbolic link.`);
  }
}

function parseCodesignReport(report) {
  const values = new Map();
  for (const line of report.split(/\r?\n/)) {
    const offset = line.indexOf('=');
    if (offset > 0) values.set(line.slice(0, offset), line.slice(offset + 1));
  }
  return values;
}

function assertSignedNotarizedCallAudioApp({ appPath, resourcesPath, release, run = execFileSync }) {
  assertRealDirectory(appPath, 'Packaged Cortex application');
  const expectedResources = path.join(appPath, 'Contents', 'Resources');
  if (path.resolve(resourcesPath) !== expectedResources) throw releaseError('Packaged resource path is not the fixed application Resources directory.');
  const packaged = inspectPackagedReleaseAssets({ resourcesPath });
  if (!packaged.available) throw releaseError('Signed Cortex app is missing the exact Call Audio package, manifest digest, or doctor.');
  if (packaged.manifest.releaseVersion !== release.releaseVersion
      || packaged.manifest.signing.teamId !== release.teamId
      || packaged.manifest.signing.applicationIdentity !== release.identity) {
    throw releaseError('Signed Cortex app Call Audio resources do not match the pinned release identity.');
  }
  const assetDirectory = path.join(resourcesPath, RESOURCE_DIRECTORY);
  assertRealDirectory(assetDirectory, 'Packaged Call Audio resource directory');

  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=4', appPath], { encoding: 'utf8', stdio: 'pipe' });
  let signatureOutput;
  try {
    signatureOutput = run('/usr/bin/codesign', ['-dvvv', appPath], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    signatureOutput = error?.stderr;
    if (!signatureOutput) throw error;
  }
  const signature = String(signatureOutput);
  const fields = parseCodesignReport(signature);
  if (fields.get('Identifier') !== APP_ID
      || fields.get('TeamIdentifier') !== release.teamId
      || fields.get('Authority') !== release.identity
      || !/^CodeDirectory .*flags=.*\(runtime\)/m.test(signature)
      || !fields.has('Timestamp')
      || /adhoc/i.test(signature)) {
    throw releaseError('Cortex app signature is not the exact timestamped hardened Developer ID Application signature.');
  }
  run('/usr/bin/xcrun', ['stapler', 'validate', appPath], { encoding: 'utf8', stdio: 'pipe' });
  run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath], { encoding: 'utf8', stdio: 'pipe' });
  return Object.freeze({ verified: true, releaseVersion: release.releaseVersion, teamId: release.teamId });
}

module.exports = {
  APP_ID,
  REQUIRED_INPUTS,
  assertSignedNotarizedCallAudioApp,
  createElectronBuilderReleaseConfig,
  notarizationCredentialStrategy,
  preflightCallAudioAppRelease,
};
