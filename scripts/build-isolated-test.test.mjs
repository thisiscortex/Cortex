import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ARTIFACT_PREFIX,
  SNAPSHOT_EXCLUDES,
  assertOwnedPath,
  isolatedBuildEnvironment,
  isolatedTestProfile,
  managedArtifactDirectories,
  pruneManagedArtifactDirectories,
  removeNestedDependencyLoop,
  resolvedDependenciesPath,
} from './build-isolated-test.mjs';

test('isolated build paths fail closed outside their exact owner', () => {
  const parent = path.join(os.tmpdir(), 'cortex-isolated-owner');
  assert.equal(assertOwnedPath(parent, path.join(parent, 'isolated-source-abc'), 'isolated-source-'), path.join(parent, 'isolated-source-abc'));
  assert.throws(() => assertOwnedPath(parent, path.join(parent, '..', 'foreign'), 'isolated-source-'));
  assert.throws(() => assertOwnedPath(parent, path.join(parent, 'wrong-name'), 'isolated-source-'));
});

test('isolated snapshot excludes user/generated roots', () => {
  for (const expected of ['.git/', '.codegraph/', 'node_modules', 'node_modules/', '.next/', '.cortex-run/', 'output/', 'google-downloads/', 'logs/']) {
    assert.ok(SNAPSHOT_EXCLUDES.includes(expected), `missing exclusion ${expected}`);
  }
});

test('artifact pruning sees only script-owned directories', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-artifacts-'));
  try {
    fs.mkdirSync(path.join(root, `${ARTIFACT_PREFIX}one`));
    fs.mkdirSync(path.join(root, 'jarvis-manual-build'));
    assert.deepEqual(managedArtifactDirectories(root).map(value => path.basename(value)), [`${ARTIFACT_PREFIX}one`]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('snapshot omits voice data but retains voice source directories', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-voice-source-'));
  try {
    const source = path.join(root, 'source'), destination = path.join(root, 'destination');
    for (const relative of ['voice-history', 'components/voice-history', 'app/api/voice/history']) {
      fs.mkdirSync(path.join(source, relative), { recursive: true });
    }
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(source, 'voice-history', 'private.jsonl'), 'private speech');
    fs.writeFileSync(path.join(source, 'components/voice-history', 'VoiceAvatar.tsx'), 'source marker');
    fs.writeFileSync(path.join(source, 'app/api/voice/history', 'route.ts'), 'route marker');
    const result = spawnSync('rsync', ['-a', ...SNAPSHOT_EXCLUDES.flatMap(pattern => ['--exclude', pattern]), `${source}/`, `${destination}/`]);
    assert.equal(result.status, 0, result.stderr?.toString());
    assert.equal(fs.existsSync(path.join(destination, 'voice-history')), false);
    assert.equal(fs.readFileSync(path.join(destination, 'components/voice-history/VoiceAvatar.tsx'), 'utf8'), 'source marker');
    assert.equal(fs.readFileSync(path.join(destination, 'app/api/voice/history/route.ts'), 'utf8'), 'route marker');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('artifact pruning retains a busy prior build without hiding other failures', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-prune-'));
  try {
    const busy = path.join(root, `${ARTIFACT_PREFIX}busy`);
    const removable = path.join(root, `${ARTIFACT_PREFIX}old`);
    const keep = path.join(root, `${ARTIFACT_PREFIX}new`);
    for (const directory of [busy, removable, keep]) fs.mkdirSync(directory);
    const removed = [];
    const retained = pruneManagedArtifactDirectories(root, keep, target => {
      if (target === busy) throw Object.assign(new Error('busy'), { code: 'ENOTEMPTY' });
      removed.push(target);
    });
    assert.deepEqual(retained, [busy]);
    assert.deepEqual(removed, [removable]);
    assert.throws(() => pruneManagedArtifactDirectories(root, keep, () => {
      throw Object.assign(new Error('unexpected'), { code: 'EIO' });
    }), /unexpected/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dependency snapshots resolve a worktree node_modules symlink', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-dependencies-'));
  try {
    const shared = path.join(root, 'shared-node-modules');
    const worktree = path.join(root, 'worktree');
    fs.mkdirSync(shared);
    fs.mkdirSync(worktree);
    fs.symlinkSync(path.relative(worktree, shared), path.join(worktree, 'node_modules'));
    assert.equal(resolvedDependenciesPath(worktree), fs.realpathSync(shared));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('snapshot exclusions omit a worktree node_modules symlink', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-rsync-'));
  try {
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    const shared = path.join(root, 'shared-node-modules');
    fs.mkdirSync(source);
    fs.mkdirSync(destination);
    fs.mkdirSync(shared);
    fs.writeFileSync(path.join(source, 'kept.txt'), 'kept');
    fs.symlinkSync(path.relative(source, shared), path.join(source, 'node_modules'));
    const result = spawnSync('rsync', [
      '-a',
      ...SNAPSHOT_EXCLUDES.flatMap(pattern => ['--exclude', pattern]),
      `${source}/`, `${destination}/`,
    ]);
    assert.equal(result.status, 0, result.stderr?.toString());
    assert.equal(fs.readFileSync(path.join(destination, 'kept.txt'), 'utf8'), 'kept');
    assert.equal(fs.existsSync(path.join(destination, 'node_modules')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dependency snapshot removes only the nested node_modules symlink loop', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolated-nested-dependencies-'));
  try {
    const dependencies = path.join(root, 'node_modules');
    fs.mkdirSync(dependencies);
    fs.symlinkSync(dependencies, path.join(dependencies, 'node_modules'));
    assert.equal(removeNestedDependencyLoop(dependencies), true);
    assert.equal(fs.existsSync(path.join(dependencies, 'node_modules')), false);
    assert.equal(removeNestedDependencyLoop(dependencies), false);
    fs.mkdirSync(path.join(dependencies, 'node_modules'));
    assert.throws(() => removeNestedDependencyLoop(dependencies), /Refusing non-symlink/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isolated build pins one matched Xcode developer and SDK pair', () => {
  const env = isolatedBuildEnvironment({ PATH: '/usr/bin' }, '/Applications/Xcode.app/Contents/Developer', '/Applications/Xcode.app/SDKs/MacOSX.sdk');
  assert.equal(env.DEVELOPER_DIR, '/Applications/Xcode.app/Contents/Developer');
  assert.equal(env.SDKROOT, '/Applications/Xcode.app/SDKs/MacOSX.sdk');
  assert.equal(env.NODE_OPTIONS, '--max-old-space-size=12288');
  assert.throws(() => isolatedBuildEnvironment({}, 'relative', '/absolute'), /absolute developer and SDK roots/);
});


test('isolated product preserves W3I ownership and separates every app state root', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { PROFILES, productSharedStateDirectory, validateProductProfile } = require('../electron/product-profile.js');
  for (const base of Object.values(PROFILES)) {
    const isolated = validateProductProfile(isolatedTestProfile(base));
    assert.equal(isolated.id, base.id);
    assert.notEqual(isolated.appId, base.appId);
    assert.notEqual(isolated.electronUserDataName, base.electronUserDataName);
    assert.notEqual(isolated.stateDirectoryName, base.stateDirectoryName);
    assert.notEqual(isolated.browserPartition, base.browserPartition);
    assert.equal(productSharedStateDirectory(isolated), null);
    assert.ok(isolated.productName.startsWith(base.productName));
  }
});
