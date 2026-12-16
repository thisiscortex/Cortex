import assert from 'node:assert/strict';
import { compatibleW3iRelease } from '../lib/w3i-release';

const repo = 'test/private';
const release = (tag_name: string) => ({
  tag_name, draft: false, prerelease: false, url: 'https://api.github.com/repos/test/private/releases/1',
  assets: ['install.sh', 'W3I-arm64.zip', 'support.tar.gz', 'install.ps1', 'W3I-win-x64.zip']
    .map(name => ({ name, size: 40, digest: 'sha256:' + 'b'.repeat(64), state: 'uploaded' })),
});
const old = release('w3i-v1.0.99');
const current = release('w3i-v1.0.126');
const bad = release('w3i-v1.0.127');
const candidates = [old, current, release('cortex-v9.9.9'), release('w3i-v9.9.9-rc'),
  { ...bad, draft: true }, { ...bad, prerelease: true }, { ...bad, url: bad.url.replace('test/', 'another/') },
  { ...bad, assets: [] }, { ...bad, assets: [...bad.assets, ...bad.assets] },
  { ...bad, assets: bad.assets.map(a => ({ ...a, digest: '' })) }];
assert.equal(compatibleW3iRelease(repo, candidates, 'W3I-arm64.zip', 'install.sh')?.tag, current.tag_name);
assert.equal(compatibleW3iRelease(repo, candidates, 'W3I-win-x64.zip', 'install.ps1')?.tag, current.tag_name);
assert.equal(compatibleW3iRelease(repo, candidates, 'W3I-x64.zip', 'install.sh'), null);
assert.equal(compatibleW3iRelease(repo, [], 'W3I-arm64.zip', 'install.sh'), null);
console.log('Private W3I release selection passed.');
