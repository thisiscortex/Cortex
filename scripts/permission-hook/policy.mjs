import path from 'path';

/**
 * True when `candidate` resolves to `cwd` or a path below it. Windows paths
 * are case-insensitive and accept either separator, so `c:/Repo/a.ts` is
 * inside `C:\repo`.
 */
export function isInsideCwd(candidate, cwd, platform = process.platform) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const fold = platform === 'win32' ? (value) => value.toLowerCase() : (value) => value;
  const root = p.resolve(cwd);
  const target = fold(p.resolve(root, candidate));
  const foldedRoot = fold(root);
  const prefix = foldedRoot.endsWith(p.sep) ? foldedRoot : foldedRoot + p.sep;
  return target === foldedRoot || target.startsWith(prefix);
}
