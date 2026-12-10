import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { releasePreflightRoot } from './release-preflight-path.mjs';

test('release preflight resolves its checkout root from a file URL', () => {
  const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
  const preflightUrl = pathToFileURL(path.join(scriptsDir, 'release-preflight.mjs'));
  assert.equal(releasePreflightRoot(preflightUrl), path.resolve(scriptsDir, '..'));
});

test('Windows file URLs do not grow a duplicated drive component', { skip: process.platform !== 'win32' }, () => {
  const root = releasePreflightRoot('file:///C:/Projects/claude-sessions/scripts/release-preflight.mjs');
  assert.equal(root, 'C:\\Projects\\claude-sessions');
  assert.doesNotMatch(root, /C:\\C:\\/i);
});

test('the resolved checkout root can spawn git through PATH', () => {
  const root = releasePreflightRoot(new URL('./release-preflight.mjs', import.meta.url));
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  assert.equal(path.resolve(result.stdout.trim()), root);
});
