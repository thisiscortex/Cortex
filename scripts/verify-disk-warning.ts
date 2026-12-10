import assert from 'node:assert/strict';
import { computeDiskLevel, DISK_LOW_BYTES, DISK_RECOVER_BYTES, DISK_CRITICAL_BYTES, GIB } from '../lib/disk-space/level';
import { isDiskFullError, isDiskFullText } from '../lib/disk-space/enospc';
import { isLikelyLocalFixableError } from '../lib/fixable-error';
import { readDiskSpace, resetDiskSpaceCache, type DiskReadDeps } from '../lib/disk-space/read';
import { createDiskPoller } from '../lib/disk-space/poller';
import { bannerVisible, diskStore } from '../components/disk-warning/disk-store';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

let passed = 0;
const ok = (name: string, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => { passed++; console.log(`ok - ${name}`); });

function deps(over: Partial<DiskReadDeps> & { free?: Record<string, number>; dev?: Record<string, number> } = {}): DiskReadDeps {
  const free = over.free ?? { '/data': 100 * GIB, '/home': 100 * GIB };
  const dev = over.dev ?? { '/data': 1, '/home': 2 };
  return {
    paths: ['/data', '/home'],
    env: { NODE_ENV: 'development' },
    now: () => 1_000_000,
    stat: async (p) => { if (!(p in dev)) throw new Error('ENOENT'); return { dev: dev[p] }; },
    statfs: async (p) => { if (!(p in free)) throw new Error('boom'); return { bavail: free[p] / 4096, bsize: 4096, blocks: 1000 * GIB / 4096 }; },
    ...over,
  };
}

async function main() {
  await ok('levels at the exact 5 GiB boundary', () => {
    assert.equal(computeDiskLevel(DISK_LOW_BYTES), 'ok');
    assert.equal(computeDiskLevel(DISK_LOW_BYTES - 1), 'low');
    assert.equal(computeDiskLevel(DISK_CRITICAL_BYTES), 'low');
    assert.equal(computeDiskLevel(DISK_CRITICAL_BYTES - 1), 'critical');
    assert.equal(computeDiskLevel(0), 'critical');
    assert.equal(computeDiskLevel(50 * GIB), 'ok');
  });
  await ok('hysteresis: leave low only above 5.5 GiB', () => {
    assert.equal(computeDiskLevel(5.2 * GIB, 'low'), 'low');
    assert.equal(computeDiskLevel(DISK_RECOVER_BYTES, 'low'), 'low');
    assert.equal(computeDiskLevel(DISK_RECOVER_BYTES + 1, 'low'), 'ok');
    assert.equal(computeDiskLevel(5.2 * GIB, 'critical'), 'low');
    assert.equal(computeDiskLevel(5.2 * GIB, 'ok'), 'ok', 'a healthy disk does not enter low until below 5 GiB');
  });
  await ok('statfs failure -> unknown, never a banner', async () => {
    resetDiskSpaceCache();
    const r = await readDiskSpace(deps({ free: {} }));
    assert.equal(r.level, 'unknown'); assert.equal(r.freeBytes, null);
    assert.equal(computeDiskLevel(null), 'unknown');
    assert.equal(computeDiskLevel(Number.NaN), 'unknown');
    assert.equal(bannerVisible({ level: 'unknown', freeBytes: null, dismissedRank: null }), false);
  });
  await ok('uses the smallest free value and dedupes by volume', async () => {
    resetDiskSpaceCache();
    const r = await readDiskSpace(deps({ free: { '/data': 3 * GIB, '/home': 50 * GIB } }));
    assert.equal(r.level, 'low'); assert.equal(r.freeBytes, 3 * GIB);
    resetDiskSpaceCache();
    let calls = 0;
    const base = deps({ dev: { '/data': 7, '/home': 7 } });
    await readDiskSpace({ ...base, statfs: async (p) => { calls++; return base.statfs(p); } });
    assert.equal(calls, 1, 'same volume is measured once');
  });
  await ok('missing data dir falls back to nearest existing parent', async () => {
    resetDiskSpaceCache();
    const base = deps({ paths: ['/data/deep/new'], dev: { '/data': 1 }, free: { '/data': 2 * GIB } });
    const r = await readDiskSpace({ ...base, stat: async (p) => { if (p === '/data') return { dev: 1 }; throw new Error('ENOENT'); }, statfs: async (p) => { assert.equal(p, '/data'); return { bavail: 2 * GIB / 4096, bsize: 4096, blocks: 1 }; } });
    assert.equal(r.level, 'low');
  });
  await ok('override honored outside production, ignored in production', async () => {
    resetDiskSpaceCache();
    const dev = await readDiskSpace(deps({ env: { NODE_ENV: 'development', CORTEX_DISK_FREE_BYTES_OVERRIDE: String(500 * 1024 * 1024) } }));
    assert.equal(dev.level, 'critical'); assert.equal(dev.freeBytes, 500 * 1024 * 1024);
    const prod = await readDiskSpace(deps({ env: { NODE_ENV: 'production', CORTEX_DISK_FREE_BYTES_OVERRIDE: '1' } }));
    assert.equal(prod.level, 'ok'); assert.equal(prod.freeBytes, 100 * GIB);
  });
  await ok('response contains no filesystem path', async () => {
    resetDiskSpaceCache();
    const r = await readDiskSpace(deps());
    assert.deepEqual(Object.keys(r).sort(), ['freeBytes', 'level', 'totalBytes']);
    const json = JSON.stringify(r);
    assert.ok(!json.includes('/data') && !json.includes('/home') && !/[\\/]/.test(json));
  });
  await ok('server cache is shared on globalThis and honors the 15s window', async () => {
    resetDiskSpaceCache();
    let n = 0; let t = 1_000_000;
    const base = deps({ now: () => t });
    const counted = { ...base, statfs: async (p: string) => { n++; return base.statfs(p); } };
    await readDiskSpace(counted); const first = n;
    await readDiskSpace(counted); assert.equal(n, first);
    t += 15_001; await readDiskSpace(counted); assert.ok(n > first);
    assert.ok((globalThis as Record<string, unknown>).__cortexDiskSpaceCache);
  });
  await ok('ENOSPC / EDQUOT / Windows messages are classified', () => {
    assert.ok(isDiskFullError(Object.assign(new Error('write failed'), { code: 'ENOSPC' })));
    assert.ok(isDiskFullError({ code: 'edquot' }));
    assert.ok(isDiskFullError(new Error("ENOSPC: no space left on device, write")));
    assert.ok(isDiskFullText('There is not enough space on the disk.'));
    assert.ok(isDiskFullText('Error: not enough space on the disk'));
    assert.ok(isDiskFullText('Disk quota exceeded'));
    assert.ok(!isDiskFullError(new Error('permission denied')));
    assert.ok(!isDiskFullError(null));
    assert.ok(!isDiskFullText('ENOENT: no such file'));
  });
  await ok('disk-full errors are excluded from the AI-fix flow', () => {
    for (const ctx of [
      { code: 'ENOSPC', message: 'write failed' },
      { message: 'ENOSPC: no space left on device' },
      { message: 'There is not enough space on the disk. ENOENT' },
      { code: 'EDQUOT', message: 'cannot write, no such file or directory' },
    ]) assert.equal(isLikelyLocalFixableError(ctx), false, JSON.stringify(ctx));
    assert.equal(isLikelyLocalFixableError({ code: 'ENOENT', message: 'x' }), true, 'unrelated local errors stay fixable');
  });
  await ok('banner dismissal: stays dismissed, reappears when worse', () => {
    assert.equal(bannerVisible({ level: 'low', freeBytes: 3 * GIB, dismissedRank: null }), true);
    assert.equal(bannerVisible({ level: 'low', freeBytes: 3 * GIB, dismissedRank: 1 }), false);
    assert.equal(bannerVisible({ level: 'critical', freeBytes: 1, dismissedRank: 1 }), true);
    assert.equal(bannerVisible({ level: 'critical', freeBytes: 1, dismissedRank: 2 }), false);
    assert.equal(bannerVisible({ level: 'ok', freeBytes: 99 * GIB, dismissedRank: null }), false);
    diskStore.reportDiskFull();
    assert.equal(diskStore.getSnapshot().level, 'critical');
  });
  await ok('poller polls only while subscribed and backs off on failure', async () => {
    let calls = 0; let fail = false;
    const p = createDiskPoller(async () => { calls++; if (fail) throw new Error('x'); return { freeBytes: 1, totalBytes: 2, level: 'ok' as const }; }, 10);
    await new Promise((r) => setTimeout(r, 40)); assert.equal(calls, 0, 'idle without subscribers');
    const stop = p.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 60)); assert.ok(calls >= 1);
    assert.equal(p.getSnapshot().reading?.level, 'ok');
    fail = true; await new Promise((r) => setTimeout(r, 120)); assert.equal(p.getSnapshot().failed, true);
    stop(); const after = calls; await new Promise((r) => setTimeout(r, 60)); assert.equal(calls, after, 'stops after unsubscribe');
  });
  await ok('en/vi/fr diskWarning keys have parity and share placeholders', () => {
    const keys = (o: Record<string, string>) => Object.keys(o).sort();
    const e = en.diskWarning as Record<string, string>;
    for (const loc of [vi.diskWarning, fr.diskWarning] as Record<string, string>[]) {
      assert.deepEqual(keys(loc), keys(e));
      for (const k of keys(e)) {
        assert.ok(loc[k].trim().length > 0);
        assert.deepEqual(loc[k].match(/\{\w+\}/g) ?? [], e[k].match(/\{\w+\}/g) ?? [], k);
      }
    }
    assert.notEqual((vi.diskWarning as Record<string, string>).lowTitle, e.lowTitle);
    assert.notEqual((fr.diskWarning as Record<string, string>).lowTitle, e.lowTitle);
  });
  console.log(`\n${passed} checks passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
