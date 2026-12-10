import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatAppSize } from '../components/appstore/formatAppSize';
import {
  appFolderSizeSnapshot,
  cachedAppFolderSizeBytes,
  resetAppSizeCacheRuntimeForTests,
  scanAppFolderSizeBytes,
} from '../lib/appstore/app-size';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-app-size-'));
const appRoot = path.join(fixture, 'appstore', 'fixture-app');
const cacheFile = path.join(fixture, 'appstore', '.app-size-cache.json');
// NTFS does not guarantee that ftruncate creates a sparse file, so a multi-GB
// fixture can consume the physical volume. Formatting still covers GB/TB/PB;
// the scanner only needs a non-trivial regular file on Windows.
const largeSparseBytes = process.platform === 'win32' ? 64 * 1024 ** 2 : 6.5 * 1024 ** 3;
const formattedLargeBytes = 6.5 * 1024 ** 3;

async function waitForBackgroundSize(installStateUpdatedAt: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const snapshot = await appFolderSizeSnapshot('fixture-app', appRoot, installStateUpdatedAt, {
      cacheFile,
      mode: 'poll',
    });
    if (!snapshot.refreshing) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for the app-size background refresh.');
}

try {
  fs.mkdirSync(path.join(appRoot, 'current', 'nested'), { recursive: true });
  fs.mkdirSync(path.join(appRoot, 'data'), { recursive: true });
  let expected = 0;
  for (let index = 0; index < 240; index += 1) {
    const bytes = Buffer.alloc((index % 31) + 1, index);
    const target = path.join(appRoot, index % 2 === 0 ? 'current' : 'current/nested', `${index}.bin`);
    fs.writeFileSync(target, bytes);
    expected += bytes.length;
  }
  fs.writeFileSync(path.join(appRoot, 'data', 'state.bin'), Buffer.alloc(4096));
  expected += 4096;
  const largeFile = fs.openSync(path.join(appRoot, 'data', 'large-sparse.bin'), 'w');
  try {
    fs.ftruncateSync(largeFile, largeSparseBytes);
  } finally {
    fs.closeSync(largeFile);
  }
  expected += largeSparseBytes;
  const outside = path.join(fixture, 'outside.bin');
  fs.writeFileSync(outside, Buffer.alloc(8192));
  try {
    fs.symlinkSync(outside, path.join(appRoot, 'data', 'outside-link'));
    const outsideDirectory = path.join(fixture, 'outside-directory');
    fs.mkdirSync(outsideDirectory);
    fs.writeFileSync(path.join(outsideDirectory, 'outside-large.bin'), Buffer.alloc(16384));
    fs.symlinkSync(outsideDirectory, path.join(appRoot, 'data', 'outside-directory-link'), 'dir');
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    // Windows can forbid symlink creation without Developer Mode. The same
    // fixture still covers all size/cache behavior there; macOS/Linux cover
    // the explicit symlink exclusion.
  }

  assert.equal(await scanAppFolderSizeBytes(appRoot), expected, 'scan sums regular files and skips symlinks');
  assert.equal(formatAppSize(formattedLargeBytes, 'en-US'), '6.5 GB', 'large app sizes remain visible in GB');
  assert.equal(formatAppSize(3.25 * 1024 ** 4, 'en-US'), '3.3 TB', 'terabyte app sizes remain visible');
  assert.equal(formatAppSize(2 * 1024 ** 5, 'en-US'), '2 PB', 'petabyte totals do not overflow the formatter');
  assert.equal(formatAppSize(Number.MAX_SAFE_INTEGER, 'en-US'), '8 PB', 'the largest exact JSON integer remains visible');
  assert.equal(formatAppSize(Number.MAX_SAFE_INTEGER + 1, 'en-US'), '—', 'unsafe totals are never presented as exact');

  const cold = await appFolderSizeSnapshot('fixture-app', appRoot, 'receipt-1', {
    cacheFile,
    mode: 'background-refresh',
  });
  assert.deepEqual(cold, { sizeBytes: null, refreshing: true }, 'cold open returns without waiting for the scan');
  const first = await waitForBackgroundSize('receipt-1');
  assert.deepEqual(first, { sizeBytes: expected, refreshing: false }, 'the poll observes the completed background scan');
  assert.ok(fs.existsSync(cacheFile), 'background refresh writes the durable JSON cache');

  fs.appendFileSync(path.join(appRoot, 'data', 'state.bin'), Buffer.alloc(1024));
  const cached = await appFolderSizeSnapshot('fixture-app', appRoot, 'receipt-1', {
    cacheFile,
    mode: 'background-refresh',
  });
  assert.deepEqual(cached, { sizeBytes: expected, refreshing: true }, 'reopen returns the indefinite cache immediately');
  const refreshed = await waitForBackgroundSize('receipt-1');
  assert.deepEqual(refreshed, { sizeBytes: expected + 1024, refreshing: false }, 'reopen refreshes the cache in the background');

  resetAppSizeCacheRuntimeForTests(cacheFile);
  const persisted = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-1', {
    cacheFile,
  });
  assert.equal(persisted, expected + 1024, 'a fresh process reuses the persisted JSON cache');

  const missingRoot = `${appRoot}.missing`;
  fs.renameSync(appRoot, missingRoot);
  assert.equal(await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-1', {
    cacheFile,
  }), null, 'a missing app root never returns a cached size');
  fs.renameSync(missingRoot, appRoot);
  const reappeared = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-1', {
    cacheFile,
  });
  assert.equal(reappeared, expected + 1024, 'a reappeared root is rescanned instead of reviving stale cache');

  const receiptInvalidated = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-2', {
    cacheFile,
  });
  assert.equal(receiptInvalidated, expected + 1024, 'install receipt changes invalidate the cache');

  fs.appendFileSync(path.join(appRoot, 'data', 'state.bin'), Buffer.alloc(512));
  const indefinite = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-2', {
    cacheFile,
  });
  assert.equal(indefinite, expected + 1024, 'cache entries never expire by time');
  const background = await appFolderSizeSnapshot('fixture-app', appRoot, 'receipt-2', {
    cacheFile,
    mode: 'background-refresh',
  });
  assert.deepEqual(background, { sizeBytes: expected + 1024, refreshing: true }, 'opening starts a refresh without hiding cache');
  const backgroundDone = await waitForBackgroundSize('receipt-2');
  assert.deepEqual(backgroundDone, { sizeBytes: expected + 1536, refreshing: false }, 'poll publishes the refreshed total');

  fs.writeFileSync(cacheFile, Buffer.alloc(1024 * 1024 + 1, 0x20));
  resetAppSizeCacheRuntimeForTests(cacheFile);
  const recovered = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-3', {
    cacheFile,
  });
  assert.equal(recovered, expected + 1536, 'an oversized cache fails open and is replaced');

  fs.writeFileSync(cacheFile, `${JSON.stringify({
    schemaVersion: 1,
    entries: {
      'fixture-app': {
        sizeBytes: Number.MAX_SAFE_INTEGER + 1,
        scannedAtMs: Date.UTC(2026, 10, 7, 0, 0, 0),
        installStateUpdatedAt: 'receipt-4',
      },
    },
  })}\n`);
  resetAppSizeCacheRuntimeForTests(cacheFile);
  const unsafeRecovered = await cachedAppFolderSizeBytes('fixture-app', appRoot, 'receipt-4', {
    cacheFile,
  });
  assert.equal(unsafeRecovered, expected + 1536, 'an unsafe cached integer is rejected and rescanned');

  fs.appendFileSync(path.join(appRoot, 'data', 'state.bin'), Buffer.alloc(256));
  const concurrent = await Promise.all(Array.from({ length: 24 }, () => cachedAppFolderSizeBytes(
    'fixture-app',
    appRoot,
    'receipt-5',
    { cacheFile },
  )));
  assert.deepEqual(
    new Set(concurrent),
    new Set([expected + 1792]),
    'concurrent cold reads share one stable result',
  );

  console.log('App Store app-size verification passed.');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
