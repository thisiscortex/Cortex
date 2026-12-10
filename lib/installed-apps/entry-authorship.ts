import fs from 'node:fs';
import path from 'node:path';
import type { InstalledAppDetection } from './types';

function canonical(candidate: string): string | null {
  try { return fs.realpathSync(path.resolve(candidate)); } catch { return null; }
}

function isInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * A session that updates an existing app often edits its scripts and sidecar
 * but only mentions the entry HTML file, so the transcript alone shows the
 * entry as presented, not written. When the same transcript did write another
 * file of that project, the agent authored this revision of the project and
 * the entry keeps the authored origin.
 *
 * An entry that was presented but never written, with no write inside its
 * project, and an entry fetched by a download command both stay downloaded.
 */
export function resolveEntryOrigin(
  entry: InstalledAppDetection,
  writtenFiles: readonly string[],
  projectRoot: string,
): InstalledAppDetection {
  if (entry.origin === 'authored' || !entry.evidence.endsWith(':assistant-link')) return entry;
  const root = canonical(projectRoot);
  if (!root) return entry;
  const edited = writtenFiles.some((candidate) => {
    const file = canonical(candidate);
    return file !== null && isInside(file, root);
  });
  return edited ? { ...entry, origin: 'authored', evidence: `${entry.evidence}:project-edit` } : entry;
}
