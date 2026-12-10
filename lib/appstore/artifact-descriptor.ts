import fs from 'fs';
import { parseStrictJsonBytes, StrictJsonError } from './json-strict';

/**
 * `runtime-descriptor.json` for the App Store's `artifact` install strategy.
 *
 * Product-neutral pinning shared by every manifest app that downloads an
 * immutable artifact. Download and extraction primitives live beside it in
 * `lib/appstore/engine/artifact-runtime.ts`.
 *
 * Validation follows the house style set by `manifest.ts`: unknown properties
 * are rejected rather than ignored, every failure carries a machine-readable
 * code, and nothing is coerced. A descriptor ships inside a third-party app
 * package and names URLs the host will fetch, so it is untrusted input.
 */

export const MAX_ARTIFACT_DESCRIPTOR_BYTES = 512 * 1024;
/** One artifact. Generous, but not "the host will fill your disk". */
const MAX_ARTIFACT_BYTES = 4 * 1024 ** 3;
const MAX_TARGET_BYTES = 8 * 1024 ** 3;

/**
 * Targets an app may publish for, as `<process.platform>-<process.arch>`.
 *
 * A closed set rather than free text: the id is matched against the running
 * host, and a descriptor that invents `mac-arm` would simply never match while
 * looking like it should.
 */
export const ARTIFACT_TARGET_IDS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'win32-arm64',
  'win32-x64',
] as const;
export type ArtifactTargetId = (typeof ARTIFACT_TARGET_IDS)[number];

export interface AppArchivePolicy {
  stripComponents: number;
  maxEntries: number;
  expectedUncompressedBytes: number;
  maxUncompressedBytes: number;
  allowedSymlinks: Array<{ path: string; target: string }>;
}

/** One fixed artifact, independent of any particular App Store product. */
export interface AppArtifact {
  id: string;
  kind: 'file' | 'tar.gz';
  url: string;
  allowedRedirectHosts: string[];
  bytes: number;
  sha256: string;
  installRelativePath: string;
  archivePolicy?: AppArchivePolicy;
}

export interface AppArtifactTarget {
  artifacts: AppArtifact[];
  /**
   * Install-relative paths that must exist once every artifact is extracted.
   *
   * Checked in STAGING, before anything is promoted into the install. It is the
   * difference between "the download verified" and "what we downloaded is the
   * thing the app said it was" — a correctly-hashed archive of the wrong tree
   * passes every other check here.
   */
  expectedInstalledPaths: string[];
}

export interface AppArtifactDescriptor {
  schemaVersion: 1;
  targets: Partial<Record<ArtifactTargetId, AppArtifactTarget>>;
}

export class ArtifactDescriptorError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ArtifactDescriptorError';
  }
}

function fail(message: string, code = 'artifact_descriptor_invalid'): never {
  throw new ArtifactDescriptorError(message, code);
}

const SHA256 = /^[0-9a-f]{64}$/;
const ARTIFACT_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const HOSTNAME = /^[A-Za-z0-9.-]{1,253}$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactRecord(
  value: unknown,
  label: string,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!isPlainRecord(value)) return fail(`The ${label} is not an object.`);
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return fail(`The ${label} has an unsupported property.`);
    if (!allowed.has(key)) return fail(`The ${label} has an unknown property "${key}".`, 'artifact_descriptor_unknown_property');
  }
  for (const key of requiredKeys) {
    if (!(key in value)) return fail(`The ${label} is missing "${key}".`, 'artifact_descriptor_missing_property');
  }
  return value;
}

function requireString(value: unknown, label: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim()) return fail(`The ${label} must be a non-empty string.`);
  if (pattern && !pattern.test(value)) return fail(`The ${label} is malformed.`);
  return value;
}

function requireInteger(value: unknown, label: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > maximum) {
    return fail(`The ${label} must be a positive integer no greater than ${maximum}.`);
  }
  return value;
}

function requireArray(value: unknown, label: string, maxLength: number): unknown[] {
  if (!Array.isArray(value)) return fail(`The ${label} must be an array.`);
  if (value.length === 0) return fail(`The ${label} is empty.`);
  if (value.length > maxLength) return fail(`The ${label} has too many entries.`);
  return value;
}

/**
 * An install-relative path. Absolute paths, traversal, backslashes and Windows
 * drive letters are refused here rather than at use time, so a bad path never
 * reaches the filesystem layer.
 */
function requireRelativePath(value: unknown, label: string): string {
  const raw = requireString(value, label);
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) {
    return fail(`The ${label} must be relative to the install directory.`, 'artifact_descriptor_absolute_path');
  }
  if (raw.includes('\\')) return fail(`The ${label} must use forward slashes.`);
  if (raw.split('/').some((segment) => segment === '..' || segment === '')) {
    return fail(`The ${label} must not escape the install directory.`, 'artifact_descriptor_path_escape');
  }
  return raw;
}

/** Only https, no embedded credentials. An install must not carry a secret in a URL. */
function requireDownloadUrl(value: unknown, label: string): string {
  const raw = requireString(value, label);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail(`The ${label} must be an absolute URL.`);
  }
  if (url.protocol !== 'https:') return fail(`The ${label} must be fetched over https.`, 'artifact_descriptor_insecure_url');
  if (url.username || url.password) return fail(`The ${label} must not embed credentials.`, 'artifact_descriptor_insecure_url');
  return raw;
}

function validateArchivePolicy(value: unknown, artifactBytes: number): AppArchivePolicy {
  const record = exactRecord(
    value,
    'artifact archivePolicy',
    ['stripComponents', 'maxEntries', 'expectedUncompressedBytes', 'maxUncompressedBytes'],
    ['allowedSymlinks'],
  );
  const stripComponents = record.stripComponents;
  if (typeof stripComponents !== 'number' || !Number.isSafeInteger(stripComponents) || stripComponents < 0 || stripComponents > 8) {
    return fail('The artifact archivePolicy stripComponents must be an integer between 0 and 8.');
  }
  const maxEntries = requireInteger(record.maxEntries, 'artifact archivePolicy maxEntries', 200_000);
  // A bomb guard that is smaller than the archive itself is not a guard.
  const maxUncompressedBytes = requireInteger(record.maxUncompressedBytes, 'artifact archivePolicy maxUncompressedBytes', 64 * 1024 ** 3);
  const expectedUncompressedBytes = requireInteger(record.expectedUncompressedBytes, 'artifact archivePolicy expectedUncompressedBytes', maxUncompressedBytes);
  if (maxUncompressedBytes < artifactBytes) {
    return fail('The artifact archivePolicy allows fewer uncompressed bytes than the archive itself.');
  }

  const allowedSymlinks = (record.allowedSymlinks === undefined ? [] : requireArrayAllowEmpty(record.allowedSymlinks, 'artifact archivePolicy allowedSymlinks', 64))
    .map((entry) => {
      const link = exactRecord(entry, 'artifact archivePolicy allowedSymlinks entry', ['path', 'target']);
      return {
        path: requireRelativePath(link.path, 'artifact symlink path'),
        // A symlink target is resolved against its own directory, so `..` is
        // legitimate here; the extractor is what proves it lands inside.
        target: requireString(link.target, 'artifact symlink target'),
      };
    });

  return { stripComponents, maxEntries, expectedUncompressedBytes, maxUncompressedBytes, allowedSymlinks };
}

function requireArrayAllowEmpty(value: unknown, label: string, maxLength: number): unknown[] {
  if (!Array.isArray(value)) return fail(`The ${label} must be an array.`);
  if (value.length > maxLength) return fail(`The ${label} has too many entries.`);
  return value;
}

function validateArtifact(value: unknown): AppArtifact {
  const record = exactRecord(
    value,
    'artifact',
    ['id', 'kind', 'url', 'bytes', 'sha256', 'installRelativePath'],
    ['allowedRedirectHosts', 'archivePolicy'],
  );
  const kind = record.kind;
  if (kind !== 'file' && kind !== 'tar.gz') return fail('The artifact kind must be "file" or "tar.gz".');
  const bytes = requireInteger(record.bytes, 'artifact bytes', MAX_ARTIFACT_BYTES);

  const allowedRedirectHosts = (record.allowedRedirectHosts === undefined
    ? []
    : requireArrayAllowEmpty(record.allowedRedirectHosts, 'artifact allowedRedirectHosts', 16)
  ).map((host) => requireString(host, 'artifact allowedRedirectHost', HOSTNAME).toLowerCase());
  if (new Set(allowedRedirectHosts).size !== allowedRedirectHosts.length) {
    return fail('The artifact allowedRedirectHosts are duplicated.');
  }

  if (kind === 'tar.gz' && record.archivePolicy === undefined) {
    return fail('A "tar.gz" artifact must declare an archivePolicy.', 'artifact_descriptor_policy_missing');
  }
  if (kind === 'file' && record.archivePolicy !== undefined) {
    return fail('A "file" artifact must not declare an archivePolicy.');
  }

  return {
    id: requireString(record.id, 'artifact id', ARTIFACT_ID),
    kind,
    url: requireDownloadUrl(record.url, 'artifact url'),
    allowedRedirectHosts,
    bytes,
    sha256: requireString(record.sha256, 'artifact sha256', SHA256),
    installRelativePath: requireRelativePath(record.installRelativePath, 'artifact installRelativePath'),
    ...(record.archivePolicy === undefined ? {} : { archivePolicy: validateArchivePolicy(record.archivePolicy, bytes) }),
  };
}

function validateTarget(value: unknown, targetId: string): AppArtifactTarget {
  const record = exactRecord(value, `artifact target "${targetId}"`, ['artifacts', 'expectedInstalledPaths']);

  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  const artifacts = requireArray(record.artifacts, `artifact target "${targetId}" artifacts`, 16).map((entry) => {
    const artifact = validateArtifact(entry);
    if (seenIds.has(artifact.id)) return fail(`The artifact target "${targetId}" declares "${artifact.id}" twice.`);
    seenIds.add(artifact.id);
    // Two artifacts unpacking to the same place is one silently overwriting the
    // other, and which one wins depends on array order.
    if (seenPaths.has(artifact.installRelativePath)) {
      return fail(`Two artifacts in "${targetId}" install to "${artifact.installRelativePath}".`, 'artifact_descriptor_path_collision');
    }
    seenPaths.add(artifact.installRelativePath);
    totalBytes += artifact.bytes;
    return artifact;
  });
  if (totalBytes > MAX_TARGET_BYTES) return fail(`The artifact target "${targetId}" downloads more than ${MAX_TARGET_BYTES} bytes.`);

  const expectedInstalledPaths = requireArray(record.expectedInstalledPaths, `artifact target "${targetId}" expectedInstalledPaths`, 256)
    .map((entry) => requireRelativePath(entry, `artifact target "${targetId}" expectedInstalledPath`));

  return { artifacts, expectedInstalledPaths };
}

export function validateAppArtifactDescriptor(value: unknown): AppArtifactDescriptor {
  const record = exactRecord(value, 'artifact descriptor', ['schemaVersion', 'targets']);
  if (record.schemaVersion !== 1) {
    return fail('The artifact descriptor schemaVersion is unsupported.', 'artifact_descriptor_schema_version');
  }
  if (!isPlainRecord(record.targets)) return fail('The artifact descriptor targets must be an object.');

  const targets: Partial<Record<ArtifactTargetId, AppArtifactTarget>> = {};
  for (const [targetId, target] of Object.entries(record.targets)) {
    if (!(ARTIFACT_TARGET_IDS as readonly string[]).includes(targetId)) {
      return fail(
        `The artifact descriptor declares the unknown target "${targetId}". Known targets: ${ARTIFACT_TARGET_IDS.join(', ')}.`,
        'artifact_descriptor_unknown_target',
      );
    }
    targets[targetId as ArtifactTargetId] = validateTarget(target, targetId);
  }
  if (Object.keys(targets).length === 0) return fail('The artifact descriptor declares no targets.');

  return { schemaVersion: 1, targets };
}

export function parseAppArtifactDescriptorBytes(sourceBytes: Buffer): AppArtifactDescriptor {
  if (sourceBytes.length > MAX_ARTIFACT_DESCRIPTOR_BYTES) {
    return fail('The artifact descriptor exceeds its size limit.', 'artifact_descriptor_too_large');
  }
  let value: unknown;
  try {
    value = parseStrictJsonBytes(sourceBytes, 'artifact descriptor');
  } catch (error) {
    if (error instanceof StrictJsonError) return fail(error.message, error.code);
    throw error;
  }
  return validateAppArtifactDescriptor(value);
}

/** Read and validate a descriptor. Throws when the file is absent. */
export function readAppArtifactDescriptor(filePath: string): AppArtifactDescriptor {
  let bytes: Buffer;
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile()) return fail('The artifact descriptor is not a regular file.', 'artifact_descriptor_missing');
    bytes = fs.readFileSync(filePath);
  } catch (error) {
    if (error instanceof ArtifactDescriptorError) throw error;
    return fail('The app declares an artifact descriptor but does not ship it.', 'artifact_descriptor_missing');
  }
  return parseAppArtifactDescriptorBytes(bytes);
}

/** The target id for the running host, or null on a platform no app targets. */
export function currentArtifactTargetId(
  platform: string = process.platform,
  architecture: string = process.arch,
): ArtifactTargetId | null {
  const candidate = `${platform}-${architecture}`;
  return (ARTIFACT_TARGET_IDS as readonly string[]).includes(candidate)
    ? candidate as ArtifactTargetId
    : null;
}

/** The target this host would install, or null when the app does not ship one. */
export function selectArtifactTarget(
  descriptor: AppArtifactDescriptor,
  targetId: ArtifactTargetId | null = currentArtifactTargetId(),
): { targetId: ArtifactTargetId; target: AppArtifactTarget } | null {
  if (!targetId) return null;
  const target = descriptor.targets[targetId];
  return target ? { targetId, target } : null;
}
