import type { FileTargetLocation } from './types';
export type { FileTargetLocation } from './types';

const absolute = /^(?:\/(?!\/)|[A-Za-z]:[\\/]|~\/)/;
const inlineRoot = /^(?:\/(?:Users|home|root|tmp|private|var|opt|Applications|Library|etc|usr|bin|sbin|mnt|media|srv|Volumes|workspace)\/|[A-Za-z]:[\\/]|~\/)/;
const fileLike = /(?:^|[/\\])(?:\.[\w-]+|[^/\\\s]+\.[\w-]+)$/;
// Git revision ranges are code, not implicit local files. Explicit Markdown
// links remain permissive, so a real filename containing `..` can still be
// opened when the author deliberately links it.
const inlineRevisionRange = /^[^/\\\s]+\.\.\.?[^/\\\s]+$/;

export function resolveFileTarget(
  raw: string,
  cwd?: string,
  options: { inline?: boolean; projectRoot?: string } = {},
): FileTargetLocation | null {
  if (!raw || raw.length > 4096 || /[\0\r\n]/.test(raw)) return null;
  let path = raw;
  const location = /:(\d+)(?::(\d+))?$/.exec(path);
  let line: number | undefined;
  let column: number | undefined;
  if (location) {
    const candidate = path.slice(0, location.index);
    if (absolute.test(candidate) || fileLike.test(candidate) || /^file:/i.test(candidate)) {
      line = Number(location[1]);
      column = location[2] ? Number(location[2]) : undefined;
      if (!Number.isSafeInteger(line) || line < 1 || (column !== undefined && (!Number.isSafeInteger(column) || column < 1))) return null;
      path = candidate;
    }
  }
  const fileUrl = /^file:/i.test(path);
  if (fileUrl) {
    try {
      const parsed = new URL(path);
      if (parsed.protocol !== 'file:' || (parsed.hostname && parsed.hostname !== 'localhost')) return null;
      path = parsed.pathname;
    } catch { return null; }
  } else if (/^[a-z][\w+.-]*:/i.test(path) && !/^[A-Za-z]:[\\/]/.test(path)) {
    return null;
  }
  try { path = decodeURIComponent(path); } catch { return null; }
  if (/[\0\r\n]/.test(path) || path.startsWith('//') || path.startsWith('\\\\') || /[/\\]$/.test(path)) return null;
  if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  if (absolute.test(path)) {
    // Slash commands and app routes are not implicit filesystem references.
    if (options.inline && !fileUrl && !inlineRoot.test(path)) return null;
    if (!fileUrl && /^\/api(?:\/|$)/.test(path)) return null;
  } else {
    if (!cwd || !absolute.test(cwd) || /[\0\r\n]/.test(cwd) || /^[\\/#?]/.test(path)) return null;
    if (options.inline && (!fileLike.test(path) || inlineRevisionRange.test(path))) return null;
    // Explicit Markdown targets may name extensionless files; prose/code cannot.
    const separator = /^[A-Za-z]:\\/.test(cwd) ? '\\' : '/';
    path = `${cwd.replace(/[/\\]$/, '')}${separator}${path}`;
  }
  const projectRoot = options.projectRoot && absolute.test(options.projectRoot) && !/[\0\r\n]/.test(options.projectRoot)
    ? options.projectRoot === '/' || /^[A-Za-z]:[\\/]$/.test(options.projectRoot)
      ? options.projectRoot
      : options.projectRoot.replace(/[/\\]$/, '')
    : undefined;
  return { path, ...(line !== undefined ? { line } : {}), ...(column !== undefined ? { column } : {}),
    ...(projectRoot ? { projectRoot } : {}) };
}

/** Retain a trusted Markdown project root only for targets lexically inside it.
 * Native canonicalization remains the authority for symlink/junction escapes. */
export function projectRootForFileRead(targetPath: string, projectRoot?: string): string | undefined {
  if (!projectRoot || /[\0\r\n]/.test(targetPath) || /[\0\r\n]/.test(projectRoot)) return undefined;
  const root = projectRoot.replaceAll('\\', '/').replace(/\/+$/, '');
  const candidate = targetPath.replaceAll('\\', '/');
  if (!absolute.test(root) || !absolute.test(candidate)) return undefined;
  const windows = /^[A-Za-z]:\//.test(root);
  const comparableRoot = windows ? root.toLocaleLowerCase() : root;
  const comparableCandidate = windows ? candidate.toLocaleLowerCase() : candidate;
  return comparableCandidate === comparableRoot || comparableCandidate.startsWith(`${comparableRoot}/`)
    ? projectRoot
    : undefined;
}
