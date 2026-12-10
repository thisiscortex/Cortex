const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Lineage stores that live in the shared root (lib/paths.ts SESSION_FORKS_DIR /
// SESSION_MERGES_DIR). Keep this list in sync with those constants.
const SHARED_FORK_STATE_ENTRIES = Object.freeze(['session-forks', 'session-merges']);

function isRealDirectory(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function existsNoFollow(filePath) {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

/** Copy entries missing from `target`, recursing into directories both sides have.
 * Existing shared entries always win; symlinks are never followed or copied. Each
 * new top-level entry is staged and renamed so a crash never leaves a half fork. */
function copyMissing(source, target, counts) {
  let names;
  try { names = fs.readdirSync(source); } catch { return; }
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const name of names) {
    if (name.startsWith('.target-') || name.startsWith('.shared-copy-')) continue;
    const from = path.join(source, name);
    const to = path.join(target, name);
    let stat;
    try { stat = fs.lstatSync(from); } catch { continue; }
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) continue;
    if (existsNoFollow(to)) {
      if (stat.isDirectory() && isRealDirectory(to)) copyMissing(from, to, counts);
      continue;
    }
    const staging = path.join(target, `.shared-copy-${randomUUID()}`);
    try {
      // Timestamps matter: target.json mtime is the fork's createdAt (target-store.ts).
      fs.cpSync(from, staging, { recursive: true, preserveTimestamps: true, filter: (entry) => !fs.lstatSync(entry).isSymbolicLink() });
      fs.renameSync(staging, to);
      counts.copied += 1;
    } catch (error) {
      counts.failed += 1;
      fs.rmSync(staging, { recursive: true, force: true });
      if (counts.errors.length < 5) counts.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * Make this product's existing fork lineage visible to the other product by
 * copying it into the shared root. Reads only this product's own root and never
 * deletes it, so a rollback to an older build still finds its forks.
 */
function migrateSessionForkStateToShared({ projectDir, sharedDir }) {
  const counts = { copied: 0, failed: 0, errors: [] };
  if (!projectDir || !sharedDir || path.resolve(projectDir) === path.resolve(sharedDir)) return counts;
  fs.mkdirSync(sharedDir, { recursive: true, mode: 0o700 });
  for (const entry of SHARED_FORK_STATE_ENTRIES) {
    const source = path.join(projectDir, entry);
    if (!isRealDirectory(source)) continue;
    copyMissing(source, path.join(sharedDir, entry), counts);
  }
  return counts;
}

module.exports = { SHARED_FORK_STATE_ENTRIES, migrateSessionForkStateToShared };
