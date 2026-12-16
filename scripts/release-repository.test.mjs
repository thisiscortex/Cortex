import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { repository, syncInstallers, validatePrivateDist, w3iRepository } from './release-repository.mjs';

test('private W3I releases reject redirects, missing access, invalid names and source uploads', () => {
  const repo = w3iRepository();
  const info = { full_name: repo, default_branch: 'main', private: true, permissions: { push: true } };
  validatePrivateDist(repo, info, 'example/source');
  for (const patch of [{ private: false }, { full_name: 'other-owner/dist' }, { default_branch: null }, { permissions: {} }]) {
    assert.throws(() => validatePrivateDist(repo, { ...info, ...patch }, 'example/source'));
  }
  assert.throws(() => validatePrivateDist(repo, info, repo.toUpperCase()));
  for (const name of ['../repo', 'owner/..', 'org/a/b', '', 'org/name\n', 'org/$name']) {
    assert.throws(() => repository(name));
  }
});

test('an owner and name change updates standalone downloads and catches stale scripts', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-routing-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const root = pathToFileURL(dir + path.sep);
  fs.mkdirSync(path.join(dir, 'products/w3i'), { recursive: true });
  const profile = { id: 'w3i', release: { distributionRepository: 'new-owner/new-repo' } };
  fs.writeFileSync(new URL('products/w3i/profile.json', root), JSON.stringify(profile));
  fs.writeFileSync(new URL('install.sh', root), 'APP_NAME="W3I"\nREPO="${CORTEX_SOURCE_REPO:-old/dist}"\n');
  fs.writeFileSync(new URL('install.ps1', root), "$REPO = if ($env:CORTEX_SOURCE_REPO) { $env:CORTEX_SOURCE_REPO } else { 'old/dist' }\n");
  fs.writeFileSync(new URL('README.md', root), 'gh release download --repo old/dist -p install.sh\n');
  assert.throws(() => syncInstallers(false, root), /Stale/);
  syncInstallers(true, root);
  syncInstallers(false, root);
  for (const name of ['install.sh', 'install.ps1', 'README.md']) {
    const text = fs.readFileSync(new URL(name, root), 'utf8');
    assert.ok(text.includes(profile.release.distributionRepository));
    assert.ok(!text.includes('old/dist'));
  }
});
