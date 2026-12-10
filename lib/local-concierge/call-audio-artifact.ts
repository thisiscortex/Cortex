import {
  CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
} from './call-audio-runtime';

/**
 * Pure identity/receipt contract for a future optional macOS installer.
 *
 * This module deliberately has no filesystem, subprocess, download, Core
 * Audio, Electron, or Phone dependency.  It can only compare untrusted
 * manifest/receipt JSON against Cortex's fixed artifact identity.  In
 * particular, a successful result proves neither that an audio driver is
 * loaded nor that an AI call pipeline is usable.
 */
export const CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION = 1 as const;
export const CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION = 1 as const;
export const CORTEX_CALL_AUDIO_PACKAGE_FILENAME = 'CortexCallAudio.pkg' as const;
export const CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME = 'CortexCallAudio.driver' as const;
export const CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH = '/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver' as const;

const SHA256 = /^[a-f0-9]{64}$/;
const VERSION = /^[0-9]+(?:\.[0-9]+){0,2}(?:[-+][A-Za-z0-9.-]{1,96})?$/;
const TEAM_IDENTIFIER = /^[A-Z0-9]{6,32}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export interface CortexCallAudioPackageIdentity {
  artifactId: typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID;
  platform: 'darwin';
  package: {
    fileName: typeof CORTEX_CALL_AUDIO_PACKAGE_FILENAME;
    version: string;
    sha256: string;
    teamIdentifier: string;
  };
  driver: {
    bundleName: typeof CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME;
    bundleIdentifier: typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER;
    version: string;
    sha256: string;
    teamIdentifier: string;
    installPath: typeof CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH;
  };
}

/**
 * A future signed package manifest.  Cortex intentionally ships no such
 * manifest today; callers must surface `artifact_unavailable` in that case.
 */
export interface CortexCallAudioPackageManifest {
  schemaVersion: typeof CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION;
  artifact: CortexCallAudioPackageIdentity;
}

/**
 * Evidence emitted only by a future Electron-owned package installer/doctor.
 * It contains no arbitrary paths, device selectors, or execution command.
 */
export interface CortexCallAudioInstallReceipt {
  schemaVersion: typeof CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION;
  artifactId: typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID;
  packageFileName: typeof CORTEX_CALL_AUDIO_PACKAGE_FILENAME;
  packageVersion: string;
  packageSha256: string;
  packageTeamIdentifier: string;
  driverBundleName: typeof CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME;
  driverBundleIdentifier: typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER;
  driverVersion: string;
  driverSha256: string;
  driverTeamIdentifier: string;
  driverInstallPath: typeof CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH;
  installedAt: string;
}

export type CortexCallAudioArtifactBlocker =
  | 'artifact_unavailable'
  | 'artifact_unsupported_platform'
  | 'artifact_manifest_invalid'
  | 'artifact_receipt_unavailable'
  | 'artifact_receipt_invalid'
  | 'artifact_receipt_mismatch'
  | 'forbidden_inherited_artifact';

export type CortexCallAudioArtifactProvisioningStatus =
  | {
    status: 'blocked';
    blocker: CortexCallAudioArtifactBlocker;
  }
  | {
    /** Only the package identity and receipt agree; audio remains unproven. */
    status: 'artifact_receipt_validated';
    artifact: CortexCallAudioPackageIdentity;
    audioPipeline: 'not_proven';
  };

export interface InspectCortexCallAudioArtifactInput {
  /** Explicit so this contract never probes `process.platform`. */
  platform: string;
  /** Undefined is the intentional current packaged-build state. */
  manifest?: unknown;
  /** Future installer/doctor evidence, never renderer input. */
  installReceipt?: unknown;
}

export class CortexCallAudioArtifactContractError extends Error {
  constructor(message: string, readonly code: CortexCallAudioArtifactBlocker) {
    super(message);
    this.name = 'CortexCallAudioArtifactContractError';
  }
}

function artifactError(message: string, code: CortexCallAudioArtifactBlocker): never {
  throw new CortexCallAudioArtifactContractError(message, code);
}

function record(value: unknown, label: string, code: CortexCallAudioArtifactBlocker): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    artifactError(`${label} must be an object.`, code);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    artifactError(`${label} must be a plain object.`, code);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
  code: CortexCallAudioArtifactBlocker,
): void {
  const allowed = new Set(keys);
  if (Object.keys(value).some((key) => !allowed.has(key)) || keys.some((key) => !(key in value))) {
    artifactError(`${label} has an invalid shape.`, code);
  }
}

function text(
  value: unknown,
  label: string,
  pattern: RegExp,
  maximum: number,
  code: CortexCallAudioArtifactBlocker,
): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || !pattern.test(value)) {
    artifactError(`${label} is invalid.`, code);
  }
  return value;
}

function exact(
  value: unknown,
  expected: string,
  label: string,
  code: CortexCallAudioArtifactBlocker,
): string {
  if (value !== expected) {
    if (typeof value === 'string' && isForbiddenInheritedCallAudioArtifact(value)) {
      artifactError(`${label} refers to a third-party inherited audio artifact.`, 'forbidden_inherited_artifact');
    }
    artifactError(`${label} is not the canonical Cortex artifact value.`, code);
  }
  return expected;
}

function parsePackage(
  value: unknown,
  code: CortexCallAudioArtifactBlocker,
): CortexCallAudioPackageIdentity['package'] {
  const item = record(value, 'artifact.package', code);
  exactKeys(item, ['fileName', 'version', 'sha256', 'teamIdentifier'], 'artifact.package', code);
  return {
    fileName: exact(item.fileName, CORTEX_CALL_AUDIO_PACKAGE_FILENAME, 'artifact.package.fileName', code) as typeof CORTEX_CALL_AUDIO_PACKAGE_FILENAME,
    version: text(item.version, 'artifact.package.version', VERSION, 128, code),
    sha256: text(item.sha256, 'artifact.package.sha256', SHA256, 64, code),
    teamIdentifier: text(item.teamIdentifier, 'artifact.package.teamIdentifier', TEAM_IDENTIFIER, 32, code),
  };
}

function parseDriver(
  value: unknown,
  code: CortexCallAudioArtifactBlocker,
): CortexCallAudioPackageIdentity['driver'] {
  const item = record(value, 'artifact.driver', code);
  exactKeys(
    item,
    ['bundleName', 'bundleIdentifier', 'version', 'sha256', 'teamIdentifier', 'installPath'],
    'artifact.driver',
    code,
  );
  return {
    bundleName: exact(item.bundleName, CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME, 'artifact.driver.bundleName', code) as typeof CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME,
    bundleIdentifier: exact(item.bundleIdentifier, CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER, 'artifact.driver.bundleIdentifier', code) as typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
    version: text(item.version, 'artifact.driver.version', VERSION, 128, code),
    sha256: text(item.sha256, 'artifact.driver.sha256', SHA256, 64, code),
    teamIdentifier: text(item.teamIdentifier, 'artifact.driver.teamIdentifier', TEAM_IDENTIFIER, 32, code),
    installPath: exact(item.installPath, CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH, 'artifact.driver.installPath', code) as typeof CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
  };
}

/** Strictly validates a manifest without reading from disk or trusting it. */
export function validateCortexCallAudioPackageManifest(value: unknown): CortexCallAudioPackageManifest {
  const item = record(value, 'package manifest', 'artifact_manifest_invalid');
  exactKeys(item, ['schemaVersion', 'artifact'], 'package manifest', 'artifact_manifest_invalid');
  if (item.schemaVersion !== CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION) {
    artifactError('package manifest schema is unsupported.', 'artifact_manifest_invalid');
  }
  const artifact = record(item.artifact, 'artifact', 'artifact_manifest_invalid');
  exactKeys(artifact, ['artifactId', 'platform', 'package', 'driver'], 'artifact', 'artifact_manifest_invalid');
  return {
    schemaVersion: CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION,
    artifact: {
      artifactId: exact(artifact.artifactId, CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID, 'artifact.artifactId', 'artifact_manifest_invalid') as typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
      platform: exact(artifact.platform, 'darwin', 'artifact.platform', 'artifact_manifest_invalid') as 'darwin',
      package: parsePackage(artifact.package, 'artifact_manifest_invalid'),
      driver: parseDriver(artifact.driver, 'artifact_manifest_invalid'),
    },
  };
}

/**
 * Refuses BlackHole/WhatsApp/WA identities as receipt evidence.  A future
 * doctor may find those unrelated devices on a machine, but it must never use
 * one as the evidence that Cortex's package is installed.
 */
export function isForbiddenInheritedCallAudioArtifact(...identityParts: readonly string[]): boolean {
  return identityParts.some((part) => /blackhole|whatsapp|waaudio|wabridge|wa\s*(?:bot|agent)/i.test(part));
}

function rejectInheritedReceiptIdentity(item: Record<string, unknown>): void {
  const identities = [
    item.artifactId,
    item.packageFileName,
    item.driverBundleName,
    item.driverBundleIdentifier,
  ];
  if (identities.some((value) => typeof value === 'string' && isForbiddenInheritedCallAudioArtifact(value))) {
    artifactError('The install receipt refers to a third-party inherited audio artifact.', 'forbidden_inherited_artifact');
  }
}

/** Strictly validates future installer evidence; it never reads a receipt file. */
export function validateCortexCallAudioInstallReceipt(value: unknown): CortexCallAudioInstallReceipt {
  const item = record(value, 'install receipt', 'artifact_receipt_invalid');
  const keys = [
    'schemaVersion',
    'artifactId',
    'packageFileName',
    'packageVersion',
    'packageSha256',
    'packageTeamIdentifier',
    'driverBundleName',
    'driverBundleIdentifier',
    'driverVersion',
    'driverSha256',
    'driverTeamIdentifier',
    'driverInstallPath',
    'installedAt',
  ] as const;
  exactKeys(item, keys, 'install receipt', 'artifact_receipt_invalid');
  rejectInheritedReceiptIdentity(item);
  if (item.schemaVersion !== CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION) {
    artifactError('install receipt schema is unsupported.', 'artifact_receipt_invalid');
  }
  const installedAt = text(item.installedAt, 'install receipt.installedAt', ISO_INSTANT, 28, 'artifact_receipt_invalid');
  if (!Number.isFinite(Date.parse(installedAt))) {
    artifactError('install receipt.installedAt is invalid.', 'artifact_receipt_invalid');
  }
  return {
    schemaVersion: CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION,
    artifactId: exact(item.artifactId, CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID, 'install receipt.artifactId', 'artifact_receipt_invalid') as typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
    packageFileName: exact(item.packageFileName, CORTEX_CALL_AUDIO_PACKAGE_FILENAME, 'install receipt.packageFileName', 'artifact_receipt_invalid') as typeof CORTEX_CALL_AUDIO_PACKAGE_FILENAME,
    packageVersion: text(item.packageVersion, 'install receipt.packageVersion', VERSION, 128, 'artifact_receipt_invalid'),
    packageSha256: text(item.packageSha256, 'install receipt.packageSha256', SHA256, 64, 'artifact_receipt_invalid'),
    packageTeamIdentifier: text(item.packageTeamIdentifier, 'install receipt.packageTeamIdentifier', TEAM_IDENTIFIER, 32, 'artifact_receipt_invalid'),
    driverBundleName: exact(item.driverBundleName, CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME, 'install receipt.driverBundleName', 'artifact_receipt_invalid') as typeof CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME,
    driverBundleIdentifier: exact(item.driverBundleIdentifier, CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER, 'install receipt.driverBundleIdentifier', 'artifact_receipt_invalid') as typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
    driverVersion: text(item.driverVersion, 'install receipt.driverVersion', VERSION, 128, 'artifact_receipt_invalid'),
    driverSha256: text(item.driverSha256, 'install receipt.driverSha256', SHA256, 64, 'artifact_receipt_invalid'),
    driverTeamIdentifier: text(item.driverTeamIdentifier, 'install receipt.driverTeamIdentifier', TEAM_IDENTIFIER, 32, 'artifact_receipt_invalid'),
    driverInstallPath: exact(item.driverInstallPath, CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH, 'install receipt.driverInstallPath', 'artifact_receipt_invalid') as typeof CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
    installedAt,
  };
}

function receiptMatchesArtifact(receipt: CortexCallAudioInstallReceipt, artifact: CortexCallAudioPackageIdentity): boolean {
  return receipt.artifactId === artifact.artifactId
    && receipt.packageFileName === artifact.package.fileName
    && receipt.packageVersion === artifact.package.version
    && receipt.packageSha256 === artifact.package.sha256
    && receipt.packageTeamIdentifier === artifact.package.teamIdentifier
    && receipt.driverBundleName === artifact.driver.bundleName
    && receipt.driverBundleIdentifier === artifact.driver.bundleIdentifier
    && receipt.driverVersion === artifact.driver.version
    && receipt.driverSha256 === artifact.driver.sha256
    && receipt.driverTeamIdentifier === artifact.driver.teamIdentifier
    && receipt.driverInstallPath === artifact.driver.installPath;
}

/**
 * Fail-closed package evidence evaluation.  `artifact_receipt_validated`
 * means only that a future installer receipt matches the reviewed package
 * manifest. It is explicitly not audio routing, call connection, or Realtime
 * readiness.
 */
export function inspectCortexCallAudioArtifactProvisioning(
  input: InspectCortexCallAudioArtifactInput,
): CortexCallAudioArtifactProvisioningStatus {
  if (input.platform !== 'darwin') {
    return { status: 'blocked', blocker: 'artifact_unsupported_platform' };
  }
  if (input.manifest === undefined) {
    return { status: 'blocked', blocker: 'artifact_unavailable' };
  }

  let manifest: CortexCallAudioPackageManifest;
  try {
    manifest = validateCortexCallAudioPackageManifest(input.manifest);
  } catch (error) {
    return {
      status: 'blocked',
      blocker: error instanceof CortexCallAudioArtifactContractError ? error.code : 'artifact_manifest_invalid',
    };
  }
  if (input.installReceipt === undefined) {
    return { status: 'blocked', blocker: 'artifact_receipt_unavailable' };
  }

  let receipt: CortexCallAudioInstallReceipt;
  try {
    receipt = validateCortexCallAudioInstallReceipt(input.installReceipt);
  } catch (error) {
    return {
      status: 'blocked',
      blocker: error instanceof CortexCallAudioArtifactContractError ? error.code : 'artifact_receipt_invalid',
    };
  }
  if (!receiptMatchesArtifact(receipt, manifest.artifact)) {
    return { status: 'blocked', blocker: 'artifact_receipt_mismatch' };
  }
  return {
    status: 'artifact_receipt_validated',
    artifact: manifest.artifact,
    audioPipeline: 'not_proven',
  };
}
