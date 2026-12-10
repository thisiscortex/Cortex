import path from 'node:path';

/** Windows final paths come back in the `\\?\` namespace; Cortex stores ordinary paths. */
export function stripWindowsVerbatimPrefix(value: string): string {
  if (/^\\\\\?\\UNC\\/i.test(value)) return `\\\\${value.slice(8)}`;
  if (/^\\\\\?\\[a-z]:\\/i.test(value)) return value.slice(4);
  return value;
}

/** Absolute paths only: Windows rooted/drive-relative paths need a current drive. */
export function normalizeSessionCwd(value: unknown, platform: NodeJS.Platform = process.platform): string | null {
  if (typeof value !== 'string' || !value || value.length > 32 * 1024 || /[\0\r\n]/.test(value)) return null;
  if (platform === 'win32') {
    const windows = stripWindowsVerbatimPrefix(value.replace(/\//g, '\\'));
    // Device namespaces (`\\.\`, other `\\?\` forms) are not project directories.
    if (/^\\\\[.?]\\/.test(windows)) return null;
    if (!/^[a-z]:\\/i.test(windows) && !/^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(windows)) return null;
    return path.win32.resolve(windows);
  }
  return path.posix.isAbsolute(value) ? path.posix.resolve(value) : null;
}

export function sessionCwdKey(cwd: string, platform: NodeJS.Platform = process.platform): string {
  const normalized = normalizeSessionCwd(cwd, platform) || cwd;
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}
