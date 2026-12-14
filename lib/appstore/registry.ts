import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as tar from 'tar';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { atomicWriteJson, readJsonFile, sha256 } from './fs';
import { acquireDirLease } from './archive-lease';
import { scheduleArchiveSweepOnce } from './archive-sweeper';
import {
  CORTEX_APP_MANIFEST_FILENAME,
  readCortexAppManifest,
  supportsCortexAppApi,
  type CortexAppManifest,
} from './manifest';
import { readAppInstallState } from './state';
import {
  AppStoreRegistryError,
  BASE64URL,
  EXACT_VERSION,
  KEY_ID,
  MAX_PACKAGE_BYTES,
  SAFE_ID,
  SHA256,
  boundedResponse,
  cacheRoot,
  canonicalJson,
  exactKeys,
  fetchWithRedirects,
  integer,
  isAllowedLoopbackHttp,
  requestDeadline,
  record,
  registryError,
  resolveInside,
  text,
  trustedUrl,
} from './registry-primitives';
import {
  RELEASE_ASSET_REDIRECT_HOSTS,
  githubApiBase,
  compareVersions,
  parseReleaseTrack,
  readCachedRelease,
  rememberReleaseDigest,
  resolveLatestRelease,
  trackTtlMs,
  type ReleaseTrack,
} from './release-track';
import { BUILT_IN_APP_STORE_REGISTRY_KEYS } from './trusted-registry-keys';

export { AppStoreRegistryError, canonicalJson };

const REGISTRY_SCHEMA_VERSION = 1 as const;
const MAX_REGISTRY_BYTES = 1024 * 1024;
// Next standalone products carry many small runtime dependency files. Keep the
// extractor globally bounded while admitting the reviewed One Tap Sell package
// (3,423 entries / ~130 MiB expanded) with limited headroom.
const MAX_EXTRACTED_BYTES = 160 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 4096;

/** Public package registry. Tests and controlled deployments may override it. */
export const APP_STORE_PACKAGE_REGISTRY_URL = process.env.APP_STORE_PACKAGE_REGISTRY_URL
  || 'https://www.thisiscortex.com/api/appstore/registry/v1';

/**
 * How a package archive that is not world-readable gets authorized.
 *
 * The only scheme is the short-lived GitHub installation token that
 * `thisiscortex` already mints for Cortex Builder: the desktop app sends its
 * stored Whop license plus an app id, the hosted service maps that id to a
 * repository and returns a read-only token that expires within the hour.
 *
 * This lives inside the signed registry on purpose. The publisher decides that
 * a package needs credentials; nothing a download server says can turn
 * authorization on, and nothing local can point it at another app's id.
 */
export interface RegistryArchiveAuthorization {
  scheme: 'github-source-token';
  /** app_id sent to the hosted source-token endpoint. */
  appId: string;
}

export interface RegistryArchive {
  url: string;
  bytes: number;
  sha256: string;
  allowedRedirectHosts: string[];
  authorization?: RegistryArchiveAuthorization;
}

/**
 * A package whose exact bytes are named in the signed registry.
 *
 * Every release re-signs the registry. Kept because it is the only shape that
 * works for an archive which is not a GitHub release asset.
 */
export interface RegistryPinnedPackageEntry {
  id: string;
  version: string;
  repository: string;
  manifestUrl: string;
  manifestSha256: string;
  archive: RegistryArchive;
  track?: undefined;
}

/**
 * A package whose releases are discovered rather than pinned.
 *
 * The registry entry is signed once and never again: it names the repository,
 * and `release-track.ts` resolves the rest. Whoever can publish a release on
 * that repository can ship code to every installation — see the trust note in
 * `release-track.ts`.
 */
export interface RegistryTrackedPackageEntry {
  id: string;
  repository: string;
  track: ReleaseTrack;
  authorization?: RegistryArchiveAuthorization;
  version?: undefined;
  archive?: undefined;
}

export type RegistryPackageEntry = RegistryPinnedPackageEntry | RegistryTrackedPackageEntry;

export function isTrackedEntry(entry: RegistryPackageEntry): entry is RegistryTrackedPackageEntry {
  return entry.track !== undefined;
}

export interface SignedPackageRegistry {
  schemaVersion: typeof REGISTRY_SCHEMA_VERSION;
  generatedAt: string;
  packages: RegistryPackageEntry[];
  signature: {
    algorithm: 'ed25519';
    keyId: string;
    value: string;
  };
}

export interface RegistryResolvedPackage {
  entry: RegistryPackageEntry;
  /** Resolved for a track, signed for a pin — the caller should not care. */
  version: string;
  archiveSha256: string;
  repository: string;
  packageDir: string;
  manifest: CortexAppManifest;
  cached: boolean;
}

/** What a resolved entry says to download, whichever shape it came from. */
interface ArchivePlan {
  version: string;
  url: string;
  bytes: number;
  /** Null for a track whose release reports no digest and has none cached. */
  sha256: string | null;
  allowedRedirectHosts: readonly string[];
  authorization?: RegistryArchiveAuthorization;
  manifestSha256: string | null;
  releaseCached: boolean;
}

function parseAuthorization(value: unknown): RegistryArchiveAuthorization {
  const item = record(value, 'registry package archive authorization');
  exactKeys(item, ['scheme', 'appId'], [], 'registry package archive authorization');
  if (item.scheme !== 'github-source-token') {
    registryError('registry package archive authorization scheme is unsupported.', 'registry_invalid');
  }
  return {
    scheme: 'github-source-token' as const,
    appId: text(item.appId, 'registry package archive authorization app id', 64, SAFE_ID),
  };
}

function parseTrackedEntry(item: Record<string, unknown>): RegistryTrackedPackageEntry {
  exactKeys(item, ['id', 'repository', 'track'], ['authorization'], 'registry package');
  return {
    id: text(item.id, 'registry package id', 64, SAFE_ID),
    repository: trustedUrl(item.repository, 'registry package repository'),
    track: parseReleaseTrack(item.track),
    // Absent stays absent rather than becoming an explicit `undefined`: the
    // parsed entry is what gets canonically encoded and signed, and a key the
    // publisher never wrote must not appear in that payload.
    ...(item.authorization === undefined ? {} : { authorization: parseAuthorization(item.authorization) }),
  };
}

function parsePinnedEntry(item: Record<string, unknown>): RegistryPinnedPackageEntry {
  exactKeys(
    item,
    ['id', 'version', 'repository', 'manifestUrl', 'manifestSha256', 'archive'],
    [],
    'registry package',
  );
  const archive = record(item.archive, 'registry package archive');
  exactKeys(
    archive,
    ['url', 'bytes', 'sha256'],
    ['allowedRedirectHosts', 'authorization'],
    'registry package archive',
  );
  const allowedRedirectHosts = archive.allowedRedirectHosts === undefined
    ? []
    : (() => {
      if (!Array.isArray(archive.allowedRedirectHosts) || archive.allowedRedirectHosts.length > 16) {
        return registryError('registry package archive redirect hosts are invalid.', 'registry_invalid');
      }
      const hosts = archive.allowedRedirectHosts.map((host) => text(
        host,
        'registry package archive redirect host',
        253,
        /^[A-Za-z0-9.-]+$/,
      ).toLowerCase());
      if (new Set(hosts).size !== hosts.length) registryError('registry package archive redirect hosts are duplicated.', 'registry_invalid');
      return hosts;
    })();
  const authorization = archive.authorization === undefined ? undefined : parseAuthorization(archive.authorization);
  return {
    id: text(item.id, 'registry package id', 64, SAFE_ID),
    version: text(item.version, 'registry package version', 128, EXACT_VERSION),
    repository: trustedUrl(item.repository, 'registry package repository'),
    manifestUrl: trustedUrl(item.manifestUrl, 'registry package manifestUrl'),
    manifestSha256: text(item.manifestSha256, 'registry package manifestSha256', 64, SHA256),
    archive: {
      url: trustedUrl(archive.url, 'registry package archive URL'),
      bytes: integer(archive.bytes, 'registry package archive bytes', MAX_PACKAGE_BYTES),
      sha256: text(archive.sha256, 'registry package archive sha256', 64, SHA256),
      allowedRedirectHosts,
      ...(authorization ? { authorization } : {}),
    },
  };
}

/**
 * One entry, two shapes. `track` is the discriminator because it is the thing
 * that decides whether the registry has to be re-signed for the next release.
 */
function parseEntry(value: unknown): RegistryPackageEntry {
  const item = record(value, 'registry package');
  return 'track' in item ? parseTrackedEntry(item) : parsePinnedEntry(item);
}

export function validateSignedPackageRegistry(value: unknown): SignedPackageRegistry {
  const root = record(value, 'registry');
  exactKeys(root, ['schemaVersion', 'generatedAt', 'packages', 'signature'], [], 'registry');
  if (root.schemaVersion !== REGISTRY_SCHEMA_VERSION) registryError('The registry schemaVersion is unsupported.', 'registry_schema_version');
  const generatedAt = text(root.generatedAt, 'registry generatedAt', 64);
  if (!Number.isFinite(Date.parse(generatedAt))) registryError('registry generatedAt is invalid.', 'registry_invalid');
  if (!Array.isArray(root.packages) || root.packages.length > 512) registryError('registry packages are invalid.', 'registry_invalid');
  const packages = root.packages.map(parseEntry);
  const ids = new Set<string>();
  for (const entry of packages) {
    if (ids.has(entry.id)) registryError(`The registry contains duplicate package "${entry.id}".`, 'registry_duplicate_package');
    ids.add(entry.id);
  }
  const signature = record(root.signature, 'registry signature');
  exactKeys(signature, ['algorithm', 'keyId', 'value'], [], 'registry signature');
  if (signature.algorithm !== 'ed25519') registryError('The registry signature algorithm is unsupported.', 'registry_signature_invalid');
  const value_ = text(signature.value, 'registry signature value', 128, BASE64URL);
  const signatureBytes = Buffer.from(value_, 'base64url');
  if (signatureBytes.length !== 64 || signatureBytes.toString('base64url') !== value_) {
    registryError('The registry signature is invalid.', 'registry_signature_invalid');
  }
  return {
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    generatedAt,
    packages,
    signature: {
      algorithm: 'ed25519',
      keyId: text(signature.keyId, 'registry signature keyId', 128, KEY_ID),
      value: value_,
    },
  };
}

export function packageRegistrySigningPayload(registry: SignedPackageRegistry): Buffer {
  return Buffer.from(canonicalJson({
    schemaVersion: registry.schemaVersion,
    generatedAt: registry.generatedAt,
    packages: registry.packages,
  }), 'utf8');
}

function configuredTrustedKeys(): Readonly<Record<string, string | KeyObject>> {
  const raw = process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON;
  if (!raw) return BUILT_IN_APP_STORE_REGISTRY_KEYS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const values = record(parsed, 'trusted registry keys');
    return {
      ...BUILT_IN_APP_STORE_REGISTRY_KEYS,
      ...Object.fromEntries(Object.entries(values).map(([keyId, pem]) => [
        text(keyId, 'trusted registry key id', 128, KEY_ID),
        text(pem, 'trusted registry public key', 8192),
      ])),
    };
  } catch (error) {
    if (error instanceof AppStoreRegistryError) throw error;
    return registryError('The trusted registry key configuration is invalid.', 'registry_key_configuration_invalid');
  }
}

export function verifyPackageRegistrySignature(
  registry: SignedPackageRegistry,
  keys: Readonly<Record<string, string | KeyObject>> = configuredTrustedKeys(),
): void {
  const trusted = keys[registry.signature.keyId];
  if (!trusted) registryError('The registry signing key is not trusted by this Cortex build.', 'registry_signature_untrusted');
  try {
    const key = typeof trusted === 'string' ? createPublicKey(trusted) : trusted;
    const ok = verify(
      null,
      packageRegistrySigningPayload(registry),
      key,
      Buffer.from(registry.signature.value, 'base64url'),
    );
    if (!ok) registryError('The registry signature verification failed.', 'registry_signature_invalid');
  } catch (error) {
    if (error instanceof AppStoreRegistryError) throw error;
    registryError('The registry signature verification failed.', 'registry_signature_invalid');
  }
}

function registryCacheFile(): string {
  return resolveInside(cacheRoot(), 'registry.json');
}

/**
 * Cache layout. Everything is addressed by the archive digest, so two versions
 * of an app never share a directory and a re-download of identical bytes is a
 * cache hit rather than a second copy.
 */
function cachePaths(appId: string, digest?: string) {
  const root = cacheRoot();
  return {
    root,
    registry: resolveInside(root, 'registry.json'),
    archive: digest ? resolveInside(root, 'archives', `${appId}-${digest}.tar.gz`) : null,
    packageDir: digest ? resolveInside(root, 'packages', appId, digest) : null,
  };
}

export async function fetchVerifiedPackageRegistry(options: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  trustedKeys?: Readonly<Record<string, string | KeyObject>>;
  registryUrl?: string;
} = {}): Promise<SignedPackageRegistry> {
  const registryUrl = trustedUrl(options.registryUrl || APP_STORE_PACKAGE_REGISTRY_URL, 'package registry URL');
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(registryUrl, {
      signal: requestDeadline(options.signal),
      redirect: 'error',
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'Cortex-AppStore/1' },
    });
  } catch {
    return registryError('The App Store package registry is unavailable.', 'registry_unavailable', true);
  }
  if (!response.ok) registryError(`The App Store package registry returned HTTP ${response.status}.`, 'registry_http_error', true);
  const bytes = await boundedResponse(response, MAX_REGISTRY_BYTES, 'The App Store package registry');
  let raw: unknown;
  try { raw = JSON.parse(bytes.toString('utf8')); } catch { return registryError('The App Store package registry returned invalid JSON.', 'registry_invalid'); }
  const registry = validateSignedPackageRegistry(raw);
  verifyPackageRegistrySignature(registry, options.trustedKeys ?? configuredTrustedKeys());
  atomicWriteJson(registryCacheFile(), registry);
  return registry;
}

function safeArchivePath(value: string): string {
  const rawParts = value.replace(/^\.\//, '').replace(/\/$/, '').split('/');
  if (
    !value
    || value.includes('\\')
    || value.startsWith('/')
    || /^[A-Za-z]:/.test(value)
    || rawParts.some((part) => part === '..' || part.length === 0)
  ) {
    return registryError('The package archive contains an unsafe path.', 'registry_archive_unsafe');
  }
  const normalized = path.posix.normalize(value).replace(/^\.\//, '').replace(/\/$/, '');
  if (!normalized || normalized === '.' || normalized.split('/').some((part) => part === '..')) {
    return registryError('The package archive contains an unsafe path.', 'registry_archive_unsafe');
  }
  return normalized;
}

export async function inspectAndExtractArchive(archivePath: string, destination: string): Promise<void> {
  const entries = new Map<string, { type: string; size: number }>();
  let extractedBytes = 0;
  let inspectionError: AppStoreRegistryError | null = null;
  await tar.t({
    file: archivePath,
    strict: true,
    onReadEntry: (entry) => {
      try {
        if (inspectionError) return;
        const name = safeArchivePath(entry.path);
        if (entry.type !== 'File' && entry.type !== 'Directory') {
          throw new AppStoreRegistryError(
            'The package archive may contain only regular files and directories.',
            'registry_archive_unsafe',
          );
        }
        if (entries.has(name) || entries.size >= MAX_ARCHIVE_ENTRIES) {
          throw new AppStoreRegistryError(
            'The package archive contains duplicate or too many entries.',
            'registry_archive_unsafe',
          );
        }
        const size = entry.type === 'File' ? entry.size : 0;
        extractedBytes += size;
        if (extractedBytes > MAX_EXTRACTED_BYTES) {
          throw new AppStoreRegistryError('The package archive expands beyond its limit.', 'registry_archive_too_large');
        }
        entries.set(name, { type: entry.type, size });
      } catch (error) {
        inspectionError = error instanceof AppStoreRegistryError
          ? error
          : new AppStoreRegistryError('The package archive contains an unsafe path.', 'registry_archive_unsafe');
      } finally {
        entry.resume();
      }
    },
  });
  if (inspectionError) throw inspectionError;
  if (!entries.has(CORTEX_APP_MANIFEST_FILENAME) || entries.get(CORTEX_APP_MANIFEST_FILENAME)?.type !== 'File') {
    registryError(`The package archive has no root ${CORTEX_APP_MANIFEST_FILENAME}.`, 'registry_archive_invalid');
  }
  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  await tar.x({
    file: archivePath,
    cwd: destination,
    strict: true,
    preservePaths: false,
    filter: (entryPath, entry) => {
      const type = 'type' in entry ? entry.type : entry.isDirectory() ? 'Directory' : 'File';
      const expected = entries.get(safeArchivePath(entryPath));
      return Boolean(expected && expected.type === type && (type !== 'File' || expected.size === entry.size));
    },
  });
  const visit = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(destination, absolute).split(path.sep).join('/');
      const expected = entries.get(relative);
      if (!expected || entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
        registryError('The extracted package contains an unexpected filesystem entry.', 'registry_archive_unsafe');
      }
      if (entry.isDirectory()) visit(absolute);
      else if (fs.statSync(absolute).size !== expected.size) registryError('The extracted package changed size.', 'registry_archive_invalid');
      if (process.platform !== 'win32') fs.chmodSync(absolute, entry.isDirectory() ? 0o700 : 0o600);
    }
  };
  visit(destination);
}

/** Mints the short-lived credential a private package archive needs. */
export type RegistrySourceCredentialResolver = (appId: string) => Promise<{ token: string }>;

/**
 * Loaded lazily so the registry stays usable where entitlement code is not:
 * the module reads the on-disk license and would otherwise be pulled into
 * every process that merely reads a cached registry.
 */
async function hostedSourceCredential(appId: string): Promise<{ token: string }> {
  const { requestGitHubSourceCredential } = await import('../appstore-subscription');
  return requestGitHubSourceCredential(appId);
}

/**
 * The bearer token for this archive, or undefined when it is public.
 *
 * A credential is only ever attached to a transport that can keep it secret,
 * and the failure is fatal rather than "unavailable": an expired subscription
 * must read as an entitlement problem, not fall through to bundled content.
 */
async function archiveCredential(
  appId: string,
  url: string,
  authorization: RegistryArchiveAuthorization | undefined,
  resolve: RegistrySourceCredentialResolver,
): Promise<string | undefined> {
  if (!authorization) return undefined;
  const target = new URL(url);
  if (target.protocol !== 'https:' && !isAllowedLoopbackHttp(target)) {
    registryError(
      `The ${appId} package download requires credentials over an insecure URL.`,
      'registry_authorization_insecure',
    );
  }
  try {
    const credential = await resolve(authorization.appId);
    const token = typeof credential?.token === 'string' ? credential.token : '';
    if (!token) throw new Error('The app source download authorization was rejected.');
    return token;
  } catch (error) {
    // The resolver's message is entitlement guidance ("complete the purchase",
    // "subscription expired"); it never carries the token itself.
    return registryError(
      `Could not authorize the ${appId} package download. ${error instanceof Error ? error.message : ''}`.trim(),
      'registry_authorization_failed',
    );
  }
}

/**
 * The archive on disk, downloaded if it is not already there.
 *
 * A pinned plan knows the digest before the request and refuses anything else.
 * A tracked plan may not have one — GitHub reports a digest on newer assets and
 * nothing on older ones — so it learns the digest from the bytes and addresses
 * the cache by it. What protects the extraction step either way is the archive
 * inspection below, not this digest.
 */
async function ensureArchive(
  appId: string,
  plan: ArchivePlan,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
  credentialResolver: RegistrySourceCredentialResolver = hostedSourceCredential,
  bearer?: string,
): Promise<{ filePath: string; digest: string; bytes: number; cached: boolean }> {
  if (plan.sha256) {
    const existingPath = cachePaths(appId, plan.sha256).archive!;
    try {
      const existing = fs.lstatSync(existingPath);
      if (existing.isFile() && !existing.isSymbolicLink() && existing.size === plan.bytes) {
        const bytes = fs.readFileSync(existingPath);
        if (sha256(bytes) === plan.sha256) {
          return { filePath: existingPath, digest: plan.sha256, bytes: bytes.length, cached: true };
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const credential = bearer
    ?? await archiveCredential(appId, plan.url, plan.authorization, credentialResolver);
  const response = await fetchWithRedirects(
    plan.url,
    plan.allowedRedirectHosts,
    fetchImpl,
    signal,
    credential,
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    // GitHub answers 404 for a private repository the token cannot read, so
    // name the thing that actually needs fixing instead of repeating "missing".
    if (credential && [401, 403, 404].includes(response.status)) {
      registryError(
        `The ${appId} package download was not authorized (HTTP ${response.status}). Confirm the subscription covers this app and that its source access is configured.`,
        'registry_package_unauthorized',
      );
    }
    registryError(`The package download returned HTTP ${response.status}.`, 'registry_package_http_error');
  }
  const bytes = await boundedResponse(response, plan.bytes, `The ${appId} package`);
  if (bytes.length !== plan.bytes) registryError(`The ${appId} package has an unexpected size.`, 'registry_package_size_mismatch');
  const digest = sha256(bytes);
  if (plan.sha256 && digest !== plan.sha256) {
    registryError(`The ${appId} package failed checksum verification.`, 'registry_package_hash_mismatch');
  }
  const archivePath = cachePaths(appId, digest).archive!;
  fs.mkdirSync(path.dirname(archivePath), { recursive: true, mode: 0o700 });
  const temporary = resolveInside(path.dirname(archivePath), `.${path.basename(archivePath)}.${process.pid}.${crypto.randomUUID()}.part`);
  fs.writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, archivePath);
  return { filePath: archivePath, digest, bytes: bytes.length, cached: false };
}

/**
 * Turn an entry into a concrete download, resolving a track against GitHub.
 *
 * A track resolution is a network call and a downgrade check; a pin is a field
 * read. Everything after this point is identical for both.
 */
async function planArchive(appId: string, entry: RegistryPackageEntry, options: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  force?: boolean;
  credentialResolver?: RegistrySourceCredentialResolver;
}): Promise<{ plan: ArchivePlan; bearer?: string }> {
  if (!isTrackedEntry(entry)) {
    return {
      plan: {
        version: entry.version,
        url: entry.archive.url,
        bytes: entry.archive.bytes,
        sha256: entry.archive.sha256,
        allowedRedirectHosts: entry.archive.allowedRedirectHosts,
        authorization: entry.archive.authorization,
        manifestSha256: entry.manifestSha256,
        releaseCached: false,
      },
    };
  }
  // A tracked archive and its release lookup are the same repository, so the
  // credential is minted once and used for both rather than twice.
  const bearer = await archiveCredential(
    appId,
    `${githubApiBase()}/repositories/${entry.track.repositoryId}`,
    entry.authorization,
    options.credentialResolver ?? hostedSourceCredential,
  );
  const installed = readAppInstallState(appId);
  const release = await resolveLatestRelease(appId, entry.track, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    bearerToken: bearer,
    force: options.force,
    minimumVersion: installed.status === 'installed' ? installed.version : null,
  });
  return {
    plan: {
      version: release.version,
      url: release.assetUrl,
      bytes: release.bytes,
      sha256: release.sha256,
      allowedRedirectHosts: RELEASE_ASSET_REDIRECT_HOSTS,
      authorization: entry.authorization,
      manifestSha256: null,
      releaseCached: release.cached,
    },
    bearer,
  };
}

const activeResolutions = new Map<string, Promise<RegistryResolvedPackage>>();

export async function resolveRegistryPackage(appId: string, options: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  trustedKeys?: Readonly<Record<string, string | KeyObject>>;
  registryUrl?: string;
  credentialResolver?: RegistrySourceCredentialResolver;
  /** Bypass the release-track freshness window, for an explicit update check. */
  force?: boolean;
} = {}): Promise<RegistryResolvedPackage> {
  if (!SAFE_ID.test(appId)) registryError('The requested registry package id is invalid.', 'invalid_app_id');
  const flightKey = `${options.registryUrl || APP_STORE_PACKAGE_REGISTRY_URL}\n${appId}`;
  const existing = activeResolutions.get(flightKey);
  if (existing) return existing;
  const flight = (async () => {
    const registry = await fetchVerifiedPackageRegistry(options);
    const entry = registry.packages.find((candidate) => candidate.id === appId);
    if (!entry) registryError(`The signed registry does not list "${appId}".`, 'registry_package_not_found');
    const { plan, bearer } = await planArchive(appId, entry!, options);
    const done = (packageDir: string, manifest: CortexAppManifest, digest: string, cached: boolean) => ({
      entry: entry!,
      version: plan.version,
      archiveSha256: digest,
      repository: entry!.repository,
      packageDir,
      manifest,
      cached,
    });

    if (plan.sha256) {
      const cachedDir = cachePaths(appId, plan.sha256).packageDir!;
      const cachedManifest = readCortexAppManifest(path.join(cachedDir, CORTEX_APP_MANIFEST_FILENAME));
      if (cachedManifest && cachedManifest.id === appId && cachedManifest.version === plan.version) {
        const manifestBytes = fs.readFileSync(path.join(cachedDir, CORTEX_APP_MANIFEST_FILENAME));
        const manifestOk = plan.manifestSha256 === null || sha256(manifestBytes) === plan.manifestSha256;
        if (manifestOk && supportsCortexAppApi(cachedManifest.cortexApiRange)) {
          return done(cachedDir, cachedManifest, plan.sha256, true);
        }
      }
    }

    scheduleArchiveSweepOnce();
    // The lease keeps a concurrent install or the sweeper from deleting the
    // archive while it is being extracted, and tells a concurrent install of
    // another app not to delete THIS one's when it finishes first.
    const lease = await acquireDirLease(resolveInside(cacheRoot(), 'archives'));
    try {
      const downloaded = await ensureArchive(
        appId,
        plan,
        options.fetchImpl ?? fetch,
        options.signal,
        options.credentialResolver,
        bearer,
      );
      const paths = cachePaths(appId, downloaded.digest);
      const staging = resolveInside(paths.root, 'staging', `${appId}-${process.pid}-${crypto.randomUUID()}`);
      fs.rmSync(staging, { recursive: true, force: true });
      try {
        await inspectAndExtractArchive(downloaded.filePath, staging);
        const manifestPath = path.join(staging, CORTEX_APP_MANIFEST_FILENAME);
        const manifestBytes = fs.readFileSync(manifestPath);
        if (plan.manifestSha256 !== null && sha256(manifestBytes) !== plan.manifestSha256) {
          registryError('The package manifest does not match the signed registry.', 'registry_manifest_hash_mismatch');
        }
        const manifest = readCortexAppManifest(manifestPath);
        if (!manifest || manifest.id !== appId || manifest.version !== plan.version) {
          registryError('The package manifest identity does not match the release it came from.', 'registry_manifest_identity_mismatch');
        }
        if (!supportsCortexAppApi(manifest.cortexApiRange)) {
          registryError(
            `The ${appId} package requires Cortex API ${manifest.cortexApiRange}, which this Cortex build does not provide.`,
            'registry_package_incompatible',
          );
        }
        fs.mkdirSync(path.dirname(paths.packageDir!), { recursive: true, mode: 0o700 });
        fs.rmSync(paths.packageDir!, { recursive: true, force: true });
        fs.renameSync(staging, paths.packageDir!);
        // Recorded only now: the digest is worth remembering once the archive has
        // survived inspection, extraction and the manifest identity check.
        if (isTrackedEntry(entry!)) rememberReleaseDigest(appId, entry!.track, plan.version, downloaded.digest);
        // The install now lives in packages/<appId>/<digest>, which is what the
        // cache-hit check above reads. The tarball has nothing left to do.
        lease.discard([downloaded.filePath]);
        return done(paths.packageDir!, manifest, downloaded.digest, downloaded.cached && plan.releaseCached);
      } finally {
        fs.rmSync(staging, { recursive: true, force: true });
      }
    } finally {
      // A failed install keeps its archive (it already verified) for the retry;
      // the sweeper ages it out.
      lease.release();
    }
  })();
  activeResolutions.set(flightKey, flight);
  try { return await flight; } finally { activeResolutions.delete(flightKey); }
}

export interface AppUpdateCheck {
  id: string;
  /** What is on disk right now; null when the app is not installed. */
  installedVersion: string | null;
  /** What the source offers; null when nothing has ever been resolved. */
  availableVersion: string | null;
  updateAvailable: boolean;
  /** When `availableVersion` was learned, ISO; null when it never was. */
  checkedAt: string | null;
  /** True when this answer came from disk without contacting the source. */
  fromCache: boolean;
}

/**
 * Whether a newer version exists, for the Store card.
 *
 * Two modes, and the difference is the point. The DEFAULT touches no network:
 * the Store polls every card, and a version label that cost a GitHub request
 * per poll would burn the rate limit and stall the UI behind it. A FORCED check
 * is what a person clicking "check for updates" gets.
 *
 * A pinned entry has its version in the registry, so its answer is whatever the
 * cached registry says; only a track has anything to look up.
 */
// Apps currently being refreshed in the background, so a burst of poll
// requests for the same app triggers one GitHub call rather than one per card.
const backgroundRefreshes = new Set<string>();

/**
 * Refresh the on-disk release cache without making the caller wait for it.
 *
 * The card must answer instantly from cache, but the cache still has to move
 * forward on its own — otherwise it only ever advances when a person happens
 * to click "check for updates". Errors are swallowed: this is a best-effort
 * warm-up, and `resolveLatestRelease` already falls back to the existing
 * cache on failure, so there is nothing useful to surface here.
 */
function scheduleBackgroundRefresh(appId: string, entry: RegistryTrackedPackageEntry): void {
  if (backgroundRefreshes.has(appId)) return;
  backgroundRefreshes.add(appId);
  void (async () => {
    try {
      const bearer = await archiveCredential(
        appId,
        `${githubApiBase()}/repositories/${entry.track.repositoryId}`,
        entry.authorization,
        hostedSourceCredential,
      );
      await resolveLatestRelease(appId, entry.track, { bearerToken: bearer, force: true, minimumVersion: null });
    } catch {
      // Best effort; the next poll tries again once the entry looks stale.
    } finally {
      backgroundRefreshes.delete(appId);
    }
  })();
}

export async function checkRegistryUpdate(appId: string, options: {
  force?: boolean;
  installed?: { version: string | null; settled: boolean };
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  credentialResolver?: RegistrySourceCredentialResolver;
  registryUrl?: string;
  trustedKeys?: Readonly<Record<string, string | KeyObject>>;
} = {}): Promise<AppUpdateCheck> {
  if (!SAFE_ID.test(appId)) registryError('The requested registry package id is invalid.', 'invalid_app_id');
  const state = readAppInstallState(appId);
  // What is on disk, whatever the status says about it. An operation that was
  // interrupted — the app quit mid-update — leaves the status reading
  // `installing` forever, and gating the version on that made the card go
  // blank: no version, no update, and no way to tell what is actually there.
  const installedVersion = options.installed ? options.installed.version : state.version;
  // Offering an update mid-operation is a different question, and the answer to
  // that one is no.
  const settled = options.installed?.settled ?? state.status === 'installed';
  const answer = (availableVersion: string | null, checkedAt: number | null, fromCache: boolean): AppUpdateCheck => ({
    id: appId,
    installedVersion,
    availableVersion,
    // An update is a version STRICTLY newer than what is installed. A track
    // that has rolled back is not an update, and the resolver would refuse it
    // anyway, so offering the button would be offering a guaranteed failure.
    updateAvailable: Boolean(
      settled
      && availableVersion
      && installedVersion
      && compareVersions(availableVersion, installedVersion) > 0,
    ),
    checkedAt: checkedAt === null ? null : new Date(checkedAt).toISOString(),
    fromCache,
  });

  const registry = options.force
    ? await fetchVerifiedPackageRegistry(options)
    : readCachedPackageRegistry();
  const entry = registry?.packages.find((candidate) => candidate.id === appId) ?? null;
  if (!entry) return answer(null, null, !options.force);
  if (!isTrackedEntry(entry)) return answer(entry.version, null, !options.force);

  if (!options.force) {
    const cached = readCachedRelease(appId, entry.track);
    // The card must answer from disk, but the disk answer should not go stale
    // forever just because nobody happened to click "check for updates": once
    // the TTL that governs a forced check has also elapsed here, nudge a
    // refresh along in the background so the *next* poll already has it.
    if (!cached || Date.now() - cached.checkedAt >= trackTtlMs()) {
      scheduleBackgroundRefresh(appId, entry);
    }
    return answer(cached?.version ?? null, cached?.checkedAt ?? null, true);
  }
  const bearer = await archiveCredential(
    appId,
    `${githubApiBase()}/repositories/${entry.track.repositoryId}`,
    entry.authorization,
    options.credentialResolver ?? hostedSourceCredential,
  );
  const release = await resolveLatestRelease(appId, entry.track, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    bearerToken: bearer,
    force: true,
    // Deliberately NOT the installed version: a card asking "is there an
    // update?" must be able to say "no, the source went backwards" instead of
    // throwing the downgrade error that belongs to an actual install.
    minimumVersion: null,
  });
  return answer(release.version, Date.now(), false);
}

/** Read a previously verified cached registry without trusting it for downloads. */
export function readCachedPackageRegistry(): SignedPackageRegistry | null {
  const stored = readJsonFile<unknown>(registryCacheFile(), MAX_REGISTRY_BYTES);
  if (!stored) return null;
  try {
    const registry = validateSignedPackageRegistry(stored);
    verifyPackageRegistrySignature(registry);
    return registry;
  } catch {
    return null;
  }
}
