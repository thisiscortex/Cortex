import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_CSV_BYTES = 128 * 1024 * 1024;

export type ArtifactDownloadErrorCode = 'invalid_artifact' | 'not_found' | 'forbidden' | 'too_large';

/** A public error that deliberately omits the local source path. */
export class ArtifactDownloadError extends Error {
  constructor(readonly code: ArtifactDownloadErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactDownloadError';
  }
}

export interface CsvArtifactDownload {
  file: string;
  filename: string;
  size: number;
}

/**
 * Resolve a standard `sandbox:` CSV artifact without exposing arbitrary local
 * files. The renderer supplies only the path portion; this boundary requires a
 * canonical regular file underneath the current user's home or temp root.
 */
export function resolveSandboxCsvArtifact(rawPath: string | null | undefined): CsvArtifactDownload {
  const supplied = normalizePlatformPath(String(rawPath || '').trim());
  if (!supplied || !path.isAbsolute(supplied) || path.extname(supplied).toLowerCase() !== '.csv') {
    throw new ArtifactDownloadError('invalid_artifact', 'That is not a supported CSV download.');
  }

  const requested = path.resolve(supplied);
  const requestedStat = lstatOrNotFound(requested);
  if (!requestedStat.isFile() || requestedStat.isSymbolicLink()) {
    throw new ArtifactDownloadError('not_found', 'That CSV artifact is not available.');
  }
  if (requestedStat.size > MAX_CSV_BYTES) {
    throw new ArtifactDownloadError('too_large', 'That CSV artifact is too large to download.');
  }

  const canonical = realPathOrNotFound(requested);
  if (!downloadRoots().some((root) => isWithin(canonical, root))) {
    throw new ArtifactDownloadError('forbidden', 'That CSV artifact is outside Cortex’s downloadable locations.');
  }

  return { file: canonical, filename: path.basename(canonical), size: requestedStat.size };
}

function normalizePlatformPath(value: string): string {
  // Codex's standard sandbox links use `/C:/...` on Windows, while Node's
  // Windows path implementation expects `C:/...`.
  return process.platform === 'win32' && /^\/[A-Za-z]:[\\/]/.test(value)
    ? value.slice(1)
    : value;
}

function downloadRoots(): string[] {
  return [...new Set([os.homedir(), os.tmpdir()].flatMap((root) => {
    try {
      return [fs.realpathSync(root)];
    } catch {
      return [];
    }
  }))];
}

function lstatOrNotFound(target: string): fs.Stats {
  try {
    return fs.lstatSync(target);
  } catch {
    throw new ArtifactDownloadError('not_found', 'That CSV artifact is not available.');
  }
}

function realPathOrNotFound(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    throw new ArtifactDownloadError('not_found', 'That CSV artifact is not available.');
  }
}

function isWithin(child: string, parent: string): boolean {
  return child === parent || child.startsWith(`${parent}${path.sep}`);
}
