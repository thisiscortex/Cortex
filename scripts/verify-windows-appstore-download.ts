import assert from 'node:assert/strict';
import { fetchWithRedirects } from '../lib/appstore/registry-primitives';

const original = 'https://api.github.com/repos/old-owner/private-app/releases/assets/123456';
const canonical = 'https://api.github.com/repositories/789/releases/assets/123456';
const storage = 'https://release-assets.githubusercontent.com/fixture';
const token = 'fixture-source-token';

async function probe(platform: NodeJS.Platform, target = canonical, status = 301, source = original) {
  const calls: { url: string; authorization: string | null }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    if (calls.length === 1) return new Response(null, { status, headers: { location: target } });
    if (calls.length === 2) return new Response(null, { status: 302, headers: { location: storage } });
    return new Response('fixture');
  }) as typeof fetch;
  const response = await fetchWithRedirects(source, ['release-assets.githubusercontent.com'], fetchImpl, undefined, token, platform);
  assert.equal(await response.text(), 'fixture');
  assert.equal(calls[0].authorization, `Bearer ${token}`);
  assert.equal(calls[2].authorization, null, 'The storage host must never receive the credential');
  return calls[1].authorization;
}

async function main() {
  for (const status of [301, 308]) {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      assert.equal(await probe(platform, canonical, status), `Bearer ${token}`);
    }
  }
  for (const status of [302, 303, 307]) assert.equal(await probe('win32', canonical, status), null);
  for (const target of [
    canonical.replace('123456', '654321'),
    canonical + '?other=1',
    'https://api.github.com/repos/new-owner/private-app/releases/assets/123456',
    'https://api.github.com/repositories/789/contents/private',
    'https://api.github.com:444/repositories/789/releases/assets/123456',
    storage,
  ]) assert.equal(await probe('win32', target), null, `Unexpected credential at ${target}`);
  assert.equal(await probe('win32', canonical, 301, original + '?other=1'), null);
  assert.equal(await probe('win32', canonical, 301, original.replace('/repos/', '/not-repos/')), null);

  // A later redirect back to the API cannot restore a credential already dropped.
  const seen: (string | null)[] = [];
  const chain = [canonical, storage, canonical];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get('authorization'));
    const target = chain[seen.length - 1];
    return target ? new Response(null, { status: 301, headers: { location: target } }) : new Response('done');
  }) as typeof fetch;
  await fetchWithRedirects(original, ['release-assets.githubusercontent.com'], fetchImpl, undefined, token, 'win32');
  assert.deepEqual(seen, [`Bearer ${token}`, `Bearer ${token}`, null, null]);

  await assert.rejects(fetchWithRedirects(original, [], (async () => new Response(null, {
    status: 301, headers: { location: 'https://untrusted.invalid/repositories/789/releases/assets/123456' },
  })) as typeof fetch, undefined, token, 'win32'), { code: 'registry_redirect_rejected' });

  console.log('Cross-platform GitHub package transfer and credential boundary checks passed.');
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
