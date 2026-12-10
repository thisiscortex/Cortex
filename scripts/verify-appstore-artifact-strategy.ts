import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import * as tar from 'tar';

/**
 * The artifact strategy: install a prebuilt download pinned by digest.
 *
 * Nothing here reaches the network. The archive is BUILT by this script, so its
 * sha256 and byte count are known exactly, and it is served back through the
 * `fetchArtifact` binding — the seam that exists precisely so an artifact
 * install can be tested without downloading real bytes. What is real is
 * everything the strategy decides: verification, extraction under policy, the
 * staging-before-promotion ordering, and a managed service started from a file
 * that only exists because the archive was unpacked.
 *
 * The negative cases carry most of the value. A digest that does not match, an
 * archive that does not contain what the app claimed, a redirect out of the
 * allowlist, and a platform the app does not ship for must each fail with a
 * distinct code — and the third of those must leave `current/` untouched,
 * because a half-installed product that looks installed is the failure this
 * ordering exists to prevent.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FIXTURE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-artifact');

const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxart-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(run: () => Promise<unknown>, code: string, message: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${message} Expected code "${code}", got "${actual}" (${(error as Error).message}).`);
    return;
  }
  throw new Error(`${message} It resolved instead of failing with "${code}".`);
}

const SERVER = `
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  // The secret's LENGTH, never its value: proof the engine's environment
  // reached the process without putting a secret in a test log.
  res.end(JSON.stringify({ ok: true, token: (process.env.PINNED_TOKEN || '').length }));
}).listen(port, '127.0.0.1');
`;

const ARTIFACT_URL = 'https://artifacts.invalid/pinned/server.tar.gz';

async function main(): Promise<void> {
  const engine = await import('../lib/appstore/engine');
  const { validateCortexAppManifest } = await import('../lib/appstore/manifest');
  const { appPaths } = await import('../lib/appstore/paths');
  const { loadSettings } = await import('../lib/settings');
  const {
    ARTIFACT_TARGET_IDS,
    currentArtifactTargetId,
    parseAppArtifactDescriptorBytes,
  } = await import('../lib/appstore/artifact-descriptor');

  // ---------------------------------------------------------------------------
  // Build the archive this "release" ships.
  // ---------------------------------------------------------------------------
  const stage = path.join(root, 'stage');
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(path.join(stage, 'server.mjs'), SERVER);
  const uncompressedBytes = fs.statSync(path.join(stage, 'server.mjs')).size;

  const archivePath = path.join(root, 'server.tar.gz');
  await tar.c({ cwd: stage, file: archivePath, gzip: true, portable: true, noMtime: true }, ['server.mjs']);
  const archive = fs.readFileSync(archivePath);
  const archiveSha256 = crypto.createHash('sha256').update(archive).digest('hex');

  const hostTargetId = currentArtifactTargetId();
  assert(hostTargetId, `This platform (${process.platform}-${process.arch}) has no artifact target id.`);
  const foreignTargetId = ARTIFACT_TARGET_IDS.find((id) => id !== hostTargetId)!;

  const artifactRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'server',
    kind: 'tar.gz',
    url: ARTIFACT_URL,
    allowedRedirectHosts: ['cdn.artifacts.invalid'],
    bytes: archive.length,
    sha256: archiveSha256,
    installRelativePath: 'runtime',
    archivePolicy: {
      stripComponents: 0,
      maxEntries: 8,
      expectedUncompressedBytes: uncompressedBytes,
      maxUncompressedBytes: 1024 * 1024,
      allowedSymlinks: [],
    },
    ...overrides,
  });

  const descriptorFor = (target: string, artifact: Record<string, unknown>, expected: string[]) => ({
    schemaVersion: 1,
    targets: { [target]: { artifacts: [artifact], expectedInstalledPaths: expected } },
  });

  // ---------------------------------------------------------------------------
  // Descriptor validation. Refused up front, with a code that names the reason.
  // ---------------------------------------------------------------------------
  const parseFails = (value: unknown, code: string, message: string): void => {
    try {
      parseAppArtifactDescriptorBytes(Buffer.from(JSON.stringify(value)));
    } catch (error) {
      const actual = (error as { code?: string }).code;
      assert(actual === code, `${message} Expected "${code}", got "${actual}".`);
      return;
    }
    throw new Error(`${message} It was accepted instead.`);
  };

  parseFails(
    descriptorFor(hostTargetId, artifactRecord({ url: 'http://artifacts.invalid/x.tar.gz' }), ['runtime/server.mjs']),
    'artifact_descriptor_insecure_url',
    'A plain-http artifact URL must be refused: there is no pin without a verified transport.',
  );
  parseFails(
    descriptorFor(hostTargetId, artifactRecord({ url: 'https://user:pw@artifacts.invalid/x.tar.gz' }), ['runtime/server.mjs']),
    'artifact_descriptor_insecure_url',
    'An artifact URL must not embed credentials.',
  );
  parseFails(
    descriptorFor(hostTargetId, artifactRecord({ installRelativePath: '../escape' }), ['runtime/server.mjs']),
    'artifact_descriptor_path_escape',
    'An artifact must not install outside the install directory.',
  );
  parseFails(
    descriptorFor(hostTargetId, artifactRecord({ installRelativePath: '/abs' }), ['runtime/server.mjs']),
    'artifact_descriptor_absolute_path',
    'An artifact must not install to an absolute path.',
  );
  parseFails(
    descriptorFor('mac-arm', artifactRecord(), ['runtime/server.mjs']),
    'artifact_descriptor_unknown_target',
    'An invented target id must be refused, not silently never matched.',
  );
  {
    const artifact = artifactRecord();
    delete (artifact as Record<string, unknown>).archivePolicy;
    parseFails(
      descriptorFor(hostTargetId, artifact, ['runtime/server.mjs']),
      'artifact_descriptor_policy_missing',
      'A tar.gz artifact with no archivePolicy has no bomb guard and must be refused.',
    );
  }
  parseFails(
    { schemaVersion: 1, targets: { [hostTargetId]: { artifacts: [artifactRecord()], expectedInstalledPaths: ['runtime/server.mjs'], extra: 1 } } },
    'artifact_descriptor_unknown_property',
    'An unknown property must be rejected rather than ignored.',
  );
  parseFails(
    JSON.parse('{"schemaVersion":1,"targets":{},"targets":{}}'),
    'artifact_descriptor_invalid',
    'An empty target map must be refused.',
  );
  {
    // JSON.parse keeps the LAST duplicate key, so a reviewed descriptor could
    // differ from the parsed one. Fed as raw bytes because an object literal
    // cannot express it.
    const duplicated = `{"schemaVersion":1,"schemaVersion":1,"targets":{"${hostTargetId}":{"artifacts":[],"expectedInstalledPaths":[]}}}`;
    try {
      parseAppArtifactDescriptorBytes(Buffer.from(duplicated));
      throw new Error('A descriptor with a duplicate key was accepted.');
    } catch (error) {
      assert((error as { code?: string }).code === 'json_duplicate_key', `A duplicate key must be refused. Got "${(error as { code?: string }).code}".`);
    }
  }

  // A manifest carrying another strategy's block is still refused.
  const rawManifest = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'cortex-app.json'), 'utf8'));
  const withCompose = structuredClone(rawManifest);
  withCompose.install.compose = { file: 'deploy/compose.yaml' };
  let refused = false;
  try { validateCortexAppManifest(withCompose); } catch (error) {
    refused = (error as { code?: string }).code === 'manifest_strategy_mismatch';
  }
  assert(refused, 'An artifact manifest must not be allowed to carry a compose block.');

  // ---------------------------------------------------------------------------
  // A package directory we can rewrite the descriptor in between runs.
  // ---------------------------------------------------------------------------
  const packageDir = path.join(root, 'package');
  fs.cpSync(FIXTURE_DIR, packageDir, { recursive: true });
  const writeDescriptor = (value: unknown): void => {
    fs.writeFileSync(path.join(packageDir, 'runtime-descriptor.json'), `${JSON.stringify(value, null, 2)}\n`);
  };
  const manifest = validateCortexAppManifest(rawManifest);
  assert(manifest.install.strategy === 'artifact', 'This fixture exercises the artifact strategy.');

  // ---------------------------------------------------------------------------
  // The fetch stub. Counted, so "no network" is asserted rather than assumed.
  // ---------------------------------------------------------------------------
  let requests: string[] = [];
  // `new Uint8Array(buffer)` rather than the Buffer itself: Node's Buffer is a
  // Uint8Array subclass at runtime but is not in lib.dom's BodyInit union, and
  // this file is typechecked with the app's DOM lib.
  const serve = (body: Buffer): Response => new Response(new Uint8Array(body), {
    status: 200,
    headers: { 'content-length': String(body.length) },
  });
  const fetchArtifact = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    requests.push(url);
    if (url === ARTIFACT_URL) return serve(archive);
    if (url === 'https://cdn.artifacts.invalid/ok.tar.gz') return serve(archive);
    if (url === 'https://artifacts.invalid/redirect-ok') {
      return new Response(null, { status: 302, headers: { location: 'https://cdn.artifacts.invalid/ok.tar.gz' } });
    }
    if (url === 'https://artifacts.invalid/redirect-evil') {
      return new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/ok.tar.gz' } });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  const bindings = () => ({
    run: async (command: string) => ({ code: 0, stdout: `${command} 99.0.0`, stderr: '' }),
    fetchSource: async () => { throw new Error('This fixture declares no sources.'); },
    fetchArtifact,
    health: { timeoutMs: 15_000, intervalMs: 200 },
  });

  const paths = appPaths('pinned');
  const install = () => engine.installApp({ manifest, packageDir, bindings: bindings() });

  // ---------------------------------------------------------------------------
  // Negative: a platform this app does not ship for.
  // ---------------------------------------------------------------------------
  writeDescriptor(descriptorFor(foreignTargetId, artifactRecord(), ['runtime/server.mjs']));
  await rejects(install, 'artifact_platform_unsupported', 'An app with no build for this host must refuse to install.');
  assert(requests.length === 0, 'An unsupported platform must be discovered before anything is downloaded.');

  // ---------------------------------------------------------------------------
  // Negative: the digest does not match what was served.
  // ---------------------------------------------------------------------------
  writeDescriptor(descriptorFor(hostTargetId, artifactRecord({ sha256: 'f'.repeat(64) }), ['runtime/server.mjs']));
  await rejects(install, 'artifact_download_failed', 'An artifact whose bytes do not match its digest must fail the install.');
  assert(!fs.existsSync(path.join(paths.current, 'runtime')), 'A failed download must not leave anything in the install.');

  // ---------------------------------------------------------------------------
  // Negative: a redirect out of the allowlist.
  // ---------------------------------------------------------------------------
  writeDescriptor(descriptorFor(hostTargetId, artifactRecord({ url: 'https://artifacts.invalid/redirect-evil' }), ['runtime/server.mjs']));
  await rejects(install, 'artifact_download_failed', 'A redirect outside the declared allowlist must fail the install.');

  // A redirect INSIDE the allowlist is followed — the allowlist is a policy,
  // not a blanket refusal, and a test that only proves the deny case would pass
  // against an implementation that refuses everything.
  requests = [];
  writeDescriptor(descriptorFor(hostTargetId, artifactRecord({ url: 'https://artifacts.invalid/redirect-ok' }), ['runtime/server.mjs']));
  const redirected = await install();
  assert(redirected.status === 'installed', 'A redirect to an allowlisted host must be followed.');
  assert(
    requests.includes('https://cdn.artifacts.invalid/ok.tar.gz'),
    `The redirect target must actually be fetched. Saw: ${requests.join(', ')}`,
  );
  await engine.uninstallApp(manifest, { run: async () => ({ code: 0, stdout: '', stderr: '' }), fetchSource: async () => {} });

  // ---------------------------------------------------------------------------
  // Negative: the archive verified, but did not contain what the app claimed.
  // ---------------------------------------------------------------------------
  writeDescriptor(descriptorFor(hostTargetId, artifactRecord(), ['runtime/server.mjs', 'runtime/missing-tool']));
  await rejects(install, 'artifact_missing_installed_path', 'An archive that does not produce what the app declared must fail.');
  assert(
    !fs.existsSync(path.join(paths.current, 'runtime')),
    'expectedInstalledPaths is checked in STAGING: a target that fails it must never be promoted into the install.',
  );

  // ---------------------------------------------------------------------------
  // The real install.
  // ---------------------------------------------------------------------------
  // From a cold cache, so "exactly one request" means something. The previous
  // negative case downloaded and verified these same bytes before failing its
  // expectedInstalledPaths check, and that cache entry is deliberately kept —
  // a repair after a failure should not re-download gigabytes. Caching is
  // asserted on its own terms right after the install.
  fs.rmSync(path.join(paths.root, 'downloads'), { recursive: true, force: true });
  requests = [];
  writeDescriptor(descriptorFor(hostTargetId, artifactRecord(), ['runtime/server.mjs']));

  const progress: string[] = [];
  const state = await engine.installApp({
    manifest,
    packageDir,
    bindings: bindings(),
    onProgress: (event) => { progress.push(event.phase); },
  });

  assert(state.status === 'installed', `The artifact install must finish, got ${state.status}.`);
  assert(state.strategy === 'artifact', `The recorded strategy must be artifact, got ${state.strategy}.`);
  assert(loadSettings().installedProducts.pinned === true, 'A finished install must set the installed flag.');
  assert(requests.length === 1 && requests[0] === ARTIFACT_URL, `Exactly the pinned URL is fetched. Saw: ${requests.join(', ')}`);
  assert(
    progress.some((phase) => phase.startsWith('Downloading server')) && progress.some((phase) => phase.startsWith('Unpacking server')),
    `Byte-level progress must reach the caller. Saw: ${[...new Set(progress)].join(' | ')}`,
  );

  // The extracted tree, and only the extracted tree.
  const installed = path.join(paths.current, 'runtime', 'server.mjs');
  assert(fs.existsSync(installed), 'The archive must unpack to the declared installRelativePath.');
  assert(fs.readFileSync(installed, 'utf8') === SERVER, 'The unpacked file must be the bytes that were pinned.');
  assert(fs.existsSync(path.join(paths.current, 'cortex-app.json')), 'Promotion must merge into the staged package, not replace it.');
  assert(!fs.existsSync(path.join(paths.root, 'staging')), 'Staging is per-install and must not survive it.');
  // The install is the only copy: a finished install deletes the archive it
  // consumed (a failed one keeps it, asserted above). See verify:archive-cleanup.
  const leftover = fs.existsSync(path.join(paths.root, 'downloads'))
    ? fs.readdirSync(path.join(paths.root, 'downloads')) : [];
  assert(leftover.length === 0, `A finished install must not keep its download. Saw: ${leftover.join(', ')}`);

  // A repair after a successful install downloads again, exactly once.
  requests = [];
  const repaired = await install();
  assert(repaired.status === 'installed', 'A repair must succeed.');
  assert(requests.length === 1 && requests[0] === ARTIFACT_URL, `A repair re-downloads the pinned artifact once. Saw: ${requests.join(', ')}`);

  // ---------------------------------------------------------------------------
  // The service really runs, out of the extracted tree.
  // ---------------------------------------------------------------------------
  const port = repaired.ports.pinned;
  assert(typeof port === 'number' && port >= 5540 && port <= 5550, `A port from the range is recorded. Saw: ${port}`);
  assert(engine.serviceRunning('pinned', 'pinned'), 'The engine must be supervising a live process.');
  const pid = engine.servicePid('pinned', 'pinned')!;

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert(health.status === 200, `The started service answers. Saw HTTP ${health.status}.`);
  const body = await health.json() as { token: number };
  assert(body.token === 64, `The engine's environment reaches the process. Saw token length ${body.token}.`);

  // ---------------------------------------------------------------------------
  // Uninstall reclaims the download cache too.
  // ---------------------------------------------------------------------------
  await engine.uninstallApp(manifest, { run: async () => ({ code: 0, stdout: '', stderr: '' }), fetchSource: async () => {} });
  assert(!engine.serviceRunning('pinned', 'pinned'), 'Uninstall must stop the service.');
  if (process.platform !== 'win32') {
    const psState = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
    assert(psState === '' || psState.startsWith('Z'), `Process ${pid} survived the uninstall (ps state "${psState}").`);
  }
  assert(!fs.existsSync(paths.root), 'Uninstall must remove the app root, cached downloads included.');
  assert(!('pinned' in loadSettings().installedProducts), 'Uninstall must clear the installed flag.');

  console.log('verify:appstore-artifact-strategy OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // The host bridge is not unref'd — a real Cortex process is expected to keep
    // serving it — so a failed assertion would otherwise hang after printing.
    try {
      const { stopService } = await import('../lib/appstore/engine/process-supervisor');
      await stopService('pinned', 'pinned');
    } catch { /* nothing was started */ }
    try {
      const { closeAppHostBridge } = await import('../lib/appstore/runtime-manager');
      await closeAppHostBridge('pinned');
    } catch { /* no bridge was opened */ }
    fs.rmSync(root, { recursive: true, force: true });
  });
