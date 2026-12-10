import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type ProjectFileKind = 'file' | 'dir';
export type ProjectFileSource = 'git' | 'walk';
export type ProjectFileErrorCode = 'permission_denied' | 'not_found' | 'not_a_directory' | 'timeout';

export interface ProjectFileEntry {
  path: string;
  kind: ProjectFileKind;
}

export interface ProjectFileWarning {
  code: 'partial';
  skipped: number;
}

export interface ProjectFileError {
  code: ProjectFileErrorCode;
  path: string;
}

export interface ProjectFileListing {
  entries: ProjectFileEntry[];
  truncated: boolean;
  source?: ProjectFileSource;
  warning?: ProjectFileWarning | null;
  error?: ProjectFileError;
}

type RawProjectFileListing = ProjectFileListing;

export interface ProjectFileDependencies {
  runGit?: (cwd: string) => string;
  readDirectory?: (directory: string) => fs.Dirent[];
  now?: () => number;
}

interface CachedListing {
  at: number;
  result?: RawProjectFileListing;
  promise?: Promise<RawProjectFileListing>;
}

const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const GIT_TIMEOUT_MS = 5_000;
const WALK_TIMEOUT_MS = 2_000;
const WALK_MAX_DEPTH = 6;
const WALK_MAX_ENTRIES = 20_000;
const CACHE_TTL_MS = 10_000;
const FAILURE_CACHE_TTL_MS = 2_000;
const MAX_CACHE_DIRECTORIES = 16;

const SKIPPED_DIRECTORY_NAMES = new Set([
  '.git',
  'node_modules',
  '.next',
  'dist',
  'dist-electron',
  'dist-tauri',
  'out',
  'build',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  'Library',
  '.Trash',
]);

const SKIPPABLE_SUBTREE_ERRORS = new Set([
  'EACCES',
  'EPERM',
  'ENOENT',
  'ENOTDIR',
  'ELOOP',
  'ENAMETOOLONG',
  'EBUSY',
]);

const listingCache = new Map<string, CachedListing>();

export class ProjectFilesRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function resolveAllowedProjectCwd(rawCwd: string, knownProjectRoots: string[] = []): string {
  const resolvedHome = realPathOrResolved(os.homedir());
  const resolvedInput = path.resolve(rawCwd);
  const allowedRoots = [resolvedHome, ...knownProjectRoots.map(realPathOrResolved)];
  if (!allowedRoots.some((root) => isWithin(resolvedInput, root))) {
    throw new ProjectFilesRequestError('Not allowed', 403);
  }

  try {
    const canonical = fs.realpathSync(resolvedInput);
    if (!allowedRoots.some((root) => isWithin(canonical, root))) {
      throw new ProjectFilesRequestError('Not allowed', 403);
    }
    return canonical;
  } catch (error) {
    if (error instanceof ProjectFilesRequestError) throw error;
    const code = errorCode(error);
    // Missing or unreadable paths lexically below home are safe to classify in
    // the listing response. No directory is enumerated until realpath succeeds.
    if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') return resolvedInput;
    throw error;
  }
}

export async function listProjectFiles(
  cwd: string,
  query = '',
  limit = 200,
  dependencies: ProjectFileDependencies = {},
): Promise<ProjectFileListing> {
  const raw = await cachedProjectFileListing(cwd, dependencies);
  if (raw.error) return raw;

  const boundedLimit = Math.max(1, Math.min(500, Math.trunc(limit) || 200));
  const boundedQuery = query.slice(0, 256);
  const ranked = rankProjectFileEntries(raw.entries, boundedQuery);
  return {
    entries: ranked.slice(0, boundedLimit),
    truncated: raw.truncated || ranked.length > boundedLimit,
    source: raw.source,
    warning: raw.warning ?? null,
  };
}

export function rankProjectFileEntries(entries: ProjectFileEntry[], query: string): ProjectFileEntry[] {
  const foldedQuery = query.toLocaleLowerCase();
  return entries
    .map((entry) => ({ entry, rank: projectFileMatchRank(entry.path, foldedQuery) }))
    .filter((candidate): candidate is { entry: ProjectFileEntry; rank: number } => candidate.rank !== null)
    .sort((a, b) => (
      a.rank - b.rank
      || projectPathDepth(a.entry.path) - projectPathDepth(b.entry.path)
      || compareProjectPaths(a.entry.path, b.entry.path)
      || (a.entry.kind === b.entry.kind ? 0 : a.entry.kind === 'dir' ? -1 : 1)
    ))
    .map(({ entry }) => entry);
}

async function cachedProjectFileListing(
  cwd: string,
  dependencies: ProjectFileDependencies,
): Promise<RawProjectFileListing> {
  const now = dependencies.now ?? Date.now;
  const currentTime = now();
  const cached = listingCache.get(cwd);
  if (cached?.promise) return cached.promise;
  if (cached?.result) {
    const ttl = cached.result.error ? FAILURE_CACHE_TTL_MS : CACHE_TTL_MS;
    if (currentTime - cached.at < ttl) return cached.result;
  }

  const promise = Promise.resolve().then(() => enumerateProjectFiles(cwd, dependencies));
  listingCache.delete(cwd);
  listingCache.set(cwd, { at: currentTime, promise });
  trimListingCache(cwd);

  try {
    const result = await promise;
    listingCache.delete(cwd);
    listingCache.set(cwd, { at: now(), result });
    trimListingCache(cwd);
    return result;
  } catch (error) {
    listingCache.delete(cwd);
    throw error;
  }
}

function enumerateProjectFiles(
  cwd: string,
  dependencies: ProjectFileDependencies,
): RawProjectFileListing {
  const rootError = classifyRoot(cwd);
  if (rootError) return errorListing(rootError, cwd);

  const runGit = dependencies.runGit ?? defaultGitListing;
  try {
    const files = parseGitFiles(runGit(cwd));
    return successfulListing(files, 'git', false, 0);
  } catch {
    // A missing/non-repository git, timeout, or oversized output all take the
    // same bounded filesystem fallback. The fallback owns user-facing errors.
  }

  return walkProjectFiles(cwd, dependencies);
}

function defaultGitListing(cwd: string): string {
  return execFileSync(
    'git',
    [
      '-C', cwd,
      '-c', 'core.quotePath=false',
      'ls-files', '--cached', '--others', '--exclude-standard', '-z',
    ],
    {
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
}

function parseGitFiles(output: string): string[] {
  return output
    .split('\0')
    .map(normalizeProjectPath)
    .filter((entry): entry is string => !!entry && !shouldSkipProjectPath(entry));
}

function walkProjectFiles(
  cwd: string,
  dependencies: ProjectFileDependencies,
): RawProjectFileListing {
  const readDirectory = dependencies.readDirectory ?? defaultReadDirectory;
  const now = dependencies.now ?? Date.now;
  const startedAt = now();
  const files: string[] = [];
  let visitedEntries = 0;
  let skipped = 0;
  let truncated = false;

  const visit = (directory: string, relativeDirectory: string, depth: number, root: boolean): ProjectFileError | null => {
    if (now() - startedAt >= WALK_TIMEOUT_MS) {
      return { code: 'timeout', path: cwd };
    }

    let children: fs.Dirent[];
    try {
      children = readDirectory(directory);
    } catch (error) {
      const code = errorCode(error);
      if (root) return { code: classifyFsError(code), path: cwd };
      if (SKIPPABLE_SUBTREE_ERRORS.has(code)) {
        skipped += 1;
        return null;
      }
      throw error;
    }

    children.sort((a, b) => compareProjectPaths(a.name, b.name));
    for (const child of children) {
      visitedEntries += 1;
      if (visitedEntries > WALK_MAX_ENTRIES) {
        truncated = true;
        return null;
      }
      if (now() - startedAt >= WALK_TIMEOUT_MS) {
        return { code: 'timeout', path: cwd };
      }
      const relativePath = normalizeProjectPath(
        relativeDirectory ? `${relativeDirectory}/${child.name}` : child.name,
      );
      if (!relativePath || shouldSkipProjectPath(relativePath)) continue;
      if (child.isDirectory()) {
        if (depth >= WALK_MAX_DEPTH) {
          truncated = true;
          continue;
        }
        const error = visit(path.join(directory, child.name), relativePath, depth + 1, false);
        if (error) return error;
        continue;
      }

      // Symlinks are deliberately recorded as leaf entries and never followed.
      // Dirent metadata is enough; no stat call can escape the root or hit ELOOP.
      files.push(relativePath);
    }
    return null;
  };

  const error = visit(cwd, '', 0, true);
  if (error) return errorListing(error.code, error.path);
  return successfulListing(files, 'walk', truncated, skipped);
}

function successfulListing(
  files: string[],
  source: ProjectFileSource,
  truncated: boolean,
  skipped: number,
): RawProjectFileListing {
  const normalizedFiles = [...new Set(files.map(normalizeProjectPath).filter((entry): entry is string => !!entry))];
  const directories = new Set<string>();
  for (const file of normalizedFiles) {
    let directory = path.posix.dirname(file);
    while (directory && directory !== '.') {
      directories.add(directory);
      directory = path.posix.dirname(directory);
    }
  }
  return {
    entries: [
      ...Array.from(directories, (directory): ProjectFileEntry => ({ path: directory, kind: 'dir' })),
      ...normalizedFiles.map((file): ProjectFileEntry => ({ path: file, kind: 'file' })),
    ],
    truncated,
    source,
    warning: skipped > 0 ? { code: 'partial', skipped } : null,
  };
}

function classifyRoot(cwd: string): ProjectFileErrorCode | null {
  try {
    return fs.statSync(cwd).isDirectory() ? null : 'not_a_directory';
  } catch (error) {
    return classifyFsError(errorCode(error));
  }
}

function classifyFsError(code: string): ProjectFileErrorCode {
  if (code === 'ENOENT') return 'not_found';
  if (code === 'ENOTDIR') return 'not_a_directory';
  if (code === 'ETIMEDOUT') return 'timeout';
  return 'permission_denied';
}

function errorListing(code: ProjectFileErrorCode, targetPath: string): RawProjectFileListing {
  return {
    entries: [],
    truncated: false,
    warning: null,
    error: { code, path: targetPath },
  };
}

function projectFileMatchRank(projectPath: string, foldedQuery: string): number | null {
  const foldedPath = projectPath.toLocaleLowerCase();
  const basename = path.posix.basename(foldedPath);
  if (!foldedQuery) return projectPathDepth(projectPath) <= 1 ? 0 : null;
  if (basename === foldedQuery) return 0;
  if (basename.startsWith(foldedQuery)) return 1;
  if (foldedPath.startsWith(foldedQuery)) return 2;
  if (basename.includes(foldedQuery)) return 3;
  if (foldedPath.split('/').some((segment) => segment.includes(foldedQuery))) return 4;
  return null;
}

function projectPathDepth(projectPath: string): number {
  return projectPath.split('/').length - 1;
}

function compareProjectPaths(a: string, b: string): number {
  const left = a.toLocaleLowerCase();
  const right = b.toLocaleLowerCase();
  return left < right ? -1 : left > right ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

function normalizeProjectPath(value: string): string | null {
  const normalized = value.replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/{2,}/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  return normalized;
}

function shouldSkipProjectPath(projectPath: string): boolean {
  return projectPath.split('/').some((segment) => SKIPPED_DIRECTORY_NAMES.has(segment));
}

function realPathOrResolved(value: string): string {
  try {
    return fs.realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}

function isWithin(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : '';
}

function defaultReadDirectory(directory: string): fs.Dirent[] {
  return fs.readdirSync(directory, { withFileTypes: true });
}

function trimListingCache(currentKey: string): void {
  while (listingCache.size > MAX_CACHE_DIRECTORIES) {
    const oldest = listingCache.keys().next().value as string | undefined;
    if (!oldest) return;
    if (oldest === currentKey && listingCache.size > 1) {
      const current = listingCache.get(oldest);
      listingCache.delete(oldest);
      if (current) listingCache.set(oldest, current);
      continue;
    }
    listingCache.delete(oldest);
  }
}

export const __projectFilesTestUtils = {
  clearCache(): void {
    listingCache.clear();
  },
  cacheSize(): number {
    return listingCache.size;
  },
  parseGitFiles,
};
