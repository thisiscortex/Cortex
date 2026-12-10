import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';

/**
 * The tracked-release path: a registry entry signed once, and a version read
 * straight from GitHub.
 *
 * There is no publisher signature on this path, so this suite does not pretend
 * to test one. What it pins down is everything that IS still enforced, because
 * each of those is now the only thing standing between a release and code
 * running on someone's machine: the repository cannot be redirected, the
 * download cannot leave GitHub's hosts, a reported digest must match, an
 * install cannot be walked backwards, an unpublished release is not a release,
 * a credential never reaches an object store, and a hostile archive is still
 * refused before extraction.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APP_SOURCE = process.env.CORTEX_APP_SOURCE_GITNEXUS
  || path.resolve(REPO_ROOT, '..', 'cortex-app-gitnexus');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-track-verify-'));
const apiBase = 'http://127.0.0.1:48762';
const registryUrl = 'http://127.0.0.1:48762/registry.json';
const REPOSITORY_ID = '812345678';
const OTHER_REPOSITORY_ID = '900000001';
const ASSET_NAME = 'gitnexus.cortex-app.tar.gz';
const sourceToken = 'ghs-track-verify-token';
const cdnUrl = 'https://release-assets.githubusercontent.com/gitnexus.tar.gz';

process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT = path.join(root, 'registry-cache');
process.env.CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP = '1';
process.env.CORTEX_APPSTORE_GITHUB_API_URL = apiBase;
process.env.APP_STORE_PACKAGE_REGISTRY_URL = registryUrl;
delete process.env.CORTEX_APPSTORE_ENGINE;
delete process.env.CORTEX_APP_SOURCE_GITNEXUS;
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(promise: Promise<unknown>, code: string, what: string): Promise<void> {
  await promise
    .then(() => { throw new Error(`${what} was accepted.`); })
    .catch((error) => {
      if (error?.code !== code) throw new Error(`${what}: expected ${code}, got ${error?.code} (${error?.message}).`);
    });
}

function clearCache(): void {
  fs.rmSync(process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT!, { recursive: true, force: true });
}

function digestOf(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function main(): Promise<void> {
  assert(fs.existsSync(path.join(APP_SOURCE, 'cortex-app.json')), `No GitNexus app checkout at ${APP_SOURCE}.`);
  const archivePath = path.join(root, ASSET_NAME);
  await tar.c({ cwd: APP_SOURCE, file: archivePath, gzip: true, portable: true, noMtime: true, follow: false }, [
    'cortex-app.json', 'cortex', 'mcp', 'LICENSE', 'package.json',
  ]);
  const archiveBytes = fs.readFileSync(archivePath);
  const appVersion = String(JSON.parse(fs.readFileSync(path.join(APP_SOURCE, 'cortex-app.json'), 'utf8')).version);
  const sha256 = digestOf(archiveBytes);

  // An archive with a symlink in it, to prove the safety inspection is still
  // the thing standing between a release and extraction.
  const unsafeSource = path.join(root, 'unsafe-package');
  fs.mkdirSync(unsafeSource);
  fs.copyFileSync(path.join(APP_SOURCE, 'cortex-app.json'), path.join(unsafeSource, 'cortex-app.json'));
  fs.symlinkSync('cortex-app.json', path.join(unsafeSource, 'manifest-link'));
  const unsafePath = path.join(root, 'unsafe.tar.gz');
  await tar.c({ cwd: unsafeSource, file: unsafePath, gzip: true, portable: true, noMtime: true, follow: false }, [
    'cortex-app.json', 'manifest-link',
  ]);
  const unsafeBytes = fs.readFileSync(unsafePath);

  const registryKeys = crypto.generateKeyPairSync('ed25519');
  const keyId = 'track-verifier';
  process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON = JSON.stringify({
    [keyId]: registryKeys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
  });

  const registryModule = await import('../lib/appstore/registry');

  const entry = (overrides: Record<string, unknown> = {}) => ({
    id: 'gitnexus',
    repository: 'https://github.com/thisiscortex/cortex-app-gitnexus',
    track: { kind: 'github-release', repositoryId: REPOSITORY_ID, assetName: ASSET_NAME },
    ...overrides,
  });
  const sign = (packages: readonly unknown[]) => {
    const payload = { schemaVersion: 1, generatedAt: new Date().toISOString(), packages };
    const parsed = registryModule.validateSignedPackageRegistry({
      ...payload,
      signature: { algorithm: 'ed25519', keyId, value: Buffer.alloc(64).toString('base64url') },
    });
    return {
      ...payload,
      signature: {
        algorithm: 'ed25519',
        keyId,
        value: crypto.sign(null, registryModule.packageRegistrySigningPayload(parsed), registryKeys.privateKey).toString('base64url'),
      },
    };
  };

  const asset = (overrides: Record<string, unknown> = {}) => ({
    name: ASSET_NAME,
    url: `${apiBase}/releases/assets/1`,
    size: archiveBytes.length,
    ...overrides,
  });

  // Mutable server state, so each case changes exactly one thing.
  let registry: unknown = sign([entry()]);
  let servedArchive = archiveBytes;
  let release: Record<string, unknown> = {
    tag_name: `v${appVersion}`,
    draft: false,
    prerelease: false,
    assets: [asset()],
  };
  let requireToken = false;
  const etag = '"release-1"';
  let apiCalls = 0;
  let archiveDownloads = 0;
  // Read through a call so an `assert` on one count does not narrow the
  // variable to that literal for the rest of the suite.
  const counts = () => ({ api: apiCalls, archive: archiveDownloads });
  let notModified = false;
  /** Which request should accept the connection and then never answer. */
  let stall: 'lookup' | 'archive' | null = null;
  const never = (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const seenAuthorization = new Map<string, string | null>();

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers ?? {});
    seenAuthorization.set(url, headers.get('authorization'));
    const authorized = !requireToken || headers.get('authorization') === `Bearer ${sourceToken}`;
    if (url.startsWith(registryUrl)) {
      const body = JSON.stringify(registry);
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } });
    }
    if (url === `${apiBase}/repositories/${OTHER_REPOSITORY_ID}/releases/latest`) {
      apiCalls += 1;
      return new Response('Not Found', { status: 404 });
    }
    if (url === `${apiBase}/repositories/${REPOSITORY_ID}/releases/latest`) {
      apiCalls += 1;
      if (stall === 'lookup') return never(init?.signal);
      if (!authorized) return new Response('Not Found', { status: 404 });
      if (notModified && headers.get('if-none-match') === etag) return new Response(null, { status: 304 });
      const body = JSON.stringify(release);
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', ETag: etag, 'Content-Length': String(Buffer.byteLength(body)) } });
    }
    if (url === `${apiBase}/releases/assets/1`) {
      archiveDownloads += 1;
      if (stall === 'archive') return never(init?.signal);
      if (!authorized) return new Response('Not Found', { status: 404 });
      if (requireToken) return new Response(null, { status: 302, headers: { Location: cdnUrl } });
      return new Response(new Uint8Array(servedArchive), { status: 200, headers: { 'Content-Length': String(servedArchive.length) } });
    }
    if (url === cdnUrl) {
      return new Response(new Uint8Array(servedArchive), { status: 200, headers: { 'Content-Length': String(servedArchive.length) } });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const resolve = (query: string, options: Record<string, unknown> = {}) =>
    registryModule.resolveRegistryPackage('gitnexus', { fetchImpl, registryUrl: `${registryUrl}?${query}`, ...options });

  // 1. A release resolves, and nothing about its version was in the registry.
  const first = await resolve('happy=1');
  assert(first.manifest.id === 'gitnexus', 'A tracked release resolves the app manifest.');
  assert(first.version === appVersion, 'The version comes from the release tag, not the registry.');
  assert(first.archiveSha256 === sha256, 'The resolved digest is the digest of the bytes received.');
  assert(counts().api === 1 && counts().archive === 1, 'The first resolution asks GitHub once and downloads once.');

  // 2. Inside the freshness window nothing is asked and nothing is fetched.
  const second = await resolve('cached=1');
  assert(second.cached === true, 'A resolved track reports a cache hit.');
  assert(counts().api === 1 && counts().archive === 1, 'A cached track makes no request at all.');

  // 3. An explicit update check is conditional, and a 304 keeps the answer.
  notModified = true;
  const forced = await resolve('forced=1', { force: true });
  assert(counts().api === 2, 'A forced check bypasses the freshness window.');
  assert(counts().archive === 1, 'A 304 does not re-download the archive.');
  assert(forced.version === appVersion, 'A 304 keeps the previously resolved version.');
  notModified = false;

  // 4. A digest GitHub reported must match the bytes it then served.
  clearCache();
  const tampered = Buffer.concat([archiveBytes, Buffer.from('x')]);
  servedArchive = tampered;
  const complete = release;
  release = { ...complete, assets: [asset({ size: tampered.length, digest: `sha256:${sha256}` })] };
  await rejects(resolve('digest-mismatch=1'), 'registry_package_hash_mismatch', 'An asset that does not match its reported digest');

  // 5. A reported digest that is not a sha256 is a publishing error, not a hint.
  clearCache();
  release = { ...complete, assets: [asset({ digest: 'md5:deadbeef' })] };
  await rejects(resolve('digest-unsupported=1'), 'release_asset_digest_invalid', 'An asset digest in an unsupported algorithm');
  servedArchive = archiveBytes;
  release = complete;

  // 6. Without a digest, the declared size is the only thing left to check, in
  //     both directions: an overlong body is cut off at the ceiling, a short one
  //     is refused after the fact.
  clearCache();
  servedArchive = tampered;
  await rejects(resolve('too-large=1'), 'registry_response_too_large', 'An asset larger than its declared size');
  clearCache();
  servedArchive = archiveBytes.subarray(0, archiveBytes.length - 1);
  await rejects(resolve('size-mismatch=1'), 'registry_package_size_mismatch', 'An asset shorter than its declared size');
  servedArchive = archiveBytes;

  // 7. The archive is still inspected before anything is unpacked.
  clearCache();
  servedArchive = unsafeBytes;
  release = { ...complete, assets: [asset({ size: unsafeBytes.length })] };
  await rejects(resolve('unsafe=1'), 'registry_archive_unsafe', 'A release archive containing a symlink');
  servedArchive = archiveBytes;
  release = complete;

  // 8. Downgrade. An installed app must not be walked backwards by retagging.
  clearCache();
  const { writeAppInstallState } = await import('../lib/appstore/state');
  writeAppInstallState('gitnexus', { status: 'installed', version: '99.0.0' });
  await rejects(resolve('downgrade=1', { force: true }), 'release_downgrade_refused', 'A release older than the installed one');
  writeAppInstallState('gitnexus', { status: 'absent', version: null });

  // 9. Unpublished releases are not releases.
  clearCache();
  release = { ...complete, prerelease: true };
  await rejects(resolve('prerelease=1'), 'release_not_published', 'A prerelease');
  release = { ...complete, draft: true };
  await rejects(resolve('draft=1'), 'release_not_published', 'A draft release');
  release = complete;

  // 10. The named asset is the only one that counts.
  clearCache();
  release = { ...complete, assets: [asset({ name: 'something-else.tar.gz' })] };
  await rejects(resolve('missing-asset=1'), 'release_asset_missing', 'A release without the named asset');
  release = complete;

  // 11. An asset URL pointing off the API host would move the download, and the
  //     credential with it, somewhere the registry never named.
  clearCache();
  release = { ...complete, assets: [asset({ url: 'https://evil.invalid/package.tar.gz' })] };
  await rejects(resolve('foreign-asset=1'), 'release_asset_host_invalid', 'An asset hosted off the GitHub API');
  release = complete;

  // 12. A malformed tag cannot become a version.
  clearCache();
  release = { ...complete, tag_name: 'latest' };
  await rejects(resolve('bad-tag=1'), 'release_tag_invalid', 'A release tag that is not a version');
  release = complete;

  // 13. The registry entry is the only trust anchor left: changing the
  //     repository it points at, without the registry key, must not work.
  clearCache();
  const forgedRegistry = JSON.parse(JSON.stringify(registry));
  forgedRegistry.packages[0].track.repositoryId = '999';
  const validRegistry = registry;
  registry = forgedRegistry;
  await rejects(resolve('forged-entry=1'), 'registry_signature_invalid', 'A registry entry retargeted at another repository');
  registry = validRegistry;

  // 14. A cached answer belongs to the repository it came from. Retargeting the
  //      track (with the registry key, so the entry is genuinely valid) must
  //      re-resolve against the new repository rather than serve what the old
  //      one published. The new repository answers 404, so a cache that leaked
  //      across would show up as a success instead of an error.
  clearCache();
  await resolve('cache-binding-warm=1');
  registry = sign([entry({ track: { kind: 'github-release', repositoryId: OTHER_REPOSITORY_ID, assetName: ASSET_NAME } })]);
  await rejects(resolve('cache-binding=1'), 'release_track_unauthorized', 'A cached release reused for another repository');
  registry = validRegistry;

  // 15. A private track: one credential, used for the release lookup and the
  //     asset, and never handed to the object store the asset redirects to.
  clearCache();
  requireToken = true;
  registry = sign([entry({ authorization: { scheme: 'github-source-token', appId: 'gitnexus' } })]);
  const credentialRequests: string[] = [];
  const privateResolved = await resolve('private=1', {
    credentialResolver: async (appId: string) => {
      credentialRequests.push(appId);
      return { token: sourceToken };
    },
  });
  assert(privateResolved.manifest.id === 'gitnexus', 'An authorized private track resolves.');
  assert(credentialRequests.length === 1, 'The credential is minted once for both the lookup and the asset.');
  assert(
    seenAuthorization.get(`${apiBase}/repositories/${REPOSITORY_ID}/releases/latest`) === `Bearer ${sourceToken}`,
    'The release lookup carries the source token.',
  );
  assert(seenAuthorization.get(`${apiBase}/releases/assets/1`) === `Bearer ${sourceToken}`, 'The asset download carries the source token.');
  assert(seenAuthorization.get(cdnUrl) === null, 'The redirect target never receives the source token.');

  // 16. A stalled server must become an error, not a permanent 0%.
  //
  //     Nothing here used to carry a deadline: the install route passes no
  //     signal, so a connection that opened and never answered hung forever,
  //     and the memoised in-flight resolution meant every later attempt
  //     inherited that same dead promise. Both halves are covered — the release
  //     lookup and the archive download.
  clearCache();
  requireToken = false;
  registry = validRegistry;
  process.env.CORTEX_APPSTORE_REQUEST_TIMEOUT_MS = '300';
  process.env.CORTEX_APPSTORE_DOWNLOAD_TIMEOUT_MS = '300';
  // `AbortSignal.timeout` uses an unref'd timer, so it cannot by itself keep a
  // process alive long enough to fire. A server has plenty of other handles; a
  // test process waiting on one stalled fetch has none, and would exit silently
  // before the deadline it is trying to prove.
  const keepAlive = setInterval(() => {}, 50);
  stall = 'lookup';
  await rejects(resolve('stalled-lookup=1'), 'release_track_unavailable', 'A release lookup that never answers');
  clearCache();
  stall = 'archive';
  await rejects(resolve('stalled-archive=1'), 'registry_unavailable', 'An archive download that never answers');
  stall = null;
  clearInterval(keepAlive);
  delete process.env.CORTEX_APPSTORE_REQUEST_TIMEOUT_MS;
  delete process.env.CORTEX_APPSTORE_DOWNLOAD_TIMEOUT_MS;

  // A stalled attempt must not poison the next one.
  clearCache();
  const recovered = await resolve('recovered=1');
  assert(recovered.version === appVersion, 'A resolution after a stalled one succeeds.');

  // 17. No entitlement is an entitlement error, never a fall back to bundled.
  clearCache();
  registry = sign([entry({ authorization: { scheme: 'github-source-token', appId: 'gitnexus' } })]);
  await resolve('no-entitlement=1', {
    credentialResolver: async () => { throw new Error('Complete the Whop purchase before downloading this app.'); },
  })
    .then(() => { throw new Error('A private track resolved without an entitlement.'); })
    .catch((error) => {
      assert(error?.code === 'registry_authorization_failed', `Unexpected authorization error ${error?.code}.`);
      assert(error?.unavailable !== true, 'An entitlement failure must not fall back to bundled content.');
      assert(!String(error?.message).includes(sourceToken), 'The authorization error must not leak a token.');
    });

  // 18. The update check the Store card renders.
  //
  //     Two properties matter and they pull against each other: the default
  //     read must touch nothing (the card polls it), and a forced read must
  //     actually ask. A check must also never throw the downgrade error — that
  //     belongs to installing, and a card asking "is there an update?" has to
  //     be able to answer "no".
  clearCache();
  requireToken = false;
  registry = validRegistry;
  writeAppInstallState('gitnexus', { status: 'absent', version: null });

  const beforeAnyResolve = await registryModule.checkRegistryUpdate('gitnexus');
  assert(
    beforeAnyResolve.availableVersion === null && beforeAnyResolve.updateAvailable === false,
    'An app that has never resolved reports no available version rather than failing.',
  );

  await resolve('update-seed=1');
  writeAppInstallState('gitnexus', { status: 'installed', version: appVersion });
  const apiBefore = counts().api;
  const current = await registryModule.checkRegistryUpdate('gitnexus');
  assert(counts().api === apiBefore, 'The default update check makes no request at all.');
  assert(current.fromCache === true, 'The default update check reports itself as cached.');
  assert(
    current.installedVersion === appVersion && current.availableVersion === appVersion,
    'An up-to-date app reports the same version on both sides.',
  );
  assert(current.updateAvailable === false, 'The same version is not an update.');

  // A newer release: the card must offer it.
  release = { ...complete, tag_name: 'v99.1.0' };
  const forcedCheck = await registryModule.checkRegistryUpdate('gitnexus', { fetchImpl, force: true });
  assert(counts().api > apiBefore, 'A forced update check actually asks the source.');
  assert(forcedCheck.availableVersion === '99.1.0', 'A forced check reports the new release.');
  assert(forcedCheck.updateAvailable === true, 'A newer release is an update.');
  assert(forcedCheck.fromCache === false, 'A forced check does not report itself as cached.');

  // An older release is not an update, and asking must not raise the downgrade
  // error that belongs to an install.
  release = { ...complete, tag_name: 'v0.0.1' };
  const older = await registryModule.checkRegistryUpdate('gitnexus', { fetchImpl, force: true });
  assert(older.availableVersion === '0.0.1', 'A rolled-back track still reports what it offers.');
  assert(older.updateAvailable === false, 'A rolled-back track is not an update.');
  release = complete;

  // An interrupted operation leaves the status reading `installing` forever.
  // The card must still be able to say what is on disk, and must not offer an
  // update on top of an operation that never finished.
  writeAppInstallState('gitnexus', { status: 'installing', version: appVersion });
  release = { ...complete, tag_name: 'v99.1.0' };
  const interrupted = await registryModule.checkRegistryUpdate('gitnexus', { fetchImpl, force: true });
  assert(interrupted.installedVersion === appVersion, 'An interrupted install still reports the version on disk.');
  assert(interrupted.availableVersion === '99.1.0', 'An interrupted install still reports what the source offers.');
  assert(interrupted.updateAvailable === false, 'An update is not offered on top of an unfinished operation.');
  release = complete;
  writeAppInstallState('gitnexus', { status: 'absent', version: null });

  console.log('verify:appstore-release-track OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
