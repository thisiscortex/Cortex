import assert from 'node:assert/strict';
import { compatibleW3iRelease, publicW3iRelease } from '../lib/w3i-release';

const repo = 'test/public';
const release = (tag_name: string) => ({
  tag_name, draft: false, prerelease: false, url: 'https://api.github.com/repos/test/public/releases/1',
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
const originalFetch = globalThis.fetch;
try {
  let page = 0;
  globalThis.fetch = (async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/test/public/releases?per_page=100&page=' + ++page);
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.equal(new Headers(options?.headers).has('authorization'), false);
    return Response.json(page === 1 ? Array(100).fill({ ...bad, draft: true }) : candidates);
  }) as typeof fetch;
  assert.deepEqual(await publicW3iRelease(repo, 'W3I-win-x64.zip', 'install.ps1'),
    { tag: current.tag_name, size: 40, digest: 'b'.repeat(64) });
  assert.equal(page, 2);
  globalThis.fetch = (async () => new Response(null, { status: 403 })) as typeof fetch;
  await assert.rejects(publicW3iRelease(repo, 'W3I-arm64.zip', 'install.sh'), /403/);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('Public W3I release selection passed.');
