const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { migrateSessionForkStateToShared } = require('./shared-session-fork-state');
const { PROFILES, productSharedStateDirectory } = require('./product-profile');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(filePath, body) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body);
}

test('released Cortex and W3I resolve the same shared root; a develop build does not', () => {
  const cortex = productSharedStateDirectory(PROFILES.cortex, '/home/test');
  assert.equal(cortex, path.join('/home/test', '.cortex-ai-sessions-shared'));
  assert.equal(productSharedStateDirectory(PROFILES.w3i, '/home/test'), cortex);
  const develop = { ...PROFILES.cortex, stateDirectoryName: '.cortex-ai-sessions-development' };
  assert.equal(productSharedStateDirectory(develop, '/home/test'), null);
});

test('copies own forks and merges into the shared root without touching the source', () => {
  const projectDir = tempDir('fork-own-');
  const sharedDir = path.join(tempDir('fork-shared-'), 'shared');
  write(path.join(projectDir, 'session-forks', 'fork_aaaaaaaa', 'manifest.json'), '{"a":1}');
  write(path.join(projectDir, 'session-forks', 'fork_aaaaaaaa', 'target.json'), '{"t":1}');
  const adoptedAt = new Date('2026-01-02T03:04:05Z');
  fs.utimesSync(path.join(projectDir, 'session-forks', 'fork_aaaaaaaa', 'target.json'), adoptedAt, adoptedAt);
  write(path.join(projectDir, 'session-forks', 'requests', 'r1.json'), '{"r":1}');
  write(path.join(projectDir, 'session-merges', 'claude', 'x', 'pending.json'), '{"m":1}');
  write(path.join(projectDir, 'session-metadata', 'keep.json'), '{}');

  const result = migrateSessionForkStateToShared({ projectDir, sharedDir });
  assert.equal(result.failed, 0);
  assert.equal(fs.readFileSync(path.join(sharedDir, 'session-forks', 'fork_aaaaaaaa', 'target.json'), 'utf8'), '{"t":1}');
  assert.equal(fs.statSync(path.join(sharedDir, 'session-forks', 'fork_aaaaaaaa', 'target.json')).mtimeMs, adoptedAt.getTime(), 'target mtime is the fork createdAt');
  assert.equal(fs.readFileSync(path.join(sharedDir, 'session-forks', 'requests', 'r1.json'), 'utf8'), '{"r":1}');
  assert.equal(fs.readFileSync(path.join(sharedDir, 'session-merges', 'claude', 'x', 'pending.json'), 'utf8'), '{"m":1}');
  assert.equal(fs.existsSync(path.join(sharedDir, 'session-metadata')), false, 'only lineage stores are shared');
  assert.equal(fs.existsSync(path.join(projectDir, 'session-forks', 'fork_aaaaaaaa', 'target.json')), true, 'source is kept');
  assert.deepEqual(fs.readdirSync(path.join(sharedDir, 'session-forks')).filter((name) => name.startsWith('.')), []);
});

test('existing shared entries win, missing children are filled, and reruns are idempotent', () => {
  const projectDir = tempDir('fork-own-');
  const sharedDir = tempDir('fork-shared-');
  write(path.join(projectDir, 'session-forks', 'fork_bbbbbbbb', 'manifest.json'), 'stale');
  write(path.join(projectDir, 'session-forks', 'fork_bbbbbbbb', 'target.json'), 'adopted-later');
  write(path.join(sharedDir, 'session-forks', 'fork_bbbbbbbb', 'manifest.json'), 'shared');

  const first = migrateSessionForkStateToShared({ projectDir, sharedDir });
  assert.equal(fs.readFileSync(path.join(sharedDir, 'session-forks', 'fork_bbbbbbbb', 'manifest.json'), 'utf8'), 'shared');
  assert.equal(fs.readFileSync(path.join(sharedDir, 'session-forks', 'fork_bbbbbbbb', 'target.json'), 'utf8'), 'adopted-later');
  assert.equal(first.copied, 1);
  assert.equal(migrateSessionForkStateToShared({ projectDir, sharedDir }).copied, 0);
});

test('never follows or copies symlinks, and is a no-op when the roots are the same', () => {
  const projectDir = tempDir('fork-own-');
  const sharedDir = tempDir('fork-shared-');
  const outside = tempDir('fork-outside-');
  write(path.join(outside, 'secret.json'), 'secret');
  fs.mkdirSync(path.join(projectDir, 'session-forks'), { recursive: true });
  fs.symlinkSync(outside, path.join(projectDir, 'session-forks', 'fork_cccccccc'));

  migrateSessionForkStateToShared({ projectDir, sharedDir });
  assert.equal(fs.existsSync(path.join(sharedDir, 'session-forks', 'fork_cccccccc')), false);
  assert.deepEqual(migrateSessionForkStateToShared({ projectDir, sharedDir: projectDir }), { copied: 0, failed: 0, errors: [] });
});
