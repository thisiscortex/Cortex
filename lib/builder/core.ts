// Pure helpers for the Cortex Builder add-on: tag arithmetic, repository name
// validation, install-command rendering and secret redaction. Ported from the
// standalone Cortex Builder app (builder/core.js) — kept dependency-free so the
// verifier can exercise it without touching the filesystem or GitHub.

const DEFAULT_TAG_PREFIX = 'cortex-v';

/** Every Builder target validates its own tag namespace against
 *  scripts/verify-cortex-builder-appstore.ts's uniqueness check, so a prefix
 *  from one target's tags can never parse as another's. */
export function tagPattern(prefix: string = DEFAULT_TAG_PREFIX): RegExp {
  return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)\\.(\\d+)\\.(\\d+)$`);
}

export const TAG_PATTERN = tagPattern();
export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export type BumpKind = 'patch' | 'minor' | 'major';

export interface ParsedTag {
  tag: string;
  major: number;
  minor: number;
  patch: number;
}

export function parseTag(tag: unknown, prefix: string = DEFAULT_TAG_PREFIX): ParsedTag | null {
  const match = tagPattern(prefix).exec(String(tag || ''));
  if (!match) return null;
  return {
    tag: match[0],
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function compareVersions(left: ParsedTag, right: ParsedTag): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

export function latestTag(tags: string[], prefix: string = DEFAULT_TAG_PREFIX): ParsedTag | null {
  const parsed = tags.map((tag) => parseTag(tag, prefix)).filter((value): value is ParsedTag => value !== null).sort(compareVersions);
  return parsed.at(-1) || null;
}

export function isBumpKind(value: unknown): value is BumpKind {
  return value === 'patch' || value === 'minor' || value === 'major';
}

export function bumpTag(tags: string[], kind: BumpKind = 'patch', prefix: string = DEFAULT_TAG_PREFIX): string {
  if (!isBumpKind(kind)) throw new Error('Invalid version bump');
  const latest = latestTag(tags, prefix) || { major: 0, minor: 0, patch: 0 };
  let { major, minor, patch } = latest;
  if (kind === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (kind === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${prefix}${major}.${minor}.${patch}`;
}

export function normalizeRepository(value: unknown): string {
  const fullName = String(value || '').trim();
  const segments = fullName.split('/');
  if (!REPO_PATTERN.test(fullName) || segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error('Repository must be owner/name');
  }
  return fullName;
}

interface RepositoryPermissions {
  pull?: boolean;
  push?: boolean;
  admin?: boolean;
}

export function canPublishRepository(repository: { permissions?: RepositoryPermissions } | null | undefined): boolean {
  return Boolean(repository?.permissions?.push || repository?.permissions?.admin);
}

export function canReadRepository(repository: { permissions?: RepositoryPermissions } | null | undefined): boolean {
  return Boolean(repository?.permissions?.pull || canPublishRepository(repository));
}

export function distributionRepository(login: unknown, name = 'cortex-ai-sessions-dist'): string {
  const owner = String(login || '').trim();
  const repository = String(name || '').trim();
  return normalizeRepository(`${owner}/${repository}`);
}

/** Cortex Builder stamps the source repo+commit into the release body so a retry
 *  can prove an existing tag belongs to the build it is retrying. */
export function parseReleaseSourceMetadata(body: unknown): { sourceRepo: string; sourceCommit: string } | null {
  const match = String(body || '').match(
    /<!-- cortex-builder-source ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([a-f0-9]{40}) -->/,
  );
  return match ? { sourceRepo: match[1], sourceCommit: match[2] } : null;
}

function shellSingleQuote(value: unknown): string {
  return `'${String(value).replaceAll("'", "'\"'\"'")}'`;
}

export interface ReleaseResult {
  repo: string;
  tag: string;
  private?: boolean;
  releaseUrl?: string;
  assets?: { install?: { id?: number } } & Record<string, unknown>;
  [key: string]: unknown;
}

export interface InstallCommands {
  pinned: string;
  latest?: string;
  note: string;
}

export interface InstallTemplate {
  tagPrefix?: string;
  publicRepoEnv?: string;
  sourceRepoEnv?: string;
  versionEnv?: string;
  assetName?: string;
}

/** The published download URL of a release asset. The driver uploads into a
 *  draft, whose asset URLs (`/releases/download/untagged-…/`) stop resolving
 *  once the release is published, so the tag URL is rebuilt from its parts. */
export function releaseAssetUrl(repo: string, tag: string, name: string): string {
  return `https://github.com/${normalizeRepository(repo)}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

/** Replaces each asset's draft-time browser_download_url with its tag URL. */
export function withPublishedAssetUrls(result: ReleaseResult): ReleaseResult {
  const assets = result.assets as Record<string, { name?: unknown; browser_download_url?: unknown } | undefined> | undefined;
  if (!assets || typeof assets !== 'object') return result;
  const fixed: Record<string, unknown> = {};
  for (const [key, asset] of Object.entries(assets)) {
    fixed[key] = asset && typeof asset.name === 'string'
      ? { ...asset, browser_download_url: releaseAssetUrl(result.repo, result.tag, asset.name) }
      : asset;
  }
  return { ...result, assets: fixed as ReleaseResult['assets'] };
}

export function installCommands(result: ReleaseResult, template: InstallTemplate = {}): InstallCommands {
  const tagPrefix = template.tagPrefix || DEFAULT_TAG_PREFIX;
  const publicRepoEnv = template.publicRepoEnv || 'CORTEX_PUBLIC_REPO';
  const sourceRepoEnv = template.sourceRepoEnv || 'CORTEX_SOURCE_REPO';
  const versionEnv = template.versionEnv || 'CORTEX_VERSION';
  const assetName = template.assetName || 'install.sh';
  const repo = normalizeRepository(result.repo);
  const tag = parseTag(result.tag, tagPrefix)?.tag;
  if (!tag) throw new Error('Invalid release tag');
  const common = result.private
    ? `${sourceRepoEnv}=${shellSingleQuote(repo)} ${versionEnv}=${shellSingleQuote(tag)} bash`
    : `${publicRepoEnv}=${shellSingleQuote(repo)} ${versionEnv}=${shellSingleQuote(tag)} bash`;
  if (result.private) {
    const assetId = Number(result.assets?.install?.id);
    if (!Number.isSafeInteger(assetId) || assetId <= 0) throw new Error('Private install asset ID is missing');
    return {
      pinned: `curl -fL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/octet-stream" ${shellSingleQuote(`https://api.github.com/repos/${repo}/releases/assets/${assetId}`)} | ${common}`,
      note: 'Export a read-only GH_TOKEN that can access this private repository before running the command.',
    };
  }
  return {
    pinned: `curl -fsSL ${shellSingleQuote(`https://github.com/${repo}/releases/download/${tag}/${assetName}`)} | ${common}`,
    latest: `curl -fsSL ${shellSingleQuote(`https://github.com/${repo}/releases/latest/download/${assetName}?download=1`)} | ${publicRepoEnv}=${shellSingleQuote(repo)} bash`,
    note: 'This command installs the exact build shown above.',
  };
}

/** Strips known secrets plus anything shaped like a GitHub credential. Every
 *  job log line, error message and API response passes through this. */
export function redact(text: unknown, secrets: (string | null | undefined)[] = []): string {
  let safe = String(text ?? '');
  for (const secret of secrets) {
    if (secret) safe = safe.split(String(secret)).join('[REDACTED]');
  }
  return safe
    .replace(/(Authorization:\s*(?:Bearer|token)\s+)[^\s"']+/gi, '$1[REDACTED]')
    .replace(/\b(?:gh[oprsu]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]');
}
