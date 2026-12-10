import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CORTEX_CALL_AUDIO_AI_VOICE,
  CORTEX_CALL_AUDIO_CALL_CAPTURE,
  CORTEX_CALL_AUDIO_CALL_OUTPUT,
  CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
  CORTEX_CALL_AUDIO_PHONE_MIC,
  type CortexCallAudioDeviceBinding,
} from './call-audio-runtime';
import { CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH } from './call-audio-artifact';
import { readBundledCortexCallAudioCoreAudioDevices } from './call-audio-coreaudio-evidence';

export const CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID = 'com.local.cortex.call-audio.pkg' as const;
export const CORTEX_CALL_AUDIO_RELEASE_MANIFEST_MAX_BYTES = 64 * 1024;
export const CORTEX_CALL_AUDIO_DOCTOR_MAX_OUTPUT_BYTES = 64 * 1024;
export const CORTEX_CALL_AUDIO_DOCTOR_TIMEOUT_MS = 2_500;

const DRIVER_EXECUTABLE_PATH = `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}/Contents/MacOS/CortexCallAudio` as const;
const DRIVER_INFO_PLIST_PATH = `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}/Contents/Info.plist` as const;
const SAFE_VERSION = /^[0-9]+(?:\.[0-9]+){0,2}(?:[-+][A-Za-z0-9.-]{1,96})?$/;
const SHA256 = /^[a-f0-9]{64}$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;
const BUILD_NUMBER = /^[1-9][0-9]{0,17}$/;
const NOTARY_ID = /^[0-9A-Fa-f-]{36}$/;

const CANONICAL_DEVICES = Object.freeze([
  CORTEX_CALL_AUDIO_AI_VOICE,
  CORTEX_CALL_AUDIO_PHONE_MIC,
  CORTEX_CALL_AUDIO_CALL_OUTPUT,
  CORTEX_CALL_AUDIO_CALL_CAPTURE,
]);

export interface CortexCallAudioReleaseManifest {
  schemaVersion: 1;
  artifactId: typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID;
  releaseVersion: string;
  buildNumber: string;
  package: {
    file: string;
    identifier: typeof CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID;
    version: string;
    sha256: string;
    teamId: string;
    notarizationSubmissionId: string;
  };
  driver: {
    bundleIdentifier: typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER;
    bundleVersion: string;
    shortVersion: string;
    teamId: string;
    installPath: typeof CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH;
    executableSha256: string;
    infoPlistSha256: string;
  };
  signing: {
    teamId: string;
    applicationIdentity: string;
    installerIdentity: string;
    hardenedRuntime: true;
    timestamped: true;
    notarized: true;
    stapled: true;
  };
  receipt: {
    packageIdentifier: typeof CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID;
    packageVersion: string;
    ownership: 'recommended';
    installerScripts: false;
  };
  canonicalDevices: readonly CortexCallAudioDeviceBinding[];
}

/**
 * Bytes and their release pin are loaded from the signed application resource
 * tree. Neither value may come from a renderer, campaign, environment-selected
 * path, downloaded file, or install receipt.
 */
export interface CortexCallAudioProductionDoctorInput {
  platform: string;
  arch?: string;
  releaseManifestBytes: Uint8Array;
  releaseManifestSha256: string;
}

export interface CortexCallAudioDoctorCommandResult {
  status: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

/**
 * Narrow injectable host port. Production implementations must enumerate the
 * CoreAudio registry itself and return every matching endpoint, including UID
 * and direction. The doctor never supplies a caller-selected device or path.
 */
export interface CortexCallAudioProductionDoctorPort {
  runFixedCommand(command: 'verify-driver-signature' | 'describe-driver-signature' | 'read-driver-version' | 'read-package-receipt'): CortexCallAudioDoctorCommandResult;
  readCanonicalCoreAudioDevices(): readonly unknown[];
  lstatFixedPath(target: 'driver-bundle' | 'driver-executable' | 'driver-info-plist'): { symbolicLink: boolean; file: boolean; directory: boolean; size: number };
  realpathFixedPath(target: 'driver-bundle' | 'driver-executable' | 'driver-info-plist'): string;
  readDriverExecutable(): Uint8Array;
  readDriverInfoPlist(): Uint8Array;
}

export type CortexCallAudioDoctorBlocker =
  | 'unsupported_platform'
  | 'release_manifest_unavailable'
  | 'release_manifest_invalid'
  | 'release_manifest_integrity_mismatch'
  | 'driver_path_invalid'
  | 'driver_signature_invalid'
  | 'driver_identity_mismatch'
  | 'driver_integrity_mismatch'
  | 'package_receipt_invalid'
  | 'coreaudio_devices_mismatch'
  | 'doctor_probe_failed';

export type CortexCallAudioProductionReadiness =
  | { status: 'blocked'; blocker: CortexCallAudioDoctorBlocker }
  | {
    status: 'ready';
    profile: 'cortex-driver-v1';
    nativeRouteDigest: string;
    nativeReceiptDigest: string;
  };

function sha256(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex');
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => keys.includes(key));
}

function boundedText(value: unknown, pattern: RegExp, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && pattern.test(value);
}

function sameDevice(value: unknown, expected: CortexCallAudioDeviceBinding): boolean {
  const item = plainRecord(value);
  return !!item
    && exactKeys(item, ['name', 'uid', 'direction'])
    && item.name === expected.name
    && item.uid === expected.uid
    && item.direction === expected.direction;
}

export function validateCortexCallAudioReleaseManifest(value: unknown): CortexCallAudioReleaseManifest | null {
  const root = plainRecord(value);
  if (!root || !exactKeys(root, [
    'schemaVersion', 'artifactId', 'releaseVersion', 'buildNumber', 'package', 'driver', 'signing', 'receipt', 'canonicalDevices',
  ])) return null;
  if (
    root.schemaVersion !== 1
    || root.artifactId !== CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID
    || !boundedText(root.releaseVersion, SAFE_VERSION, 128)
    || !boundedText(root.buildNumber, BUILD_NUMBER, 18)
  ) return null;

  const packageIdentity = plainRecord(root.package);
  const driver = plainRecord(root.driver);
  const signing = plainRecord(root.signing);
  const receipt = plainRecord(root.receipt);
  if (
    !packageIdentity || !exactKeys(packageIdentity, ['file', 'identifier', 'version', 'sha256', 'teamId', 'notarizationSubmissionId'])
    || packageIdentity.file !== `CortexCallAudio-${root.releaseVersion}.pkg`
    || packageIdentity.identifier !== CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID
    || packageIdentity.version !== root.releaseVersion
    || !boundedText(packageIdentity.sha256, SHA256, 64)
    || !boundedText(packageIdentity.teamId, TEAM_ID, 10)
    || !boundedText(packageIdentity.notarizationSubmissionId, NOTARY_ID, 36)
    || !driver || !exactKeys(driver, [
      'bundleIdentifier', 'bundleVersion', 'shortVersion', 'teamId', 'installPath', 'executableSha256', 'infoPlistSha256',
    ])
    || driver.bundleIdentifier !== CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER
    || driver.bundleVersion !== root.buildNumber
    || driver.shortVersion !== root.releaseVersion
    || !boundedText(driver.teamId, TEAM_ID, 10)
    || driver.installPath !== CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH
    || !boundedText(driver.executableSha256, SHA256, 64)
    || !boundedText(driver.infoPlistSha256, SHA256, 64)
    || !signing || !exactKeys(signing, [
      'teamId', 'applicationIdentity', 'installerIdentity', 'hardenedRuntime', 'timestamped', 'notarized', 'stapled',
    ])
    || !boundedText(signing.teamId, TEAM_ID, 10)
    || signing.applicationIdentity !== `Developer ID Application: ${String(signing.applicationIdentity).match(/^Developer ID Application: (.+) \(([A-Z0-9]{10})\)$/)?.[1] || ''} (${signing.teamId})`
    || signing.installerIdentity !== `Developer ID Installer: ${String(signing.installerIdentity).match(/^Developer ID Installer: (.+) \(([A-Z0-9]{10})\)$/)?.[1] || ''} (${signing.teamId})`
    || signing.hardenedRuntime !== true || signing.timestamped !== true || signing.notarized !== true || signing.stapled !== true
    || !receipt || !exactKeys(receipt, ['packageIdentifier', 'packageVersion', 'ownership', 'installerScripts'])
    || receipt.packageIdentifier !== CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID
    || receipt.packageVersion !== root.releaseVersion
    || receipt.ownership !== 'recommended'
    || receipt.installerScripts !== false
    || !Array.isArray(root.canonicalDevices)
  ) return null;
  if (packageIdentity.teamId !== signing.teamId || driver.teamId !== signing.teamId) return null;
  const canonicalDevices = root.canonicalDevices as unknown[];
  if (canonicalDevices.length !== CANONICAL_DEVICES.length
    || !CANONICAL_DEVICES.every((device, index) => sameDevice(canonicalDevices[index], device))) return null;
  return root as unknown as CortexCallAudioReleaseManifest;
}

function boundedCommand(result: CortexCallAudioDoctorCommandResult): boolean {
  return Number.isSafeInteger(result.status)
    && result.status === 0
    && result.timedOut !== true
    && Buffer.byteLength(result.stdout, 'utf8') <= CORTEX_CALL_AUDIO_DOCTOR_MAX_OUTPUT_BYTES
    && Buffer.byteLength(result.stderr, 'utf8') <= CORTEX_CALL_AUDIO_DOCTOR_MAX_OUTPUT_BYTES;
}

function parseReceiptPlist(xml: string): { identifier: string; version: string } | null {
  if (Buffer.byteLength(xml, 'utf8') > CORTEX_CALL_AUDIO_DOCTOR_MAX_OUTPUT_BYTES) return null;
  const pairs = [...xml.matchAll(/<key>([^<]{1,128})<\/key>\s*<string>([^<]{1,256})<\/string>/g)];
  const values = new Map(pairs.map((match) => [match[1], match[2]]));
  const identifier = values.get('pkgid');
  const version = values.get('pkg-version');
  return identifier && version ? { identifier, version } : null;
}

function exactObservedDevices(values: readonly unknown[]): boolean {
  return values.length === CANONICAL_DEVICES.length
    && CANONICAL_DEVICES.every((expected) => values.filter((value) => sameDevice(value, expected)).length === 1);
}

/** Read-only and fail-closed. No result from this function proves a call exists. */
export function inspectCortexCallAudioProductionReadiness(
  input: CortexCallAudioProductionDoctorInput,
  port: CortexCallAudioProductionDoctorPort,
): CortexCallAudioProductionReadiness {
  if (input.platform !== 'darwin' || (input.arch || process.arch) !== 'arm64') return { status: 'blocked', blocker: 'unsupported_platform' };
  if (!(input.releaseManifestBytes instanceof Uint8Array) || input.releaseManifestBytes.byteLength === 0
    || input.releaseManifestBytes.byteLength > CORTEX_CALL_AUDIO_RELEASE_MANIFEST_MAX_BYTES) {
    return { status: 'blocked', blocker: 'release_manifest_unavailable' };
  }
  if (!SHA256.test(input.releaseManifestSha256) || sha256(input.releaseManifestBytes) !== input.releaseManifestSha256) {
    return { status: 'blocked', blocker: 'release_manifest_integrity_mismatch' };
  }
  let manifestValue: unknown;
  try { manifestValue = JSON.parse(Buffer.from(input.releaseManifestBytes).toString('utf8')); } catch {
    return { status: 'blocked', blocker: 'release_manifest_invalid' };
  }
  const manifest = validateCortexCallAudioReleaseManifest(manifestValue);
  if (!manifest) return { status: 'blocked', blocker: 'release_manifest_invalid' };

  try {
    const bundleStat = port.lstatFixedPath('driver-bundle');
    const executableStat = port.lstatFixedPath('driver-executable');
    const infoPlistStat = port.lstatFixedPath('driver-info-plist');
    if (bundleStat.symbolicLink || !bundleStat.directory || executableStat.symbolicLink || !executableStat.file
      || infoPlistStat.symbolicLink || !infoPlistStat.file
      || executableStat.size < 1 || executableStat.size > 32 * 1024 * 1024
      || infoPlistStat.size < 1 || infoPlistStat.size > 1024 * 1024
      || port.realpathFixedPath('driver-bundle') !== CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH
      || port.realpathFixedPath('driver-executable') !== DRIVER_EXECUTABLE_PATH
      || port.realpathFixedPath('driver-info-plist') !== DRIVER_INFO_PLIST_PATH) {
      return { status: 'blocked', blocker: 'driver_path_invalid' };
    }

    const verify = port.runFixedCommand('verify-driver-signature');
    const signature = port.runFixedCommand('describe-driver-signature');
    const version = port.runFixedCommand('read-driver-version');
    if (![verify, signature, version].every(boundedCommand)) {
      return { status: 'blocked', blocker: 'driver_signature_invalid' };
    }
    if (
      !signature.stderr.split(/\r?\n/).includes(`Identifier=${CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER}`)
      || !signature.stderr.split(/\r?\n/).includes(`TeamIdentifier=${manifest.signing.teamId}`)
      || !signature.stderr.split(/\r?\n/).includes(`Authority=${manifest.signing.applicationIdentity}`)
      || !/^CodeDirectory .*\(runtime\)/m.test(signature.stderr)
      || !/^Timestamp=.+$/m.test(signature.stderr)
      || version.stdout.trim() !== manifest.releaseVersion
    ) return { status: 'blocked', blocker: 'driver_identity_mismatch' };

    const executable = port.readDriverExecutable();
    const infoPlist = port.readDriverInfoPlist();
    if (!(executable instanceof Uint8Array) || executable.byteLength !== executableStat.size
      || !(infoPlist instanceof Uint8Array) || infoPlist.byteLength !== infoPlistStat.size
      || sha256(executable) !== manifest.driver.executableSha256
      || sha256(infoPlist) !== manifest.driver.infoPlistSha256) {
      return { status: 'blocked', blocker: 'driver_integrity_mismatch' };
    }

    const receiptResult = port.runFixedCommand('read-package-receipt');
    const receipt = boundedCommand(receiptResult) ? parseReceiptPlist(receiptResult.stdout) : null;
    if (!receipt || receipt.identifier !== CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID || receipt.version !== manifest.releaseVersion) {
      return { status: 'blocked', blocker: 'package_receipt_invalid' };
    }

    const devices = port.readCanonicalCoreAudioDevices();
    if (!Array.isArray(devices) || !exactObservedDevices(devices)) {
      return { status: 'blocked', blocker: 'coreaudio_devices_mismatch' };
    }

    return Object.freeze({
      status: 'ready',
      profile: 'cortex-driver-v1',
      nativeRouteDigest: sha256(JSON.stringify({ profile: 'cortex-driver-v1', devices: CANONICAL_DEVICES })),
      nativeReceiptDigest: sha256(JSON.stringify({
        manifestSha256: input.releaseManifestSha256,
        receipt: CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID,
        version: manifest.releaseVersion,
        teamId: manifest.signing.teamId,
        driverSha256: manifest.driver.executableSha256,
      })),
    });
  } catch {
    return { status: 'blocked', blocker: 'doctor_probe_failed' };
  }
}

function fixedTarget(target: 'driver-bundle' | 'driver-executable' | 'driver-info-plist'): string {
  return target === 'driver-bundle'
    ? CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH
    : target === 'driver-executable'
      ? DRIVER_EXECUTABLE_PATH
      : DRIVER_INFO_PLIST_PATH;
}

function runFixed(command: CortexCallAudioProductionDoctorPort['runFixedCommand'] extends (command: infer T) => unknown ? T : never): CortexCallAudioDoctorCommandResult {
  const spec = command === 'verify-driver-signature'
    ? ['/usr/bin/codesign', ['--verify', '--strict', '--verbose=4', CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH]] as const
    : command === 'describe-driver-signature'
      ? ['/usr/bin/codesign', ['--display', '--verbose=4', CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH]] as const
      : command === 'read-driver-version'
        ? ['/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}/Contents/Info.plist`]] as const
        : ['/usr/sbin/pkgutil', ['--pkg-info-plist', CORTEX_CALL_AUDIO_PACKAGE_RECEIPT_ID]] as const;
  const result = spawnSync(spec[0], [...spec[1]], {
    encoding: 'utf8', timeout: CORTEX_CALL_AUDIO_DOCTOR_TIMEOUT_MS,
    maxBuffer: CORTEX_CALL_AUDIO_DOCTOR_MAX_OUTPUT_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    timedOut: result.error?.name === 'ETIMEDOUT' || result.signal === 'SIGTERM',
  };
}

/**
 * Default packaged host port. Endpoint enumeration comes only from the fixed,
 * app-signature-owned CoreAudio probe; a package receipt or a
 * `system_profiler` display label is never UID/direction proof.
 */
export function createDefaultCortexCallAudioProductionDoctorPort(): CortexCallAudioProductionDoctorPort {
  const port: CortexCallAudioProductionDoctorPort = {
    runFixedCommand: runFixed,
    readCanonicalCoreAudioDevices: readBundledCortexCallAudioCoreAudioDevices,
    lstatFixedPath(target) {
      const stat = fs.lstatSync(fixedTarget(target));
      return { symbolicLink: stat.isSymbolicLink(), file: stat.isFile(), directory: stat.isDirectory(), size: stat.size };
    },
    realpathFixedPath: (target) => fs.realpathSync(fixedTarget(target)),
    readDriverExecutable: () => fs.readFileSync(DRIVER_EXECUTABLE_PATH),
    readDriverInfoPlist: () => fs.readFileSync(DRIVER_INFO_PLIST_PATH),
  };
  return Object.freeze(port);
}

/**
 * Loads only the fixed resource files covered by the packaged Electron app's
 * signature. An adjacent digest is necessary but is never accepted from env.
 */
export function loadBundledCortexCallAudioProductionDoctorInput(): CortexCallAudioProductionDoctorInput | null {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (!resourcesPath || !path.isAbsolute(resourcesPath)) return null;
  const root = path.join(resourcesPath, 'cortex-call-audio');
  const manifestPath = path.join(root, 'CortexCallAudio.release.json');
  const digestPath = path.join(root, 'CortexCallAudio.release.sha256');
  try {
    const resourcesStat = fs.lstatSync(resourcesPath);
    for (const candidate of [root, manifestPath, digestPath]) {
      if (fs.lstatSync(candidate).isSymbolicLink()) return null;
    }
    if (!resourcesStat.isDirectory() || resourcesStat.isSymbolicLink()) return null;
    const realResources = fs.realpathSync(resourcesPath);
    const realRoot = fs.realpathSync(root);
    if (path.dirname(realRoot) !== realResources) return null;
    if (fs.realpathSync(manifestPath) !== path.join(realRoot, 'CortexCallAudio.release.json')
      || fs.realpathSync(digestPath) !== path.join(realRoot, 'CortexCallAudio.release.sha256')) return null;
    const releaseManifestBytes = fs.readFileSync(manifestPath);
    if (releaseManifestBytes.byteLength > CORTEX_CALL_AUDIO_RELEASE_MANIFEST_MAX_BYTES) return null;
    const releaseManifestSha256 = fs.readFileSync(digestPath, 'utf8').trim();
    if (!SHA256.test(releaseManifestSha256)) return null;
    return { platform: process.platform, arch: process.arch, releaseManifestBytes, releaseManifestSha256 };
  } catch {
    return null;
  }
}
