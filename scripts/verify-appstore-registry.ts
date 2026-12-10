import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APP_SOURCE = process.env.CORTEX_APP_SOURCE_GITNEXUS
  || path.resolve(REPO_ROOT, '..', 'cortex-app-gitnexus');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-registry-verify-'));
const registryUrl = 'http://127.0.0.1:48761/registry.json';
const archiveUrl = 'http://127.0.0.1:48761/cortex-app-gitnexus.tar.gz';
// A private release asset: the signed entry names a credential, GitHub answers
// the authenticated request with a redirect to an object store that must never
// see that credential.
const privateArchiveUrl = 'http://127.0.0.1:48761/private/cortex-app-gitnexus.tar.gz';
const privateCdnUrl = 'https://release-assets.invalid/cortex-app-gitnexus.tar.gz';
const sourceToken = 'ghs-registry-verify-token';

process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT = path.join(root, 'registry-cache');
process.env.CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP = '1';
process.env.APP_STORE_PACKAGE_REGISTRY_URL = registryUrl;
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
delete process.env.CORTEX_APPSTORE_ENGINE;
delete process.env.CORTEX_APP_SOURCE_GITNEXUS;
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });
fs.writeFileSync(
  path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'),
  JSON.stringify({ whopLicenseKey: 'C-REGISTRY-VERIFY' }),
  { mode: 0o600 },
);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function digest(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function main(): Promise<void> {
  assert(fs.existsSync(path.join(APP_SOURCE, 'cortex-app.json')), `No GitNexus app checkout at ${APP_SOURCE}.`);
  const archivePath = path.join(root, 'cortex-app-gitnexus.tar.gz');
  await tar.c({
    cwd: APP_SOURCE,
    file: archivePath,
    gzip: true,
    portable: true,
    noMtime: true,
    follow: false,
  }, ['cortex-app.json', 'cortex', 'mcp', 'LICENSE', 'package.json']);
  const archiveBytes = fs.readFileSync(archivePath);
  const manifestBytes = fs.readFileSync(path.join(APP_SOURCE, 'cortex-app.json'));
  // Read from the checkout rather than pinned here: the registry entry has to
  // describe the archive that was actually built, and a hardcoded version
  // turns every routine app release into an unrelated verifier failure.
  const appManifest = JSON.parse(manifestBytes.toString('utf8'));
  const appVersion = String(appManifest.version);
  // The npm pin moves independently of the package version: one is what the
  // engine installs, the other is what the registry publishes.
  const npmPin = `${appManifest.install.npm.package}@${appManifest.install.npm.version}`;
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const keyId = 'registry-verifier';
  const publicPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON = JSON.stringify({ [keyId]: publicPem });

  const registryModule = await import('../lib/appstore/registry');
  const unsigned = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    packages: [{
      id: 'gitnexus',
      version: appVersion,
      repository: 'https://github.com/thisiscortex/cortex-app-gitnexus',
      manifestUrl: `https://github.com/thisiscortex/cortex-app-gitnexus/releases/download/v${appVersion}/cortex-app.json`,
      manifestSha256: digest(manifestBytes),
      archive: {
        url: archiveUrl,
        bytes: archiveBytes.length,
        sha256: digest(archiveBytes),
        allowedRedirectHosts: [],
      },
    }],
  };
  // Structural rather than `typeof unsigned`: the fixtures below deliberately
  // vary an entry (a redirect host, an authorization block) and must not be
  // narrowed to the shape of the one literal that happens to be declared first.
  const sign = (payload: { schemaVersion: number; generatedAt: string; packages: readonly unknown[] }) => {
    const placeholder = Buffer.alloc(64).toString('base64url');
    const parsed = registryModule.validateSignedPackageRegistry({
      ...payload,
      signature: { algorithm: 'ed25519', keyId, value: placeholder },
    });
    return {
      ...payload,
      signature: {
        algorithm: 'ed25519',
        keyId,
        value: crypto.sign(null, registryModule.packageRegistrySigningPayload(parsed), privateKey).toString('base64url'),
      },
    };
  };
  let registry = sign(unsigned);
  let archiveRequests = 0;
  const servedArchives = new Map<string, Buffer>([[archiveUrl, archiveBytes]]);
  const subscription = {
    ok: true,
    status: {
      configured: true, checkoutConfigured: true, subscribed: true, status: 'active',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      cancelAtPeriodEnd: false, manageUrl: null, checkedAt: new Date().toISOString(),
    },
  };
  const seenAuthorization = new Map<string, string | null>();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const authorization = new Headers(init?.headers ?? {}).get('authorization');
    seenAuthorization.set(url, authorization);
    if (url === privateArchiveUrl) {
      archiveRequests += 1;
      if (authorization !== `Bearer ${sourceToken}`) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(null, { status: 302, headers: { Location: privateCdnUrl } });
    }
    if (url === privateCdnUrl) {
      return new Response(new Uint8Array(archiveBytes), { status: 200, headers: { 'Content-Length': String(archiveBytes.length) } });
    }
    if (url.includes('subscription.invalid')) {
      return new Response(JSON.stringify(subscription), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.startsWith(registryUrl)) {
      const body = JSON.stringify(registry);
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } });
    }
    if (url === 'http://127.0.0.1:48761/redirect.tar.gz') {
      return new Response(null, { status: 302, headers: { Location: 'https://evil.invalid/package.tar.gz' } });
    }
    const servedArchive = servedArchives.get(url);
    if (servedArchive) {
      archiveRequests += 1;
      return new Response(new Uint8Array(servedArchive), { status: 200, headers: { 'Content-Length': String(servedArchive.length) } });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  const first = await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl });
  assert(first.manifest.id === 'gitnexus' && first.manifest.version === appVersion, 'The signed package identity resolves.');
  assert(first.cached === false && archiveRequests === 1, 'The first resolution downloads the exact archive once.');
  const second = await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl });
  assert(second.cached === true && archiveRequests === 1, 'A verified package cache avoids a second archive download.');

  const validRegistry = registry;
  registry = { ...validRegistry, signature: { ...validRegistry.signature, value: Buffer.alloc(64, 1).toString('base64url') } };
  await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl, registryUrl: `${registryUrl}?invalid-signature=1` })
    .then(() => { throw new Error('A forged registry signature was accepted.'); })
    .catch((error) => assert(error?.code === 'registry_signature_invalid', `Unexpected signature error ${error?.code}.`));
  registry = validRegistry;

  registry = sign({
    ...unsigned,
    packages: [{
      ...unsigned.packages[0]!,
      archive: { ...unsigned.packages[0]!.archive, url: `${archiveUrl}?bad-hash=1`, sha256: '0'.repeat(64) },
    }],
  });
  servedArchives.set(`${archiveUrl}?bad-hash=1`, archiveBytes);
  await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl, registryUrl: `${registryUrl}?bad-hash=1` })
    .then(() => { throw new Error('An archive with the wrong checksum was accepted.'); })
    .catch((error) => assert(error?.code === 'registry_package_hash_mismatch', `Unexpected archive hash error ${error?.code}.`));

  registry = sign({
    ...unsigned,
    packages: [{
      ...unsigned.packages[0]!,
      archive: {
        ...unsigned.packages[0]!.archive,
        url: 'http://127.0.0.1:48761/redirect.tar.gz',
        sha256: '1'.repeat(64),
      },
    }],
  });
  await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl, registryUrl: `${registryUrl}?redirect=1` })
    .then(() => { throw new Error('A redirect outside the signed host allowlist was accepted.'); })
    .catch((error) => assert(error?.code === 'registry_redirect_rejected', `Unexpected redirect error ${error?.code}.`));

  const unsafeSource = path.join(root, 'unsafe-package');
  fs.mkdirSync(unsafeSource);
  fs.copyFileSync(path.join(APP_SOURCE, 'cortex-app.json'), path.join(unsafeSource, 'cortex-app.json'));
  fs.symlinkSync('cortex-app.json', path.join(unsafeSource, 'manifest-link'));
  const unsafeArchivePath = path.join(root, 'unsafe-package.tar.gz');
  await tar.c({ cwd: unsafeSource, file: unsafeArchivePath, gzip: true, portable: true, noMtime: true, follow: false }, [
    'cortex-app.json',
    'manifest-link',
  ]);
  const unsafeArchive = fs.readFileSync(unsafeArchivePath);
  const unsafeArchiveUrl = 'http://127.0.0.1:48761/unsafe.tar.gz';
  servedArchives.set(unsafeArchiveUrl, unsafeArchive);
  registry = sign({
    ...unsigned,
    packages: [{
      ...unsigned.packages[0]!,
      archive: { url: unsafeArchiveUrl, bytes: unsafeArchive.length, sha256: digest(unsafeArchive), allowedRedirectHosts: [] },
    }],
  });
  await registryModule.resolveRegistryPackage('gitnexus', { fetchImpl, registryUrl: `${registryUrl}?unsafe=1` })
    .then(() => { throw new Error('A package archive containing a symlink was accepted.'); })
    .catch((error) => assert(error?.code === 'registry_archive_unsafe', `Unexpected unsafe archive error ${error?.code}.`));
  registry = validRegistry;

  // A private package: authorization comes from the signed entry, the token
  // from the hosted source-token endpoint, and the redirect target sees neither.
  const cacheRootPath = process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT!;
  const privateEntry = {
    ...unsigned.packages[0]!,
    archive: {
      url: privateArchiveUrl,
      bytes: archiveBytes.length,
      sha256: digest(archiveBytes),
      allowedRedirectHosts: ['release-assets.invalid'],
      authorization: { scheme: 'github-source-token', appId: 'gitnexus' },
    },
  };
  assert(
    seenAuthorization.get(archiveUrl) === null,
    'A public package download carries no Authorization header.',
  );

  registry = sign({ ...unsigned, packages: [privateEntry] });
  fs.rmSync(cacheRootPath, { recursive: true, force: true });
  const credentialRequests: string[] = [];
  const privateResolved = await registryModule.resolveRegistryPackage('gitnexus', {
    fetchImpl,
    registryUrl: `${registryUrl}?private=1`,
    credentialResolver: async (appId: string) => {
      credentialRequests.push(appId);
      return { token: sourceToken };
    },
  });
  assert(privateResolved.manifest.id === 'gitnexus', 'An authorized private package archive resolves.');
  assert(
    credentialRequests.length === 1 && credentialRequests[0] === 'gitnexus',
    'The signed authorization app id is what the credential is requested for.',
  );
  assert(
    seenAuthorization.get(privateArchiveUrl) === `Bearer ${sourceToken}`,
    'The signed archive host receives the source token.',
  );
  assert(
    seenAuthorization.get(privateCdnUrl) === null,
    'The redirect target never receives the source token.',
  );

  fs.rmSync(cacheRootPath, { recursive: true, force: true });
  await registryModule.resolveRegistryPackage('gitnexus', {
    fetchImpl,
    registryUrl: `${registryUrl}?private-unauthorized=1`,
    credentialResolver: async () => ({ token: 'wrong-token' }),
  })
    .then(() => { throw new Error('A rejected private package download was accepted.'); })
    .catch((error) => assert(error?.code === 'registry_package_unauthorized', `Unexpected unauthorized error ${error?.code}.`));

  fs.rmSync(cacheRootPath, { recursive: true, force: true });
  await registryModule.resolveRegistryPackage('gitnexus', {
    fetchImpl,
    registryUrl: `${registryUrl}?private-no-entitlement=1`,
    credentialResolver: async () => { throw new Error('Complete the Whop purchase before downloading this app.'); },
  })
    .then(() => { throw new Error('A private package downloaded without an entitlement.'); })
    .catch((error) => {
      assert(error?.code === 'registry_authorization_failed', `Unexpected authorization error ${error?.code}.`);
      assert(error?.unavailable !== true, 'An entitlement failure must not fall back to bundled content.');
      assert(!String(error?.message).includes(sourceToken), 'The authorization error must not leak a token.');
    });

  registry = validRegistry;
  fs.rmSync(cacheRootPath, { recursive: true, force: true });

  // Route flow: signed registry -> package download/cache -> real manifest ->
  // engine orchestration -> installed runtime discovery -> uninstall.
  globalThis.fetch = fetchImpl;
  const route = await import('../app/api/appstore/install/route');
  const { __setEngineBindingsForTest } = await import('../lib/appstore/engine/bindings');
  const commands: string[] = [];
  __setEngineBindingsForTest({
    run: async (command, args) => {
      commands.push(`${command} ${args.join(' ')}`);
      return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    },
    fetchSource: async () => { throw new Error('GitNexus declares no git sources.'); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
    health: { timeoutMs: 100, intervalMs: 1, sleep: async () => {} },
  });
  const request = (action: string) => new Request('http://127.0.0.1/api/appstore/install', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId: 'gitnexus', action }),
  });
  const status = () => new Request('http://127.0.0.1/api/appstore/install?productId=gitnexus');
  const genericStatus = () => new Request('http://127.0.0.1/api/appstore/install?productId=registry-probe');
  const registryWithProbe = sign({
    ...unsigned,
    packages: [
      ...unsigned.packages,
      { ...unsigned.packages[0]!, id: 'registry-probe' },
    ],
  });
  registry = registryWithProbe;
  const discovered = await route.GET(genericStatus());
  assert(discovered.status === 200, 'A new registry-only app is discoverable before its first install.');
  registry = validRegistry;
  const started = await route.POST(request('install'));
  assert(started.status === 200, `Registry install did not start (${started.status}): ${await started.text()}`);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const snapshot = await (await route.GET(status())).json();
    if (snapshot.state === 'error') throw new Error(`Registry install failed: ${snapshot.error}`);
    if (snapshot.state === 'success') break;
  }
  const { readAppInstallState } = await import('../lib/appstore/state');
  assert(readAppInstallState('gitnexus').status === 'installed', 'The registry package reaches installed state.');
  assert(readAppInstallState('gitnexus').packageTrust === 'registry', 'Install state records registry trust.');
  assert(
    readAppInstallState('gitnexus').packageArchiveSha256 === unsigned.packages[0]!.archive.sha256,
    'Install state records the signed archive digest.',
  );
  assert(commands.some((line) => line.includes(npmPin)), 'The registry manifest drives the pinned npm install.');
  const { enginePackageFor } = await import('../lib/appstore/package-source');
  const runtime = enginePackageFor('gitnexus');
  assert(runtime.handled && 'app' in runtime && runtime.app.trust === 'registry', 'Runtime discovery is disk-only after registry install.');

  const uninstall = await route.POST(request('uninstall'));
  assert(uninstall.status === 200, `Registry uninstall did not start (${uninstall.status}).`);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if ((await (await route.GET(status())).json()).state === 'success') break;
  }
  assert(readAppInstallState('gitnexus').status === 'absent', 'Registry uninstall removes the managed app root.');

  // An installed flag with no engine install behind it (installed under another
  // CORTEX_APPS_ROOT, or the root removed outside Cortex): the card shows
  // Installed, so Uninstall must clear the flag rather than answer "Unknown
  // or non-script product".
  const { loadSettings, saveSettings } = await import('../lib/settings');
  saveSettings({ ...loadSettings(), installedProducts: { ...loadSettings().installedProducts, 'registry-probe': true } });
  const orphanRequest = new Request('http://127.0.0.1/api/appstore/install', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId: 'registry-probe', action: 'uninstall' }),
  });
  const orphan = await route.POST(orphanRequest);
  assert(orphan.status === 200, `A stale installed flag must be uninstallable (${orphan.status}): ${await orphan.text()}`);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if ((await (await route.GET(genericStatus())).json()).state === 'success') break;
  }
  assert(loadSettings().installedProducts?.['registry-probe'] !== true, 'Uninstall clears a stale installed flag.');
  console.log('verify:appstore-registry OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
