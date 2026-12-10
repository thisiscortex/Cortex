// One-shot migration off the standalone Cortex Builder application.
//
// Before the add-on, installing Cortex Builder cloned a separate repository,
// built `Cortex Builder.app` into ~/Applications, and let that app keep its own
// GitHub token, jobs and clones in its Electron userData. None of that is
// reachable any more, so the first time the add-on runs it removes the bundle
// and its managed workspace, and adopts the stored GitHub token if it can still
// be read. The install flag is deliberately left alone: the user installed
// Cortex Builder and it is still installed — only its shape changed.
//
// The user's own Develop checkout (~/CortexDev/Cortex-AI) is never touched.

import fs from 'fs';
import path from 'path';
import {
  BUILDER_AUTH_FILE,
  BUILDER_MIGRATION_FILE,
  LEGACY_BUILDER_APPLICATION,
  LEGACY_BUILDER_APP_ROOT,
  LEGACY_BUILDER_STATE_DIRS,
} from '../paths';
import { readJsonFile, writePrivateJson } from './fsutil';

export interface BuilderMigrationResult {
  ran: boolean;
  removedApplication: boolean;
  removedStateDirs: string[];
  adoptedToken: boolean;
}

function removeIfPresent(target: string): boolean {
  try {
    if (!fs.existsSync(target)) return false;
    // Never follow a symlink out of the location we mean to delete.
    if (fs.lstatSync(target).isSymbolicLink()) {
      fs.unlinkSync(target);
      return true;
    }
    fs.rmSync(target, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** The standalone app wrapped its token with Electron safeStorage, which this
 *  process cannot decrypt. A token stored before that (or by an unpackaged run)
 *  is plain JSON and can be carried over; otherwise the user signs in again. */
function adoptLegacyToken(): boolean {
  if (fs.existsSync(BUILDER_AUTH_FILE)) return false;
  for (const dir of LEGACY_BUILDER_STATE_DIRS) {
    const legacy = readJsonFile<Record<string, unknown> | null>(path.join(dir, 'auth.json'), null);
    const kind = legacy?.kind;
    if (typeof legacy?.accessToken !== 'string' || kind !== 'pat') continue;
    writePrivateJson(BUILDER_AUTH_FILE, legacy);
    return true;
  }
  return false;
}

export function migrateStandaloneBuilder(): BuilderMigrationResult {
  const done: BuilderMigrationResult = {
    ran: false,
    removedApplication: false,
    removedStateDirs: [],
    adoptedToken: false,
  };
  if (fs.existsSync(BUILDER_MIGRATION_FILE)) return done;

  const hadStandaloneInstall = fs.existsSync(LEGACY_BUILDER_APPLICATION)
    || fs.existsSync(path.join(LEGACY_BUILDER_APP_ROOT, 'installed.json'));

  if (hadStandaloneInstall) {
    done.adoptedToken = adoptLegacyToken();
    done.removedApplication = removeIfPresent(LEGACY_BUILDER_APPLICATION);
    removeIfPresent(LEGACY_BUILDER_APP_ROOT);
    for (const dir of LEGACY_BUILDER_STATE_DIRS) {
      if (removeIfPresent(dir)) done.removedStateDirs.push(dir);
    }
  }

  done.ran = true;
  writePrivateJson(BUILDER_MIGRATION_FILE, {
    migratedAt: new Date().toISOString(),
    hadStandaloneInstall,
    removedApplication: done.removedApplication,
    removedStateDirs: done.removedStateDirs,
    adoptedToken: done.adoptedToken,
  });
  return done;
}
