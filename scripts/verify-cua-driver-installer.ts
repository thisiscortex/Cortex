#!/usr/bin/env -S npx tsx
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import * as tar from 'tar';

import { downloadVerifiedCuaDriverArtifact, CuaDriverDownloadError } from '../lib/cua-driver/download';
import { extractVerifiedCuaDriverArchive, CuaDriverArchiveError } from '../lib/cua-driver/archive';
import { validateCuaDriverRuntimeDescriptor } from '../lib/cua-driver/runtime-manifest';
import type { CuaDriverArtifact } from '../lib/cua-driver/runtime-manifest';
import { isCuaDriverInstalled } from '../lib/cua-driver/doctor';
import { cuaDriverProcessEnvironment, CuaDriverProcessError } from '../lib/cua-driver/process';
import { writeCuaDriverInstallReceipt, readCuaDriverInstallReceipt } from '../lib/cua-driver/install-receipt';
import { writeCuaDriverActivePin, clearCuaDriverActivePin, beginCuaDriverOperation, finishCuaDriverOperation, CuaDriverOperationError } from '../lib/cua-driver/install-state';
import { POST as postCuaDriverRoute } from '../app/api/computer-use/driver/route';

// Local-fixture verification of Stage A's security-critical primitives (no
// network): verified download, bounded/symlink-safe archive extraction,
// HMAC receipt forgery rejection, and installed-ness state transitions.
// Full end-to-end install against the real trycua/cua darwin-arm64 release
// artifact (download -> extract -> codesign verify -> quarantine clear ->
// probe -> activate) was run manually against this repo's committed
// addons/cua-driver/runtime-descriptor.json and is not repeated here to keep
// this script network-free and deterministic.

let failures = 0;
function check(label: string, condition: boolean): void {
  if (condition) {
    console.log(`ok - ${label}`);
  } else {
    failures += 1;
    console.error(`NOT OK - ${label}`);
  }
}

async function expectRejected(label: string, fn: () => Promise<unknown>, expectedCode?: string): Promise<void> {
  try {
    await fn();
    failures += 1;
    console.error(`NOT OK - ${label} (did not throw)`);
  } catch (error) {
    const code = error instanceof CuaDriverDownloadError || error instanceof CuaDriverArchiveError
      ? error.code
      : 'unknown';
    if (expectedCode && code !== expectedCode) {
      failures += 1;
      console.error(`NOT OK - ${label} (threw ${code}, expected ${expectedCode})`);
    } else {
      console.log(`ok - ${label} (rejected: ${code})`);
    }
  }
}

const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-driver-verify-'));
process.on('exit', () => { try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

function buildFixtureTarGz(options: { withSymlink?: boolean; extraFiles?: number } = {}): { path: string; bytes: number; sha256: string; uncompressed: number } {
  const buildDir = fs.mkdtempSync(path.join(workRoot, 'fixture-src-'));
  const topDir = path.join(buildDir, 'fixture-driver-1.0.0');
  fs.mkdirSync(topDir, { recursive: true });
  fs.writeFileSync(path.join(topDir, 'cua-driver'), 'fake driver binary bytes\n');
  let uncompressed = fs.statSync(path.join(topDir, 'cua-driver')).size;
  for (let i = 0; i < (options.extraFiles || 0); i += 1) {
    const name = `extra-${i}.txt`;
    fs.writeFileSync(path.join(topDir, name), `filler ${i}\n`);
    uncompressed += fs.statSync(path.join(topDir, name)).size;
  }
  if (options.withSymlink) {
    if (process.platform === 'win32') fs.writeFileSync(path.join(topDir, 'cua-driver-link'), 'placeholder');
    else fs.symlinkSync('cua-driver', path.join(topDir, 'cua-driver-link'));
  }
  const archivePath = path.join(buildDir, 'fixture.tar.gz');
  const rawArchivePath = options.withSymlink && process.platform === 'win32'
    ? path.join(buildDir, 'fixture.tar')
    : archivePath;
  tar.create(
    { gzip: rawArchivePath === archivePath, file: rawArchivePath, cwd: buildDir, sync: true, portable: true },
    ['fixture-driver-1.0.0'],
  );
  if (rawArchivePath !== archivePath) {
    let bytes = fs.readFileSync(rawArchivePath);
    let rewritten = false;
    for (let offset = 0; offset + 512 <= bytes.length; offset += 512) {
      const name = bytes.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/, '');
      if (!name.endsWith('/cua-driver-link')) continue;
      bytes.fill(0, offset + 124, offset + 136);
      Buffer.from('00000000000\0').copy(bytes, offset + 124);
      bytes[offset + 156] = '2'.charCodeAt(0);
      bytes.fill(0, offset + 157, offset + 257);
      Buffer.from('cua-driver').copy(bytes, offset + 157);
      bytes.fill(0x20, offset + 148, offset + 156);
      let checksum = 0;
      for (let index = offset; index < offset + 512; index += 1) checksum += bytes[index];
      Buffer.from(`${checksum.toString(8).padStart(6, '0')}\0 `).copy(bytes, offset + 148);
      bytes = Buffer.concat([bytes.subarray(0, offset + 512), bytes.subarray(offset + 1024)]);
      rewritten = true;
      break;
    }
    if (!rewritten) throw new Error('Could not find the synthetic symlink tar member');
    fs.writeFileSync(archivePath, gzipSync(bytes));
  }
  const bytes = fs.readFileSync(archivePath);
  return {
    path: archivePath,
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    uncompressed,
  };
}

function startFixtureServer(archivePath: string): Promise<{ url: string; close: () => Promise<void>; isListening: () => boolean }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/redirect-away') {
        res.writeHead(302, { Location: 'https://evil.example.com/payload.tar.gz' });
        res.end();
        return;
      }
      if (req.url === '/wrong-length') {
        res.writeHead(200, { 'Content-Length': '999999' });
        fs.createReadStream(archivePath).pipe(res);
        return;
      }
      res.writeHead(200);
      fs.createReadStream(archivePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      // The fixture must never keep the verifier alive after all assertions.
      // An explicit close below remains authoritative; unref is a second guard
      // against an idle keep-alive socket retaining the Bun process.
      server.unref();
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((res, reject) => {
          server.close((error) => {
            if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
            else res();
          });
          server.closeIdleConnections?.();
          server.closeAllConnections?.();
        }),
        isListening: () => server.listening,
      });
    });
  });
}

function artifactFor(url: string, fixture: { bytes: number; sha256: string; uncompressed: number }, overrides: Partial<CuaDriverArtifact> = {}): CuaDriverArtifact {
  return {
    id: 'fixture-driver',
    url,
    allowedRedirectHosts: [],
    bytes: fixture.bytes,
    sha256: fixture.sha256,
    archiveFormat: 'tar.gz',
    installRelativePath: 'driver',
    archivePolicy: {
      stripComponents: 1,
      maxEntries: 16,
      expectedUncompressedBytes: fixture.uncompressed,
      maxUncompressedBytes: fixture.uncompressed + 4096,
      allowedSymlinks: [],
    },
    ...overrides,
  };
}

async function main(): Promise<void> {
  // --- Route schema: exactly one allowlisted action field ---
  const extraFieldResponse = await postCuaDriverRoute(new Request('http://localhost/api/computer-use/driver', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'install', url: 'https://attacker.invalid/driver' }),
  }));
  check('route rejects renderer-supplied artifact authority', extraFieldResponse.status === 400);
  const unknownActionResponse = await postCuaDriverRoute(new Request('http://localhost/api/computer-use/driver', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'run-command' }),
  }));
  check('route rejects an unknown lifecycle action', unknownActionResponse.status === 400);

  // --- Process environment: explicit allowlist, no provider/Cortex secrets ---
  const previousOpenAiKey = process.env.OPENAI_API_KEY;
  const previousCortexToken = process.env.CORTEX_INTERNAL_TOKEN;
  process.env.OPENAI_API_KEY = 'must-not-leak';
  process.env.CORTEX_INTERNAL_TOKEN = 'must-not-leak';
  const sanitizedEnvironment = cuaDriverProcessEnvironment({ PATH: '/usr/bin:/bin' });
  check('probe environment retains only allowlisted host variables', sanitizedEnvironment.PATH === '/usr/bin:/bin');
  check('probe environment strips provider and Cortex credentials', !('OPENAI_API_KEY' in sanitizedEnvironment) && !('CORTEX_INTERNAL_TOKEN' in sanitizedEnvironment));
  let forbiddenEnvironmentRejected = false;
  try {
    cuaDriverProcessEnvironment({ OPENAI_API_KEY: 'nope' });
  } catch (error) {
    forbiddenEnvironmentRejected = error instanceof CuaDriverProcessError && error.code === 'invalid_environment';
  }
  check('probe environment rejects attempts to add a forbidden key', forbiddenEnvironmentRejected);
  if (previousOpenAiKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousOpenAiKey;
  if (previousCortexToken === undefined) delete process.env.CORTEX_INTERNAL_TOKEN; else process.env.CORTEX_INTERNAL_TOKEN = previousCortexToken;

  // --- Descriptor validation against the real, committed descriptor ---
  const realDescriptorPath = path.join(process.cwd(), 'addons', 'cua-driver', 'runtime-descriptor.json');
  const realDescriptorJson = JSON.parse(fs.readFileSync(realDescriptorPath, 'utf8'));
  const realDescriptor = validateCuaDriverRuntimeDescriptor(realDescriptorJson);
  const ACTIVE_TARGET_IDS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'] as const;
  const sdkPin = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).dependencies['@trycua/cua-driver'];
  check('SDK and runtime use the same exact pin', sdkPin === '0.76.8' && realDescriptor.productVersion === sdkPin
    && realDescriptor.descriptorId === `cua-driver-${sdkPin}-r${realDescriptor.runtimeRevision}`);
  check('every runtime URL pins the SDK release', ACTIVE_TARGET_IDS.every((id) => {
    const target = realDescriptor.targets[id];
    return target?.status === 'active' && target.artifact.url.includes(`/cua-driver-rs-v${sdkPin}/cua-driver-rs-${sdkPin}-`);
  }));
  check('descriptor declares every supported target active', ACTIVE_TARGET_IDS.every((id) => realDescriptor.targets[id]?.status === 'active'));
  check('every active target uses an immutable prebuilt artifact', ACTIVE_TARGET_IDS.every((id) => realDescriptor.targets[id]?.status === 'active' && realDescriptor.targets[id].sourceKind === 'prebuilt'));
  // Archive format is what routes an artifact to the tar.gz or zip lane, so it
  // must match the pinned URL rather than merely being present.
  check('each target\'s declared archive format matches its pinned artifact URL', ACTIVE_TARGET_IDS.every((id) => {
    const target = realDescriptor.targets[id];
    if (target?.status !== 'active') return false;
    const expected = target.artifact.url.endsWith('.zip') ? 'zip' : 'tar.gz';
    return target.artifact.archiveFormat === expected;
  }));
  check('the win32 targets ship zip artifacts and need no driver-host identity', (['win32-x64', 'win32-arm64'] as const).every((id) => {
    const target = realDescriptor.targets[id];
    return target?.status === 'active' && target.artifact.archiveFormat === 'zip' && target.driverHost === null;
  }));

  // --- Download: verified success against a local fixture ---
  const fixture = buildFixtureTarGz();
  const server = await startFixtureServer(fixture.path);
  const downloadsRoot = fs.mkdtempSync(path.join(workRoot, 'downloads-'));
  const goodArtifact = artifactFor(`${server.url}/fixture.tar.gz`, fixture);
  const downloaded = await downloadVerifiedCuaDriverArtifact(goodArtifact, { downloadsRoot });
  check('verified download succeeds against a matching local fixture', downloaded.sha256 === fixture.sha256 && !downloaded.cached);
  const downloadedAgain = await downloadVerifiedCuaDriverArtifact(goodArtifact, { downloadsRoot });
  check('second download reuses the verified cache', downloadedAgain.cached === true);

  await expectRejected(
    'download refuses a sha256 mismatch',
    () => downloadVerifiedCuaDriverArtifact(
      artifactFor(`${server.url}/fixture.tar.gz`, fixture, { id: 'sha-mismatch', sha256: '0'.repeat(64) }),
      { downloadsRoot },
    ),
    'download_hash_mismatch',
  );
  await expectRejected(
    'download refuses an off-allowlist redirect',
    () => downloadVerifiedCuaDriverArtifact(
      artifactFor(`${server.url}/redirect-away`, fixture, { id: 'redirect-test' }),
      { downloadsRoot },
    ),
    'download_redirect_rejected',
  );
  await expectRejected(
    'download refuses a content-length mismatch',
    () => downloadVerifiedCuaDriverArtifact(
      artifactFor(`${server.url}/wrong-length`, fixture, { id: 'length-mismatch' }),
      { downloadsRoot },
    ),
    'download_size_mismatch',
  );
  await server.close();
  check('fixture HTTP server releases its listener', server.isListening() === false);

  // --- Archive: extraction success + policy rejections ---
  const extractRoot = fs.mkdtempSync(path.join(workRoot, 'extract-'));
  const goodDest = path.join(extractRoot, 'good');
  fs.mkdirSync(goodDest, { recursive: true });
  const inspection = await extractVerifiedCuaDriverArchive({
    artifact: goodArtifact,
    archivePath: fixture.path,
    stagingRoot: extractRoot,
    destination: goodDest,
  });
  check('archive extraction succeeds for a compliant fixture', inspection.archiveSha256 === fixture.sha256);
  check('extracted files land at destination root (stripComponents applied)', fs.existsSync(path.join(goodDest, 'cua-driver')));

  const memberLimitFixture = buildFixtureTarGz({ extraFiles: 10 });
  const memberLimitDest = path.join(extractRoot, 'member-limit');
  fs.mkdirSync(memberLimitDest, { recursive: true });
  await expectRejected(
    'archive refuses exceeding maxEntries',
    () => extractVerifiedCuaDriverArchive({
      artifact: artifactFor('unused://', memberLimitFixture, { archivePolicy: { stripComponents: 1, maxEntries: 3, expectedUncompressedBytes: memberLimitFixture.uncompressed, maxUncompressedBytes: memberLimitFixture.uncompressed + 4096, allowedSymlinks: [] } }),
      archivePath: memberLimitFixture.path,
      stagingRoot: extractRoot,
      destination: memberLimitDest,
    }),
    'archive_member_limit',
  );

  // The symlink cases need a fixture containing a real symlink, and creating
  // one on Windows requires Developer Mode or an elevated process -- an
  // ordinary run gets EPERM while building the fixture, before any product
  // code is reached. Skipping keeps the rest of the suite runnable there.
  // Nothing is lost in coverage terms: only the tar.gz targets (darwin, linux)
  // can contain symlinks at all, and the win32 zip path refuses every symlink
  // unconditionally, which scripts/verify-cua-driver-zip.ts asserts directly.
  const canCreateSymlinks = (() => {
    if (process.platform !== 'win32') return true;
    const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-symlink-probe-'));
    try {
      fs.symlinkSync('target', path.join(probe, 'link'));
      return true;
    } catch {
      return false;
    } finally {
      fs.rmSync(probe, { recursive: true, force: true });
    }
  })();

  if (!canCreateSymlinks) {
    console.log('skip - archive symlink allowlist cases (this Windows session cannot create symlinks)');
  } else {
    const symlinkFixture = buildFixtureTarGz({ withSymlink: true });
    const symlinkDest = path.join(extractRoot, 'symlink-unapproved');
    fs.mkdirSync(symlinkDest, { recursive: true });
    await expectRejected(
      'archive refuses a symlink not in the allowlist',
      () => extractVerifiedCuaDriverArchive({
        artifact: artifactFor('unused://', symlinkFixture),
        archivePath: symlinkFixture.path,
        stagingRoot: extractRoot,
        destination: symlinkDest,
      }),
      'archive_symlink_unapproved',
    );
    const symlinkDest2 = path.join(extractRoot, 'symlink-approved');
    fs.mkdirSync(symlinkDest2, { recursive: true });
    const approvedSymlinkArtifact = artifactFor('unused://', symlinkFixture, {
      archivePolicy: {
        stripComponents: 1,
        maxEntries: 16,
        expectedUncompressedBytes: symlinkFixture.uncompressed,
        maxUncompressedBytes: symlinkFixture.uncompressed + 4096,
        allowedSymlinks: [{ path: 'fixture-driver-1.0.0/cua-driver-link', target: 'cua-driver' }],
      },
    });
    const symlinkInspection = await extractVerifiedCuaDriverArchive({
      artifact: approvedSymlinkArtifact,
      archivePath: symlinkFixture.path,
      stagingRoot: extractRoot,
      destination: symlinkDest2,
    });
    check('archive accepts a symlink that is explicitly allowlisted', symlinkInspection.archiveSha256 === symlinkFixture.sha256);
  }

  // --- Receipt: HMAC forgery rejection + isCuaDriverInstalled transitions ---
  const stateRoot = fs.mkdtempSync(path.join(workRoot, 'state-'));
  process.env.CORTEX_DATA_DIR = path.join(stateRoot, 'cortex-data');
  process.env.CORTEX_CUA_DRIVER_ROOT = path.join(stateRoot, 'cua-driver-root');
  // Re-import path-dependent modules is not possible after module init has
  // already captured lib/paths.ts constants in this process, so this section
  // instead exercises the pure receipt/state logic against those same fixed
  // module-level paths using a temporary HOME override is not viable either;
  // rerun this block via a forked child process bound to fresh env instead.
  const childScript = path.join(workRoot, 'child-state-check.mjs');
  fs.writeFileSync(childScript, `
    import { isCuaDriverInstalled } from ${JSON.stringify(path.join(process.cwd(), 'lib/cua-driver/doctor.ts'))};
    import { writeCuaDriverInstallReceipt, readCuaDriverInstallReceipt } from ${JSON.stringify(path.join(process.cwd(), 'lib/cua-driver/install-receipt.ts'))};
    import { writeCuaDriverActivePin, clearCuaDriverActivePin } from ${JSON.stringify(path.join(process.cwd(), 'lib/cua-driver/install-state.ts'))};
    import { validateCuaDriverRuntimeDescriptor, cuaDriverTargetId } from ${JSON.stringify(path.join(process.cwd(), 'lib/cua-driver/runtime-manifest.ts'))};
    import fs from 'node:fs';
    import path from 'node:path';

    const descriptor = validateCuaDriverRuntimeDescriptor(JSON.parse(fs.readFileSync(${JSON.stringify(realDescriptorPath)}, 'utf8')));
    const results = {};

    results.installedBeforeAnything = isCuaDriverInstalled(descriptor);

    const installRoot = path.join(process.env.CORTEX_CUA_DRIVER_ROOT, 'installs', descriptor.descriptorId);
    // The receipt and pin below have to name *this* machine's target, because
    // isCuaDriverInstalled() resolves the current one and compares. Hardcoding
    // a target id made every assertion here vacuously false off that platform.
    const targetId = cuaDriverTargetId();
    const target = descriptor.targets[targetId];
    for (const relative of target.expectedInstalledPaths) {
      const abs = path.join(installRoot, ...relative.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, 'stub');
    }

    writeCuaDriverInstallReceipt({
      schemaVersion: 1,
      product: 'cua-driver',
      descriptorId: descriptor.descriptorId,
      productVersion: descriptor.productVersion,
      runtimeRevision: descriptor.runtimeRevision,
      targetId,
      artifactSha256: target.artifact.sha256,
      installRoot,
      driverHost: target.driverHost,
      installedAt: new Date().toISOString(),
    });
    writeCuaDriverActivePin({
      schemaVersion: 1,
      descriptorId: descriptor.descriptorId,
      targetId,
      installRoot,
      activatedAt: new Date().toISOString(),
    });
    results.installedAfterReceiptAndPin = isCuaDriverInstalled(descriptor);

    const firstExpected = path.join(installRoot, ...target.expectedInstalledPaths[0].split('/'));
    const hardlinkAlias = firstExpected + '.alias';
    fs.linkSync(firstExpected, hardlinkAlias);
    results.hardlinkedExpectedFileRejected = !isCuaDriverInstalled(descriptor);
    fs.rmSync(hardlinkAlias);
    results.installedAfterHardlinkRemoved = isCuaDriverInstalled(descriptor);

    // Creating a symlink needs Developer Mode or elevation on Windows; report
    // whether it was possible so the parent knows to skip these two assertions
    // rather than reading an untested value as a pass.
    results.symlinkSupported = true;
    try {
      const originalExpected = firstExpected + '.original';
      fs.renameSync(firstExpected, originalExpected);
      try {
        fs.symlinkSync(path.basename(originalExpected), firstExpected);
      } catch (error) {
        fs.renameSync(originalExpected, firstExpected);
        throw error;
      }
      results.symlinkedExpectedFileRejected = !isCuaDriverInstalled(descriptor);
      fs.rmSync(firstExpected);
      fs.renameSync(originalExpected, firstExpected);
      results.installedAfterSymlinkRemoved = isCuaDriverInstalled(descriptor);
    } catch {
      results.symlinkSupported = false;
    }

    // Forge the receipt's authTag and confirm it is rejected.
    const receiptPath = path.join(process.env.CORTEX_CUA_DRIVER_ROOT, 'receipts', descriptor.descriptorId + '.json');
    const raw = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    raw.authTag = '0'.repeat(64);
    fs.writeFileSync(receiptPath, JSON.stringify(raw));
    results.forgedReceiptRejected = readCuaDriverInstallReceipt(descriptor.descriptorId) === null;
    results.installedAfterForgery = isCuaDriverInstalled(descriptor);

    clearCuaDriverActivePin();
    fs.writeFileSync(receiptPath, JSON.stringify(raw)); // still forged; pin cleared anyway
    results.installedAfterPinCleared = isCuaDriverInstalled(descriptor);

    process.stdout.write(JSON.stringify(results));
  `);
  // Run the child on the same runtime as this script rather than through
  // `npx tsx`. These child scripts are .mjs files importing .ts modules, which
  // the parent runtime (bun, per this repo's verify scripts) handles natively;
  // tsx's ESM loader additionally rejects a bare `C:\...` child path on
  // Windows, where it demands a file:// URL.
  const childOutput = execFileSync(process.execPath, [childScript], {
    env: { ...process.env },
    encoding: 'utf8',
  });
  const childResults = JSON.parse(childOutput.trim().split('\n').pop() || '{}');
  check('not installed before receipt/pin exist', childResults.installedBeforeAnything === false);
  check('installed becomes true once receipt + pin + expected files agree', childResults.installedAfterReceiptAndPin === true);
  check('installed-ness rejects a hardlinked expected file', childResults.hardlinkedExpectedFileRejected === true);
  check('installed-ness recovers after the hardlink alias is removed', childResults.installedAfterHardlinkRemoved === true);
  if (childResults.symlinkSupported === false) {
    console.log('skip - installed-ness symlink cases (this session cannot create symlinks)');
  } else {
    check('installed-ness rejects a symlinked expected file', childResults.symlinkedExpectedFileRejected === true);
    check('installed-ness recovers after the regular file is restored', childResults.installedAfterSymlinkRemoved === true);
  }
  check('forged receipt (tampered authTag) is rejected by HMAC verification', childResults.forgedReceiptRejected === true);
  check('installed-ness flips false once the receipt is forged', childResults.installedAfterForgery === false);
  check('installed-ness stays false after the active pin is cleared', childResults.installedAfterPinCleared === false);

  // --- Mutation lock: concurrent operation rejected ---
  const lockRoot = fs.mkdtempSync(path.join(workRoot, 'lock-'));
  const lockChildScript = path.join(workRoot, 'child-lock-check.mjs');
  fs.writeFileSync(lockChildScript, `
    import fs from 'node:fs';
    import { spawnSync } from 'node:child_process';
    import { beginCuaDriverOperation, finishCuaDriverOperation, recoverInterruptedCuaOperation, CuaDriverOperationError } from ${JSON.stringify(path.join(process.cwd(), 'lib/cua-driver/install-state.ts'))};
    const first = beginCuaDriverOperation('install');
    let secondRejected = false;
    try {
      beginCuaDriverOperation('install');
    } catch (e) {
      secondRejected = e instanceof CuaDriverOperationError && e.code === 'operation_in_progress';
    }
    finishCuaDriverOperation(first.operationId, { outcome: 'complete', safeMessage: 'done' });
    const repair = beginCuaDriverOperation('repair');
    const file = process.env.CORTEX_CUA_DRIVER_ROOT + '/mutation.lock';
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
    fs.writeFileSync(file, JSON.stringify({ ...lock, pid: dead, operationId: first.operationId }));
    const keptMismatch = !recoverInterruptedCuaOperation().terminal && fs.existsSync(file);
    fs.writeFileSync(file, JSON.stringify({ ...lock, pid: dead }));
    const recovered = recoverInterruptedCuaOperation();
    const interrupted = recovered.operationId === repair.operationId && recovered.terminal
      && recovered.safeErrorCode === 'operation_interrupted' && !fs.existsSync(file);
    process.stdout.write(JSON.stringify({ secondRejected, keptMismatch, interrupted }));
  `);
  const lockOutput = execFileSync(process.execPath, [lockChildScript], {
    env: { ...process.env, CORTEX_DATA_DIR: path.join(lockRoot, 'cortex-data'), CORTEX_CUA_DRIVER_ROOT: path.join(lockRoot, 'cua-driver-root') },
    encoding: 'utf8',
  });
  const lockResults = JSON.parse(lockOutput.trim().split('\n').pop() || '{}');
  check('a mismatched lock is preserved', lockResults.keptMismatch === true);
  check('an interrupted repair releases only its own lock', lockResults.interrupted === true);
  check('a second concurrent install is rejected, not queued', lockResults.secondRejected === true);

  console.log('');
  if (failures > 0) {
    console.error(`${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log('All cua-driver installer checks passed.');
  }
}

void main();
