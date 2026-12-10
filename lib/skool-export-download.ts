import fs from 'node:fs';
import path from 'node:path';
import { SKOOL_SOCIAL_DIR } from './paths';

const GROUP_RE = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;
const MAX_CSV_BYTES = 128 * 1024 * 1024;

export type SkoolExportDownloadErrorCode =
  | 'invalid_group'
  | 'export_not_found'
  | 'unsafe_export'
  | 'email_redacted_required';

/** A stable public error that never includes a local filesystem path. */
export class SkoolExportDownloadError extends Error {
  constructor(readonly code: SkoolExportDownloadErrorCode, message: string) {
    super(message);
    this.name = 'SkoolExportDownloadError';
  }
}

export interface SkoolMembersCsvDownload {
  group: string;
  file: string;
  filename: string;
  size: number;
}

/**
 * Resolve the one downloadable Skool artifact. This deliberately accepts a
 * group slug rather than a caller-supplied path: a transcript link can never
 * turn the API into an arbitrary local-file reader.
 */
export function resolveSkoolMembersCsvDownload(
  rawGroup: string | null | undefined,
  workspaceRoot = SKOOL_SOCIAL_DIR,
): SkoolMembersCsvDownload {
  const group = String(rawGroup || '').trim().toLowerCase();
  if (!GROUP_RE.test(group)) {
    throw new SkoolExportDownloadError('invalid_group', 'Choose a valid Skool group export.');
  }

  const root = realPathOrNotFound(workspaceRoot);
  const groupPath = path.join(root, group);
  const groupStat = lstatOrNotFound(groupPath);
  if (!groupStat.isDirectory() || groupStat.isSymbolicLink()) {
    throw new SkoolExportDownloadError('export_not_found', 'That Skool CSV export is not available.');
  }
  const resolvedGroup = realPathOrNotFound(groupPath);
  if (!isWithin(resolvedGroup, root)) {
    throw new SkoolExportDownloadError('unsafe_export', 'That Skool CSV export is not available.');
  }

  const file = path.join(resolvedGroup, 'members.csv');
  const fileStat = lstatOrNotFound(file);
  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new SkoolExportDownloadError('export_not_found', 'That Skool CSV export is not available.');
  }
  if (fileStat.size > MAX_CSV_BYTES) {
    throw new SkoolExportDownloadError('unsafe_export', 'That Skool CSV export is too large to download.');
  }
  if (csvHasEmailColumn(file)) {
    throw new SkoolExportDownloadError(
      'email_redacted_required',
      'Re-export this roster without email addresses before downloading it.',
    );
  }

  return {
    group,
    file,
    filename: `${group}-members.csv`,
    size: fileStat.size,
  };
}

function realPathOrNotFound(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    throw new SkoolExportDownloadError('export_not_found', 'That Skool CSV export is not available.');
  }
}

function lstatOrNotFound(target: string): fs.Stats {
  try {
    return fs.lstatSync(target);
  } catch {
    throw new SkoolExportDownloadError('export_not_found', 'That Skool CSV export is not available.');
  }
}

function isWithin(child: string, parent: string): boolean {
  return child === parent || child.startsWith(`${parent}${path.sep}`);
}

function csvHasEmailColumn(file: string): boolean {
  const descriptor = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(4 * 1024);
    const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, 0);
    const lineEnd = buffer.subarray(0, bytes).indexOf(0x0a);
    const header = buffer.subarray(0, lineEnd >= 0 ? lineEnd : bytes).toString('utf8');
    return header.split(',').some((column) => column.trim().replace(/^"|"$/g, '').toLowerCase() === 'email');
  } catch {
    throw new SkoolExportDownloadError('unsafe_export', 'That Skool CSV export is not available.');
  } finally {
    fs.closeSync(descriptor);
  }
}
