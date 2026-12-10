import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteJson } from './fs';
import {
  EXACT_VERSION,
  MAX_PACKAGE_BYTES,
  SAFE_ID,
  SHA256,
  boundedResponse,
  cacheRoot,
  exactKeys,
  integer,
  readCacheFile,
  record,
  requestDeadline,
  registryError,
  resolveInside,
  text,
  trustedUrl,
} from './registry-primitives';

/**
 * A package whose version is discovered from its GitHub releases.
 *
 * The signed registry pins what cannot change — which repository the app comes
 * from — and stops pinning what changes every release. Publishing is then
 * `gh release create`, and nobody re-signs the registry.
 *
 * WHAT THIS TRUSTS, stated plainly, because the code no longer verifies it:
 * anyone who can publish a release on the pinned repository can ship code to
 * every installation of this app. There is no publisher signature. GitHub, and
 * everyone holding write access to that repository, are inside the trust
 * boundary. The alternative — a detached signature made with a key held off
 * GitHub — was considered and deliberately not taken.
 *
 * What IS still enforced, and is worth keeping straight from what is not:
 *
 *  - The repository is addressed by its NUMERIC id, so a rename, a transfer, or
 *    somebody registering the abandoned `owner/name` cannot redirect the track.
 *  - The asset URL must stay on the GitHub API host, and a download may only
 *    redirect into GitHub's own object-store hosts.
 *  - `digest`, when GitHub reports one, must match the bytes received.
 *  - An installed app is never walked backwards to an older version.
 *  - The archive is still inspected for traversal, symlinks and expansion
 *    before anything is extracted (see `registry.ts`).
 */

const MAX_RELEASE_BYTES = 512 * 1024;
const TRACK_CACHE_SCHEMA = 2 as const;
const DEFAULT_TRACK_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Where a GitHub release asset download is allowed to land. GitHub answers the
 * asset API with a redirect into an object store, and the host it picks has
 * changed more than once, so all three known names are allowed and nothing else
 * is.
 */
const GITHUB_ASSET_HOSTS = [
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
];

/** Overridable so the verifier can serve a GitHub-shaped API from loopback. */
export function githubApiBase(): string {
  return process.env.CORTEX_APPSTORE_GITHUB_API_URL || 'https://api.github.com';
}

/** How long a cached release answer is served without a background refresh. */
export function trackTtlMs(): number {
  const raw = Number(process.env.CORTEX_APPSTORE_TRACK_TTL_MS);
  return Number.isSafeInteger(raw) && raw >= 0 ? raw : DEFAULT_TRACK_TTL_MS;
}

export interface ReleaseTrack {
  kind: 'github-release';
  /** Numeric GitHub repository id — immutable across renames and transfers. */
  repositoryId: string;
  /** Exact release asset filename holding the package archive. */
  assetName: string;
}

export interface ResolvedRelease {
  version: string;
  assetUrl: string;
  bytes: number;
  /**
   * The expected archive digest: GitHub's reported `digest` when it gives one,
   * otherwise the digest a previous download of this same version recorded.
   * Null when neither exists yet.
   */
  sha256: string | null;
  /** True when the release lookup was answered from cache rather than GitHub. */
  cached: boolean;
}

const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const REPOSITORY_ID = /^[1-9][0-9]{0,18}$/;

export function parseReleaseTrack(value: unknown): ReleaseTrack {
  const item = record(value, 'registry package track');
  exactKeys(item, ['kind', 'repositoryId', 'assetName'], [], 'registry package track');
  if (item.kind !== 'github-release') {
    registryError('registry package track kind is unsupported.', 'registry_invalid');
  }
  return {
    kind: 'github-release',
    repositoryId: text(item.repositoryId, 'registry package track repository id', 19, REPOSITORY_ID),
    assetName: text(item.assetName, 'registry package track asset name', 128, ASSET_NAME),
  };
}

/** `1.10.0` is newer than `1.9.0`; a prerelease is older than its release. */
export function compareVersions(left: string, right: string): number {
  const split = (value: string) => {
    const [core, pre] = value.split('-', 2);
    return { core: core!.split('.').map(Number), pre: pre ?? null };
  };
  const a = split(left);
  const b = split(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre < b.pre ? -1 : 1;
}

function trackCacheFile(appId: string): string {
  return resolveInside(cacheRoot(), 'tracks', `${appId}.json`);
}

interface TrackCacheEntry {
  schemaVersion: typeof TRACK_CACHE_SCHEMA;
  repositoryId: string;
  assetName: string;
  version: string;
  assetUrl: string;
  bytes: number;
  sha256: string | null;
  etag: string | null;
  checkedAt: number;
}

/**
 * A cached lookup is only reusable for the same repository and asset. Pointing
 * the track at another repository must re-resolve rather than serve whatever
 * the previous one happened to publish.
 */
function readTrackCache(appId: string, track: ReleaseTrack): TrackCacheEntry | null {
  const bytes = readCacheFile(trackCacheFile(appId), MAX_RELEASE_BYTES);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(bytes.toString('utf8')) as TrackCacheEntry;
    if (
      parsed?.schemaVersion !== TRACK_CACHE_SCHEMA
      || parsed.repositoryId !== track.repositoryId
      || parsed.assetName !== track.assetName
      || !EXACT_VERSION.test(String(parsed.version))
      || typeof parsed.assetUrl !== 'string'
      || !Number.isSafeInteger(parsed.bytes)
      || !Number.isSafeInteger(parsed.checkedAt)
      || (parsed.sha256 !== null && !SHA256.test(String(parsed.sha256)))
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeTrackCache(appId: string, entry: TrackCacheEntry): void {
  const file = trackCacheFile(appId);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  atomicWriteJson(file, entry);
}

function assetUrlOf(raw: unknown, label: string): string {
  const url = trustedUrl(raw, label);
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() !== new URL(githubApiBase()).hostname.toLowerCase()) {
    // The asset API url is the only one that works for a private repository,
    // and keeping it on the API host is what makes the credential rule
    // ("drop the bearer when the host changes") mean anything.
    registryError(`${label} must stay on the GitHub API host.`, 'release_asset_host_invalid');
  }
  return url;
}

/** GitHub reports `sha256:<hex>` on newer assets, and nothing on older ones. */
function assetDigest(raw: unknown, appId: string): string | null {
  if (raw === undefined || raw === null) return null;
  const value = text(raw, `the ${appId} release asset digest`, 128);
  const [algorithm, hex] = value.split(':', 2);
  if (algorithm !== 'sha256' || !hex || !SHA256.test(hex)) {
    return registryError(`The ${appId} release asset digest is unsupported.`, 'release_asset_digest_invalid');
  }
  return hex;
}

interface ParsedRelease {
  version: string;
  assetUrl: string;
  bytes: number;
  digest: string | null;
}

function parseLatestRelease(raw: unknown, track: ReleaseTrack, appId: string): ParsedRelease {
  const release = record(raw, `the ${appId} release`);
  if (release.draft === true || release.prerelease === true) {
    registryError(`The latest ${appId} release is a draft or prerelease.`, 'release_not_published');
  }
  const tag = text(release.tag_name, `the ${appId} release tag`, 128);
  const version = tag.startsWith('v') ? tag.slice(1) : tag;
  if (!EXACT_VERSION.test(version)) {
    registryError(`The ${appId} release tag "${tag}" is not an exact version.`, 'release_tag_invalid');
  }
  if (!Array.isArray(release.assets) || release.assets.length > 64) {
    registryError(`The ${appId} release assets are invalid.`, 'release_assets_invalid');
  }
  const assets = new Map<string, Record<string, unknown>>();
  for (const candidate of release.assets as unknown[]) {
    const asset = record(candidate, `a ${appId} release asset`);
    if (typeof asset.name !== 'string') continue;
    // A duplicated name is ambiguous, and ambiguity here decides which bytes
    // get executed. GitHub does not allow it; a lookalike API must not either.
    if (assets.has(asset.name)) {
      registryError(`The ${appId} release has duplicate assets named "${asset.name}".`, 'release_assets_invalid');
    }
    assets.set(asset.name, asset);
  }
  const archive = assets.get(track.assetName);
  if (!archive) registryError(`The ${appId} release has no "${track.assetName}" asset.`, 'release_asset_missing');
  return {
    version,
    assetUrl: assetUrlOf(archive!.url, `the ${appId} release asset URL`),
    bytes: integer(archive!.size, `the ${appId} release asset size`, MAX_PACKAGE_BYTES),
    digest: assetDigest(archive!.digest, appId),
  };
}

/**
 * The newest published release on the track, from cache when it is fresh.
 *
 * A conditional request keeps a routine "is there an update?" free: GitHub does
 * not charge a 304 against the rate limit. When the lookup fails and a cached
 * answer exists, the cached one is used — a rate limit or an offline laptop
 * must not make an already-resolved app unresolvable.
 */
export async function resolveLatestRelease(appId: string, track: ReleaseTrack, options: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  bearerToken?: string;
  /** Skip the freshness window; what an explicit "check for updates" uses. */
  force?: boolean;
  /** Refuse anything older than this, when the app is already installed. */
  minimumVersion?: string | null;
} = {}): Promise<ResolvedRelease> {
  if (!SAFE_ID.test(appId)) registryError('The requested package id is invalid.', 'invalid_app_id');
  const cached = readTrackCache(appId, track);
  const fresh = cached && !options.force && Date.now() - cached.checkedAt < trackTtlMs();
  const guard = (version: string): string => {
    if (options.minimumVersion && compareVersions(version, options.minimumVersion) < 0) {
      registryError(
        `The ${appId} track offers ${version}, which is older than the installed ${options.minimumVersion}.`,
        'release_downgrade_refused',
      );
    }
    return version;
  };
  const fromCache = (entry: TrackCacheEntry): ResolvedRelease => ({
    version: guard(entry.version),
    assetUrl: entry.assetUrl,
    bytes: entry.bytes,
    sha256: entry.sha256,
    cached: true,
  });
  if (fresh) return fromCache(cached!);

  const url = `${githubApiBase().replace(/\/$/, '')}/repositories/${track.repositoryId}/releases/latest`;
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, {
      signal: requestDeadline(options.signal),
      redirect: 'error',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Accept-Encoding': 'identity',
        'User-Agent': 'Cortex-AppStore/1',
        ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}),
        ...(options.bearerToken ? { Authorization: `Bearer ${options.bearerToken}` } : {}),
      },
    });
  } catch {
    if (cached) return fromCache(cached);
    return registryError(`The ${appId} release track is unreachable.`, 'release_track_unavailable', true);
  }
  if (response.status === 304 && cached) {
    await response.body?.cancel().catch(() => {});
    writeTrackCache(appId, { ...cached, checkedAt: Date.now() });
    return fromCache(cached);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (cached) return fromCache(cached);
    // 404 is what a private repository returns to a token that cannot read it,
    // so it is named as an access problem rather than a missing release.
    const unauthorized = [401, 403, 404].includes(response.status);
    return registryError(
      `The ${appId} release track returned HTTP ${response.status}.`,
      unauthorized ? 'release_track_unauthorized' : 'release_track_http_error',
      !unauthorized,
    );
  }
  const bytes = await boundedResponse(response, MAX_RELEASE_BYTES, `The ${appId} release`);
  let raw: unknown;
  try { raw = JSON.parse(bytes.toString('utf8')); } catch {
    return registryError(`The ${appId} release track returned invalid JSON.`, 'release_track_invalid');
  }
  const parsed = parseLatestRelease(raw, track, appId);
  guard(parsed.version);
  // GitHub's own digest wins. Otherwise a digest recorded for this same version
  // by an earlier download is carried forward, so a re-resolve is a cache hit
  // rather than a re-download; a new tag starts with no digest at all.
  const sha256 = parsed.digest
    ?? (cached && cached.version === parsed.version ? cached.sha256 : null);
  writeTrackCache(appId, {
    schemaVersion: TRACK_CACHE_SCHEMA,
    repositoryId: track.repositoryId,
    assetName: track.assetName,
    version: parsed.version,
    assetUrl: parsed.assetUrl,
    bytes: parsed.bytes,
    sha256,
    etag: response.headers.get('etag'),
    checkedAt: Date.now(),
  });
  return { version: parsed.version, assetUrl: parsed.assetUrl, bytes: parsed.bytes, sha256, cached: false };
}

/**
 * What the last lookup resolved, without contacting anything.
 *
 * The Store polls every card; a version shown there must never cost a GitHub
 * request. This answers from the file the last resolution wrote, and says when
 * that was so the caller can present it as possibly-stale rather than current.
 */
export function readCachedRelease(appId: string, track: ReleaseTrack): {
  version: string;
  checkedAt: number;
} | null {
  if (!SAFE_ID.test(appId)) return null;
  const cached = readTrackCache(appId, track);
  return cached ? { version: cached.version, checkedAt: cached.checkedAt } : null;
}

/** Record the digest of an archive that was downloaded and unpacked cleanly. */
export function rememberReleaseDigest(
  appId: string,
  track: ReleaseTrack,
  version: string,
  sha256: string,
): void {
  const cached = readTrackCache(appId, track);
  if (!cached || cached.version !== version || cached.sha256 === sha256) return;
  writeTrackCache(appId, { ...cached, sha256 });
}

export const RELEASE_ASSET_REDIRECT_HOSTS: readonly string[] = GITHUB_ASSET_HOSTS;
