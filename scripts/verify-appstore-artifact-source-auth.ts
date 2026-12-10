import { artifactFetchForInstall, githubReleaseAssetFetch } from '../lib/appstore/engine/artifact-source-auth';

/**
 * Private release artifacts: the source credential reaches exactly one kind of request.
 *
 * No network. A recording fetch captures every request the wrapped fetch makes, and the signed
 * registry is injected, so the decision table is exercised without a subscription or GitHub.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Recorded = { url: string; authorization: string | null; accept: string | null };

function recorder() {
  const calls: Recorded[] = [];
  const baseFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    calls.push({ url, authorization: headers.get('authorization'), accept: headers.get('accept') });
    return new Response('ok');
  }) as typeof fetch;
  return { calls, baseFetch };
}

const repository = 'https://github.com/thisiscortex/cortex-app-gpt-x-codex';
const assetUrl = 'https://api.github.com/repos/thisiscortex/cortex-app-gpt-x-codex/releases/assets/123456789';
const canonicalAssetUrl = 'https://api.github.com/repositories/1369287639/releases/assets/123456789';
const signedRegistry = (entry: Record<string, unknown>) => () => ({
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  packages: [entry],
  signature: { algorithm: 'ed25519', keyId: 'test', value: 'x' },
}) as never;
const tracked = {
  id: 'gpt-x-codex',
  repository,
  track: { kind: 'github-release', repositoryId: '1369287639', assetName: 'cortex-app-gpt-x-codex.tar.gz' },
  authorization: { scheme: 'github-source-token', appId: 'gpt-x-codex' },
};
let minted = 0;
const resolveCredential = async (appId: string) => {
  assert(appId === 'gpt-x-codex', `credential minted for ${appId}`);
  minted += 1;
  return { token: 'ghs_test_token', repositoryId: '1369287639' };
};

// 1. Only the named repository's release-asset API URL carries the credential.
{
  const { calls, baseFetch } = recorder();
  const wrapped = githubReleaseAssetFetch({ appId: 'gpt-x-codex', owner: 'thisiscortex', repo: 'cortex-app-gpt-x-codex', baseFetch, resolveCredential });
  await wrapped(assetUrl, { headers: { Accept: '*/*' } });
  await wrapped(new URL(assetUrl.replace('thisiscortex', 'ThisIsCortex')));
  await wrapped(canonicalAssetUrl);
  await wrapped(canonicalAssetUrl.replace('1369287639', '999'));
  await wrapped('https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=abc');
  await wrapped('https://objects.githubusercontent.com/github-production-release-asset-2e65be/1');
  await wrapped('https://api.github.com/repos/thisiscortex/other-repo/releases/assets/123456789');
  await wrapped('https://api.github.com/repos/thisiscortex/cortex-app-gpt-x-codex/releases/assets/123456789?redirect=1');
  await wrapped('https://api.github.com/repos/thisiscortex/cortex-app-gpt-x-codex/releases/assets/../../contents/secret');
  await wrapped('https://github.com/thisiscortex/cortex-app-gpt-x-codex/releases/download/v0.1.0/launcher.tar.gz');
  await wrapped('http://api.github.com/repos/thisiscortex/cortex-app-gpt-x-codex/releases/assets/123456789');
  const authorized = calls.filter((call) => call.authorization);
  assert(authorized.length === 3, `expected 3 authorized requests, got ${JSON.stringify(calls)}`);
  assert(authorized.every((call) => call.authorization === 'Bearer ghs_test_token' && call.accept === 'application/octet-stream'), 'asset request carries bearer and octet-stream');
  assert(minted === 1, `credential minted once, not ${minted}`);
  console.log('PASS the credential reaches only named or canonical release assets of the signed repository');
}

// 2. Decision table for installs.
{
  const { baseFetch } = recorder();
  const readRegistry = signedRegistry(tracked);
  assert(artifactFetchForInstall('gpt-x-codex', undefined, baseFetch, { readRegistry, resolveCredential }) === baseFetch, 'no provenance → base fetch');
  assert(artifactFetchForInstall('gpt-x-codex', { trust: 'local-checkout', repository }, baseFetch, { readRegistry, resolveCredential }) === baseFetch, 'local checkout → base fetch');
  assert(artifactFetchForInstall('gpt-x-codex', { trust: 'registry', repository: 'https://github.com/evil/cortex-app-gpt-x-codex' }, baseFetch, { readRegistry, resolveCredential }) === baseFetch, 'repository mismatch → base fetch');
  assert(artifactFetchForInstall('other-app', { trust: 'registry', repository }, baseFetch, { readRegistry, resolveCredential }) === baseFetch, 'unlisted app → base fetch');
  assert(artifactFetchForInstall('gpt-x-codex', { trust: 'registry', repository }, baseFetch, { readRegistry: () => null, resolveCredential }) === baseFetch, 'no verified registry cache → base fetch');
  const { authorization: _omit, ...publicEntry } = tracked;
  assert(artifactFetchForInstall('gpt-x-codex', { trust: 'registry', repository }, baseFetch, { readRegistry: signedRegistry(publicEntry), resolveCredential }) === baseFetch, 'no authorization → base fetch');
  const pinned = {
    id: 'gpt-x-codex', version: '0.1.0', repository, manifestUrl: 'https://example.invalid/m', manifestSha256: 'a'.repeat(64),
    archive: { url: 'https://example.invalid/a', bytes: 1, sha256: 'b'.repeat(64), allowedRedirectHosts: [], authorization: { scheme: 'github-source-token', appId: 'gpt-x-codex' } },
  };
  for (const [label, entry] of [['tracked', tracked], ['pinned', pinned]] as const) {
    const { calls, baseFetch: base } = recorder();
    const wrapped = artifactFetchForInstall('gpt-x-codex', { trust: 'registry', repository }, base, { readRegistry: signedRegistry(entry), resolveCredential });
    assert(wrapped !== base, `${label} signed private entry → authenticated fetch`);
    await wrapped(assetUrl);
    assert(calls[0].authorization === 'Bearer ghs_test_token', `${label} entry authorizes its asset`);
  }
  console.log('PASS installs authenticate only signed-registry private-release apps from their own repository');
}

// 3. A rejected credential fails the download instead of silently going anonymous.
{
  const { calls, baseFetch } = recorder();
  const wrapped = githubReleaseAssetFetch({
    appId: 'gpt-x-codex', owner: 'thisiscortex', repo: 'cortex-app-gpt-x-codex', baseFetch,
    resolveCredential: async () => { throw new Error('An active App Store subscription is required.'); },
  });
  let failed = false;
  try { await wrapped(assetUrl); } catch (error) { failed = /subscription/.test(String(error)); }
  assert(failed && calls.length === 0, 'entitlement failure is surfaced and nothing is fetched');
  console.log('PASS entitlement failures stop the download');
}

console.log('App Store private artifact source authorization checks passed.');
