import type { FileTargetLocation } from './types';

interface ProjectFileListing {
  entries?: Array<{ path?: unknown; kind?: unknown }>;
  truncated?: unknown;
  warning?: unknown;
  error?: unknown;
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function isMissingFileError(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason || '');
  return /This file does not exist\.|\bENOENT\b|\bENOTDIR\b|no such file or directory/i.test(message);
}

export function bareProjectFilename(target: FileTargetLocation): string | null {
  if (!target.projectRoot) return null;
  const root = comparablePath(target.projectRoot);
  const candidate = comparablePath(target.path);
  const windows = /^[A-Za-z]:\//.test(root);
  const prefix = root.endsWith('/') ? root : `${root}/`;
  const comparableCandidate = windows ? candidate.toLocaleLowerCase() : candidate;
  const comparablePrefix = windows ? prefix.toLocaleLowerCase() : prefix;
  if (!comparableCandidate.startsWith(comparablePrefix)) return null;
  const relative = candidate.slice(prefix.length);
  if (!relative || relative.includes('/') || relative === '.' || relative === '..') return null;
  return relative;
}

export function uniqueProjectFileTarget(
  target: FileTargetLocation,
  listing: ProjectFileListing,
): FileTargetLocation | null {
  const requested = bareProjectFilename(target);
  if (!requested || !Array.isArray(listing.entries) || listing.error) return null;
  if (listing.truncated === true || listing.warning) {
    throw new Error(`Project file lookup is incomplete for ${requested}. Use a project-relative path.`);
  }
  const windows = /^[A-Za-z]:[\\/]/.test(target.projectRoot || '');
  const expected = windows ? requested.toLocaleLowerCase() : requested;
  const matches = listing.entries.flatMap((entry) => {
    if (entry?.kind !== 'file' || typeof entry.path !== 'string' || !safeRelativePath(entry.path)) return [];
    const name = entry.path.split('/').at(-1) || '';
    return (windows ? name.toLocaleLowerCase() : name) === expected ? [entry.path] : [];
  });
  if (!matches.length) return null;
  if (matches.length > 1) {
    throw new Error(`Multiple project files are named ${requested}. Use a project-relative path.`);
  }
  return { ...target, path: joinProjectPath(target.projectRoot!, matches[0]) };
}

export async function resolveMissingFileTarget(
  target: FileTargetLocation,
  signal: AbortSignal,
  fetcher: Fetcher = globalThis.fetch,
): Promise<FileTargetLocation | null> {
  if (target.exactPath) return null;
  const requested = bareProjectFilename(target);
  if (!requested || !target.projectRoot) return null;
  const query = new URLSearchParams({ cwd: target.projectRoot, q: requested, limit: '500' });
  let response: Response;
  try {
    response = await fetcher(`/api/project-files?${query}`, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
  if (!response.ok) return null;
  const listing = await response.json().catch(() => null) as ProjectFileListing | null;
  if (signal.aborted) throw new DOMException('File target resolution cancelled.', 'AbortError');
  return listing ? uniqueProjectFileTarget(target, listing) : null;
}

function comparablePath(value: string): string {
  const normalized = value.replaceAll('\\', '/');
  if (normalized === '/' || /^[A-Za-z]:\/$/.test(normalized)) return normalized;
  return normalized.replace(/\/+$/, '');
}

function safeRelativePath(value: string): boolean {
  if (!value || /[\0\r\n]/.test(value) || value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)) return false;
  const parts = value.replaceAll('\\', '/').split('/');
  return parts.every((part) => !!part && part !== '.' && part !== '..');
}

function joinProjectPath(root: string, relative: string): string {
  const windows = /^[A-Za-z]:[\\/]/.test(root);
  const separator = windows ? '\\' : '/';
  const base = root === '/' || /^[A-Za-z]:[\\/]$/.test(root) ? root : root.replace(/[\\/]+$/, '');
  return `${base}${base.endsWith('/') || base.endsWith('\\') ? '' : separator}${relative.replaceAll('/', separator)}`;
}
