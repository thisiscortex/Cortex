import os from 'node:os';
import { assertSafeCuaDriverId } from './fs';

// cua-driver's descriptor is deliberately small: one artifact per
// target, no provisioning plan, no managed execution plan. It adds
// `driverHost` for the macOS TCC-identity problem. This module is an
// independent validator.

export type CuaDriverTargetId = 'darwin-arm64' | 'darwin-x64' | 'linux-x64' | 'win32-x64' | 'win32-arm64';

const TARGET_IDS: readonly CuaDriverTargetId[] = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'];

const TARGET_PLATFORM: Record<CuaDriverTargetId, 'darwin' | 'linux' | 'win32'> = {
  'darwin-arm64': 'darwin',
  'darwin-x64': 'darwin',
  'linux-x64': 'linux',
  'win32-x64': 'win32',
  'win32-arm64': 'win32',
};

const TARGET_ARCHITECTURE: Record<CuaDriverTargetId, 'arm64' | 'x64'> = {
  'darwin-arm64': 'arm64',
  'darwin-x64': 'x64',
  'linux-x64': 'x64',
  'win32-x64': 'x64',
  'win32-arm64': 'arm64',
};

export class CuaDriverRuntimeDescriptorError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverRuntimeDescriptorError';
  }
}

function descriptorError(message: string, code = 'runtime_descriptor_invalid'): never {
  throw new CuaDriverRuntimeDescriptorError(message, code);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactRecord(
  value: unknown,
  label: string,
  requiredKeys: readonly string[],
): Record<string, unknown> {
  if (!isPlainRecord(value)) return descriptorError(`The cua-driver ${label} is invalid.`);
  const allowed = new Set(requiredKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return descriptorError(`The cua-driver ${label} contains an unknown property.`);
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      return descriptorError(`The cua-driver ${label} is missing a required property.`);
    }
  }
  return value;
}

function bytewiseCompare(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function boundedString(
  value: unknown,
  label: string,
  options: { minimum?: number; maximum?: number } = {},
): string {
  const minimum = options.minimum ?? 1;
  const maximum = options.maximum ?? 1024;
  if (
    typeof value !== 'string'
    || value.length < minimum
    || value.length > maximum
    || hasControlCharacters(value)
  ) {
    return descriptorError(`The cua-driver ${label} is invalid.`);
  }
  return value;
}

function exactInteger(
  value: unknown,
  label: string,
  options: { minimum?: number; maximum?: number } = {},
): number {
  const minimum = options.minimum ?? 0;
  const maximum = options.maximum ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    return descriptorError(`The cua-driver ${label} is invalid.`);
  }
  return value as number;
}

function fixedVersion(value: unknown, label: string): string {
  const version = boundedString(value, label, { maximum: 128 });
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(version)
    || /(?:^|[._+-])(?:latest|main|master|head|next)(?:$|[._+-])/i.test(version)
  ) {
    return descriptorError(`The cua-driver ${label} is not a fixed version.`);
  }
  return version;
}

function sha256String(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    return descriptorError(`The cua-driver ${label} has an invalid SHA-256.`);
  }
  return value;
}

function validCalendarDate(value: unknown): string {
  const auditedOn = boundedString(value, 'runtime descriptor audit date', { maximum: 10 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(auditedOn)) {
    return descriptorError('The cua-driver runtime descriptor audit date is invalid.');
  }
  const parts = auditedOn.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 2020 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return descriptorError('The cua-driver runtime descriptor audit date is invalid.');
  }
  return auditedOn;
}

function validHostname(value: unknown, label: string): string {
  const hostname = boundedString(value, label, { maximum: 253 });
  if (hostname !== hostname.toLowerCase()) return descriptorError(`The cua-driver ${label} must be lowercase.`);
  const labels = hostname.split('.');
  if (
    labels.length < 2
    || labels.some((entry) => entry.length === 0 || entry.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(entry))
  ) {
    return descriptorError(`The cua-driver ${label} is invalid.`);
  }
  return hostname;
}

function safeRelativePath(value: unknown, label: string): string {
  if (
    typeof value !== 'string'
    || !value
    || value.length > 512
    || value.startsWith('/')
    || value.includes('\\')
    || hasControlCharacters(value)
  ) {
    return descriptorError(`The cua-driver ${label} path is invalid.`);
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.length > 255)) {
    return descriptorError(`The cua-driver ${label} path is unsafe.`);
  }
  return parts.join('/');
}

export interface CuaDriverArchiveSymlink {
  path: string;
  target: string;
}

export interface CuaDriverArchivePolicy {
  stripComponents: number;
  maxEntries: number;
  expectedUncompressedBytes: number;
  maxUncompressedBytes: number;
  allowedSymlinks: CuaDriverArchiveSymlink[];
}

export type CuaDriverArchiveFormat = 'tar.gz' | 'zip';

export interface CuaDriverArtifact {
  id: string;
  url: string;
  allowedRedirectHosts: string[];
  bytes: number;
  sha256: string;
  archiveFormat: CuaDriverArchiveFormat;
  installRelativePath: string;
  archivePolicy: CuaDriverArchivePolicy;
}

export interface CuaDriverHost {
  kind: 'app-bundle' | 'executable';
  bundleIdentifier: string;
  teamIdentifier: string;
}

export interface CuaDriverActiveTarget {
  status: 'active';
  sourceKind: 'prebuilt';
  platform: 'darwin' | 'linux' | 'win32';
  architecture: 'arm64' | 'x64';
  minimumOs: string;
  estimatedDownloadBytes: number;
  estimatedInstalledBytes: number;
  artifact: CuaDriverArtifact;
  expectedInstalledPaths: string[];
  license: { spdxIds: string[]; noticePaths: string[] };
  probe: { relativeExecutable: string; args: string[]; timeoutMs: number };
  driverHost: CuaDriverHost | null;
}

export interface CuaDriverComingSoonTarget {
  status: 'coming_soon';
  installable: false;
}

export type CuaDriverTarget = CuaDriverActiveTarget | CuaDriverComingSoonTarget;

export interface CuaDriverRuntimeDescriptor {
  schemaVersion: 1;
  descriptorId: string;
  productVersion: string;
  runtimeRevision: number;
  upstreamCommit: string;
  auditedOn: string;
  targets: Partial<Record<CuaDriverTargetId, CuaDriverTarget>>;
}

function validateArchivePolicy(value: unknown, artifactId: string): CuaDriverArchivePolicy {
  const policy = exactRecord(value, `${artifactId} archive policy`, [
    'stripComponents', 'maxEntries', 'expectedUncompressedBytes', 'maxUncompressedBytes', 'allowedSymlinks',
  ]);
  const stripComponents = exactInteger(policy.stripComponents, `${artifactId} strip count`, { maximum: 8 });
  if (!Array.isArray(policy.allowedSymlinks) || policy.allowedSymlinks.length > 64) {
    return descriptorError(`cua-driver archive ${artifactId} symlink allowlist is invalid.`);
  }
  const allowedSymlinks = policy.allowedSymlinks.map((rawLink) => {
    const link = exactRecord(rawLink, `${artifactId} symlink rule`, ['path', 'target']);
    return {
      path: safeRelativePath(link.path, `${artifactId} symlink`),
      target: boundedString(link.target, `${artifactId} symlink target`, { maximum: 1024 }),
    };
  });
  allowedSymlinks.sort((left, right) => bytewiseCompare(left.path, right.path));
  const expectedUncompressedBytes = exactInteger(
    policy.expectedUncompressedBytes,
    `${artifactId} expected extraction size`,
    { minimum: 1, maximum: 5 * 1024 ** 3 },
  );
  const maxUncompressedBytes = exactInteger(policy.maxUncompressedBytes, `${artifactId} extraction limit`, {
    minimum: 1,
    maximum: 5 * 1024 ** 3,
  });
  if (expectedUncompressedBytes > maxUncompressedBytes) {
    return descriptorError(`cua-driver archive ${artifactId} expects more bytes than its extraction limit.`);
  }
  return {
    stripComponents,
    maxEntries: exactInteger(policy.maxEntries, `${artifactId} entry limit`, { minimum: 1, maximum: 10000 }),
    expectedUncompressedBytes,
    maxUncompressedBytes,
    allowedSymlinks,
  };
}

function validateArtifact(value: unknown): CuaDriverArtifact {
  const artifact = exactRecord(value, 'runtime artifact', [
    'id', 'url', 'allowedRedirectHosts', 'bytes', 'sha256', 'archiveFormat', 'installRelativePath', 'archivePolicy',
  ]);
  const id = assertSafeCuaDriverId(boundedString(artifact.id, 'artifact id', { maximum: 128 }), 'artifact id');
  const rawUrl = boundedString(artifact.url, `${id} URL`, { maximum: 2048 });
  let url: URL;
  try { url = new URL(rawUrl); } catch {
    return descriptorError(`cua-driver artifact ${id} has an invalid URL.`);
  }
  if (
    url.protocol !== 'https:'
    || url.username || url.password || url.hash
    || url.pathname === '/'
    || url.toString() !== rawUrl
  ) {
    return descriptorError(`cua-driver artifact ${id} must use a canonical, credential-free HTTPS URL.`);
  }
  const sourceHostname = validHostname(url.hostname, `${id} download host`);
  if (!Array.isArray(artifact.allowedRedirectHosts) || artifact.allowedRedirectHosts.length > 16) {
    return descriptorError(`cua-driver artifact ${id} redirect-host policy is invalid.`);
  }
  if (artifact.archiveFormat !== 'tar.gz' && artifact.archiveFormat !== 'zip') {
    return descriptorError(`cua-driver artifact ${id} declares an unsupported archive format.`);
  }
  const allowedRedirectHosts = artifact.allowedRedirectHosts.map((host) => validHostname(host, `${id} redirect host`));
  if (new Set(allowedRedirectHosts).size !== allowedRedirectHosts.length || allowedRedirectHosts.includes(sourceHostname)) {
    return descriptorError(`cua-driver artifact ${id} repeats a redirect host.`);
  }
  allowedRedirectHosts.sort(bytewiseCompare);
  return {
    id,
    url: rawUrl,
    allowedRedirectHosts,
    bytes: exactInteger(artifact.bytes, `${id} byte count`, { minimum: 1, maximum: 5 * 1024 ** 3 }),
    sha256: sha256String(artifact.sha256, `${id} artifact`),
    archiveFormat: artifact.archiveFormat,
    installRelativePath: safeRelativePath(artifact.installRelativePath, `${id} install`),
    archivePolicy: validateArchivePolicy(artifact.archivePolicy, id),
  };
}

function validateDriverHost(value: unknown, targetId: string): CuaDriverHost | null {
  if (value === null) return null;
  const host = exactRecord(value, `${targetId} driver host`, ['kind', 'bundleIdentifier', 'teamIdentifier']);
  if (host.kind !== 'app-bundle' && host.kind !== 'executable') {
    return descriptorError(`The cua-driver ${targetId} driver host kind is invalid.`);
  }
  return {
    kind: host.kind,
    bundleIdentifier: boundedString(host.bundleIdentifier, `${targetId} bundle identifier`, { maximum: 256 }),
    teamIdentifier: boundedString(host.teamIdentifier, `${targetId} team identifier`, { maximum: 32 }),
  };
}

function validateActiveTarget(value: unknown, targetId: CuaDriverTargetId): CuaDriverActiveTarget {
  const target = exactRecord(value, `${targetId} target`, [
    'status', 'sourceKind', 'platform', 'architecture', 'minimumOs', 'estimatedDownloadBytes', 'estimatedInstalledBytes',
    'artifact', 'expectedInstalledPaths', 'license', 'probe', 'driverHost',
  ]);
  if (target.platform !== TARGET_PLATFORM[targetId] || target.architecture !== TARGET_ARCHITECTURE[targetId]) {
    return descriptorError(`The cua-driver ${targetId} platform/architecture is inconsistent with its target id.`);
  }
  if (target.sourceKind !== 'prebuilt') {
    return descriptorError(`The cua-driver ${targetId} source kind is unsupported.`);
  }
  const artifact = validateArtifact(target.artifact);
  if (!Array.isArray(target.expectedInstalledPaths) || target.expectedInstalledPaths.length < 1 || target.expectedInstalledPaths.length > 256) {
    return descriptorError(`The cua-driver ${targetId} installed-file expectations are invalid.`);
  }
  const expectedInstalledPaths = target.expectedInstalledPaths
    .map((entry) => safeRelativePath(entry, `${targetId} expected file`))
    .sort(bytewiseCompare);
  for (const expected of expectedInstalledPaths) {
    if (expected !== artifact.installRelativePath && !expected.startsWith(`${artifact.installRelativePath}/`)) {
      return descriptorError(`The cua-driver ${targetId} expects a path not owned by its artifact.`);
    }
  }
  const license = exactRecord(target.license, `${targetId} license evidence`, ['spdxIds', 'noticePaths']);
  if (!Array.isArray(license.spdxIds) || license.spdxIds.length < 1 || license.spdxIds.length > 16) {
    return descriptorError(`The cua-driver ${targetId} SPDX ids are invalid.`);
  }
  const spdxIds = license.spdxIds.map((entry) => boundedString(entry, `${targetId} SPDX id`, { maximum: 64 })).sort(bytewiseCompare);
  if (!Array.isArray(license.noticePaths) || license.noticePaths.length < 1 || license.noticePaths.length > 64) {
    return descriptorError(`The cua-driver ${targetId} license notice paths are invalid.`);
  }
  const noticePaths = license.noticePaths.map((entry) => safeRelativePath(entry, `${targetId} license notice`)).sort(bytewiseCompare);
  const rawProbe = exactRecord(target.probe, `${targetId} probe`, ['relativeExecutable', 'args', 'timeoutMs']);
  const relativeExecutable = safeRelativePath(rawProbe.relativeExecutable, `${targetId} probe executable`);
  if (!expectedInstalledPaths.includes(relativeExecutable)) {
    return descriptorError(`The cua-driver ${targetId} probes a path outside its installed-file expectations.`);
  }
  if (!Array.isArray(rawProbe.args) || rawProbe.args.length > 16) {
    return descriptorError(`The cua-driver ${targetId} probe arguments are invalid.`);
  }
  const args = rawProbe.args.map((entry) => boundedString(entry, `${targetId} probe argument`, { minimum: 0, maximum: 256 }));
  const driverHost = validateDriverHost(target.driverHost, targetId);
  if (targetId.startsWith('darwin') && !driverHost) {
    return descriptorError(`The cua-driver ${targetId} target requires a driver host identity.`);
  }
  return {
    status: 'active',
    sourceKind: 'prebuilt',
    platform: TARGET_PLATFORM[targetId],
    architecture: TARGET_ARCHITECTURE[targetId],
    minimumOs: boundedString(target.minimumOs, `${targetId} minimum OS`, { maximum: 32 }),
    estimatedDownloadBytes: exactInteger(target.estimatedDownloadBytes, `${targetId} estimated download bytes`, { minimum: 1, maximum: 5 * 1024 ** 3 }),
    estimatedInstalledBytes: exactInteger(target.estimatedInstalledBytes, `${targetId} estimated installed bytes`, { minimum: 1, maximum: 5 * 1024 ** 3 }),
    artifact,
    expectedInstalledPaths,
    license: { spdxIds, noticePaths },
    probe: {
      relativeExecutable,
      args,
      timeoutMs: exactInteger(rawProbe.timeoutMs, `${targetId} probe timeout`, { minimum: 1000, maximum: 60000 }),
    },
    driverHost,
  };
}

function validateTarget(value: unknown, targetId: CuaDriverTargetId): CuaDriverTarget {
  if (!isPlainRecord(value)) return descriptorError(`The cua-driver ${targetId} target is invalid.`);
  if (value.status === 'coming_soon') {
    exactRecord(value, `${targetId} target`, ['status', 'installable']);
    if (value.installable !== false) {
      return descriptorError(`The cua-driver ${targetId} coming_soon target must be non-installable.`);
    }
    return { status: 'coming_soon', installable: false };
  }
  if (value.status === 'active') return validateActiveTarget(value, targetId);
  return descriptorError(`The cua-driver ${targetId} target status is unsupported.`);
}

export function validateCuaDriverRuntimeDescriptor(value: unknown): CuaDriverRuntimeDescriptor {
  const record = exactRecord(value, 'runtime descriptor', [
    'schemaVersion', 'descriptorId', 'productVersion', 'runtimeRevision', 'upstreamCommit', 'auditedOn', 'targets',
  ]);
  if (record.schemaVersion !== 1) return descriptorError('The cua-driver runtime descriptor schema is unsupported.');
  const productVersion = fixedVersion(record.productVersion, 'product version');
  const runtimeRevision = exactInteger(record.runtimeRevision, 'runtime revision', { minimum: 1, maximum: 100000 });
  const descriptorId = assertSafeCuaDriverId(
    boundedString(record.descriptorId, 'runtime descriptor id', { maximum: 128 }),
    'runtime descriptor id',
  );
  const expectedPrefix = `cua-driver-${productVersion}-r${runtimeRevision}`;
  if (descriptorId !== expectedPrefix) {
    return descriptorError('The cua-driver runtime descriptor id is inconsistent with its version and revision.');
  }
  if (typeof record.upstreamCommit !== 'string' || !/^[a-f0-9]{40}$/.test(record.upstreamCommit)) {
    return descriptorError('The cua-driver runtime descriptor upstream commit is invalid.');
  }
  const auditedOn = validCalendarDate(record.auditedOn);
  if (!isPlainRecord(record.targets)) return descriptorError('The cua-driver runtime descriptor targets are invalid.');
  const targetKeys = Object.keys(record.targets);
  if (targetKeys.some((key) => !TARGET_IDS.includes(key as CuaDriverTargetId))) {
    return descriptorError('The cua-driver runtime descriptor declares an unknown target.');
  }
  const targets: Partial<Record<CuaDriverTargetId, CuaDriverTarget>> = {};
  for (const targetId of TARGET_IDS) {
    const rawTarget = (record.targets as Record<string, unknown>)[targetId];
    if (rawTarget !== undefined) targets[targetId] = validateTarget(rawTarget, targetId);
  }
  if (Object.keys(targets).length === 0) {
    return descriptorError('The cua-driver runtime descriptor declares no targets.');
  }
  return {
    schemaVersion: 1,
    descriptorId,
    productVersion,
    runtimeRevision,
    upstreamCommit: record.upstreamCommit,
    auditedOn,
    targets,
  };
}

export function cuaDriverTargetId(): CuaDriverTargetId | null {
  const platform = process.platform;
  const architecture = process.arch;
  if (platform === 'darwin' && architecture === 'arm64') return 'darwin-arm64';
  if (platform === 'darwin' && architecture === 'x64') return 'darwin-x64';
  if (platform === 'linux' && architecture === 'x64') return 'linux-x64';
  if (platform === 'win32' && architecture === 'x64') return 'win32-x64';
  if (platform === 'win32' && architecture === 'arm64') return 'win32-arm64';
  return null;
}

export function selectCuaDriverActiveTarget(
  descriptor: CuaDriverRuntimeDescriptor,
): { id: CuaDriverTargetId; target: CuaDriverActiveTarget } | null {
  const id = cuaDriverTargetId();
  if (!id) return null;
  const target = descriptor.targets[id];
  if (!target || target.status !== 'active') return null;
  return { id, target };
}

function compareNumericVersions(actual: string, minimum: string): number {
  const left = actual.split('.').map((part) => Number.parseInt(part, 10));
  const right = minimum.split('.').map((part) => Number.parseInt(part, 10));
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function cuaDriverMinimumOsSatisfied(target: CuaDriverActiveTarget): boolean | null {
  if (target.platform === 'darwin') {
    const darwinMajor = Number.parseInt(os.release().split('.')[0] || '', 10);
    if (!Number.isSafeInteger(darwinMajor) || darwinMajor < 20) return null;
    const actualMacOs = `${darwinMajor - 9}.0`;
    return compareNumericVersions(actualMacOs, target.minimumOs) >= 0;
  }
  if (target.platform === 'win32') {
    // os.release() is the plain NT build triple on Windows ("10.0.22631"),
    // which is exactly the form win32 targets pin minimumOs in -- no mapping
    // step like darwin's kernel-to-product-version arithmetic above.
    const actual = os.release();
    if (!/^[0-9]+(\.[0-9]+)*$/.test(actual)) return null;
    return compareNumericVersions(actual, target.minimumOs) >= 0;
  }
  if (target.platform === 'linux') {
    const match = /^glibc ([0-9]+(?:\.[0-9]+)*)$/.exec(target.minimumOs);
    if (!match) return null;
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    const actual = report?.header?.glibcVersionRuntime;
    return actual ? compareNumericVersions(actual, match[1]) >= 0 : null;
  }
  return null;
}

export function assertCuaDriverMinimumOs(target: CuaDriverActiveTarget): void {
  if (cuaDriverMinimumOsSatisfied(target) === false) {
    descriptorError('This operating-system version is too old for cua-driver.', 'minimum_os_not_satisfied');
  }
}
