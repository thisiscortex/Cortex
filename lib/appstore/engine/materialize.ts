import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { MaterializeEntry } from '../manifest';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import { EngineError } from './types';

/**
 * Copy the config files an app ships into its data directory.
 *
 * Source resolves inside `current/`, destination inside `data/` — never the
 * other way round, and never outside either. Both sides go through
 * `resolveInside` even though the manifest validator already rejected absolute
 * and traversing paths: this is the layer that actually touches the filesystem,
 * and a check at the boundary costs nothing.
 *
 * Existing files are overwritten for the target run, but a private backup is
 * retained until qualification commits. A failed replacement can therefore
 * restore the exact prior data without treating a user data directory as
 * disposable.
 */
export interface MaterializationBackup {
  directory: string;
  entries: Array<{ destination: string; backup: string | null }>;
}

export interface MaterializeResult {
  written: string[];
  backup: MaterializationBackup;
}

/**
 * Materialize files while retaining a private, durable copy of every previous
 * destination. The caller records `backup.directory` in its install journal
 * before this function is called, so a process crash can restore a partial
 * write before the next install is attempted.
 */
export function materializeFiles(
  appId: string,
  entries: readonly MaterializeEntry[],
  backupDirectory = path.join(appPaths(appId).root, `.materialize-${crypto.randomUUID()}`),
): MaterializeResult {
  const paths = appPaths(appId);
  const written: string[] = [];
  const backup: MaterializationBackup = { directory: backupDirectory, entries: [] };
  const resolved: Array<{ from: string; into: string }> = [];

  fs.mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });

  for (const entry of entries) {
    const from = resolveInside(paths.current, entry.from);
    const into = resolveInside(paths.data, entry.into);

    if (!fs.existsSync(from)) {
      throw new EngineError(
        `The app declares "${entry.from}" but does not ship it.`,
        'materialize_source_missing',
      );
    }
    if (!fs.statSync(from).isFile()) {
      throw new EngineError(
        `The materialize entry "${entry.from}" is not a regular file.`,
        'materialize_not_a_file',
      );
    }

    const prior = fs.existsSync(into) ? fs.lstatSync(into) : null;
    if (prior?.isSymbolicLink() || (prior && !prior.isFile())) {
      throw new EngineError(
        `The materialize destination "${entry.into}" is not a regular file.`,
        'materialize_destination_invalid',
      );
    }
    let priorBackup: string | null = null;
    if (prior) {
      priorBackup = path.join(backupDirectory, String(backup.entries.length));
      fs.copyFileSync(into, priorBackup);
    }
    backup.entries.push({ destination: into, backup: priorBackup });
    resolved.push({ from, into });
  }

  // Persist the complete restore plan before the first destination changes.
  // A crash during the copy loop therefore still leaves enough information for
  // startup recovery to restore files written so far.
  const indexPath = path.join(backupDirectory, 'index.json');
  const temporaryIndex = path.join(backupDirectory, `.index-${process.pid}.tmp`);
  fs.writeFileSync(temporaryIndex, `${JSON.stringify(backup, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporaryIndex, indexPath);
  for (const entry of resolved) {
    fs.mkdirSync(path.dirname(entry.into), { recursive: true, mode: 0o700 });
    fs.copyFileSync(entry.from, entry.into);
    written.push(entry.into);
  }
  return { written, backup };
}

/** Restore every destination recorded by a materialization transaction. */
export function restoreMaterialization(backup: MaterializationBackup): void {
  for (const entry of backup.entries) {
    fs.rmSync(entry.destination, { force: true });
    if (entry.backup && fs.existsSync(entry.backup)) {
      fs.mkdirSync(path.dirname(entry.destination), { recursive: true, mode: 0o700 });
      fs.copyFileSync(entry.backup, entry.destination);
    }
  }
  fs.rmSync(backup.directory, { recursive: true, force: true });
}

/** Read and remove a backup left by a process that crashed mid-install. */
export function readMaterializationBackup(directory: string): MaterializationBackup | null {
  const index = path.join(directory, 'index.json');
  if (!fs.existsSync(index)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(index, 'utf8')) as MaterializationBackup;
    if (!parsed || parsed.directory !== directory || !Array.isArray(parsed.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function commitMaterialization(backup: MaterializationBackup): void {
  fs.rmSync(backup.directory, { recursive: true, force: true });
}
