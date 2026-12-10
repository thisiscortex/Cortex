import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { measureDirectory } from '../lib/storage/walker';
import { buildPlan, summarize, TARGET } from '../lib/storage/plan';
import { getStorageUsage, invalidateStorageUsage, resetStorageScanForTest, runScan, type ScanDeps } from '../lib/storage/scan';
import {
  CleanupBusyError,
  CleanupPreviewExpiredError,
  previewClaudeCleanup,
  runClaudeCleanup,
  type CleanupDeps,
} from '../lib/storage/claude-cleanup';
import { defaultEngineCleanupDeps } from '../lib/storage/engine-cleanup';
import type { Engine } from '../lib/engines/types';
import { listCodexSessionFiles } from '../lib/storage/codex-sessions';
import { previewCleanup, runCleanup } from '../lib/storage/session-cleanup';
import { listClaudeSessionFiles, liveClaudeSessionIds, type ClaudeSessionFile } from '../lib/storage/claude-sessions';
import {
  isCortexTempName,
  isTempContainer,
  listTempEntries,
  measureTempFiles,
  previewTempCleanup,
  resetTempCleanupForTest,
  runTempCleanup,
  tempRoots,
  type TempDeps,
} from '../lib/storage/temp-files';
import { isCleanupPreview, isCleanupResult, isStorageUsage, isTempCleanupWindow } from '../lib/storage/types';
import { formatBytes } from '../components/settings/storage/format';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); console.log(`ok - ${name}`); };
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function tmp(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-storage-')); }
function write(file: string, size: number) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(size, 1)); }

function session(id: string, ageDays: number, bytes = 1000): ClaudeSessionFile {
  return { slug: '-p', sessionId: id, file: path.join(os.tmpdir(), `${id}.jsonl`), mtimeMs: NOW - ageDays * DAY, fileBytes: bytes };
}

function cleanupDeps(sessions: ClaudeSessionFile[], over: Partial<CleanupDeps> = {}) {
  const removed: string[] = [];
  const files = new Map<string, string>();
  for (const s of sessions) { fs.writeFileSync(s.file, 'x'); fs.utimesSync(s.file, new Date(s.mtimeMs), new Date(s.mtimeMs)); files.set(s.sessionId, s.file); }
  const deps: CleanupDeps = {
    provider: 'claude',
    now: () => NOW,
    projectsDir: '/unused',
    liveDir: '/unused',
    list: async () => sessions,
    live: () => new Set(),
    hasActiveTurn: () => false,
    sessionBytes: async (s) => s.fileBytes,
    title: (s) => `title ${s.sessionId}`,
    remove: async (s) => { removed.push(s.sessionId); },
    ...over,
  };
  return { deps, removed };
}

/** Temp deps pointed at one throwaway folder, so the real /tmp is never read or touched. */
function tempDeps(root: string, over: Partial<TempDeps> = {}): TempDeps {
  return {
    now: () => NOW,
    inUse: () => [],
    roots: () => [root],
    readdir: (dir) => fs.promises.readdir(dir),
    lstat: (target) => fs.promises.lstat(target),
    measure: async (dir) => (await measureDirectory(dir)).bytes,
    uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
    remove: async () => { throw new Error('remove must be injected in tests'); },
    ...over,
  };
}

async function main() {
  await ok('formatBytes uses decimal units', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(7_400_000, 'en'), '7.4 MB');
    assert.equal(formatBytes(17_200_000_000, 'en'), '17.2 GB');
    assert.equal(formatBytes(512, 'en'), '512 B');
  });

  await ok('walker sums files, skips symlinks, counts a hard link once, reports missing', async () => {
    const root = tmp();
    write(path.join(root, 'a/one.bin'), 100_000);
    write(path.join(root, 'a/b/two.bin'), 100_000);
    fs.linkSync(path.join(root, 'a/one.bin'), path.join(root, 'hard.bin'));
    const outside = tmp();
    write(path.join(outside, 'big.bin'), 5_000_000);
    fs.symlinkSync(outside, path.join(root, 'link'));
    const usage = await measureDirectory(root);
    assert.equal(usage.missing, false);
    assert.equal(usage.errorCount, 0);
    assert.ok(usage.bytes >= 200_000 && usage.bytes < 400_000, `bytes ${usage.bytes}`);
    const gone = await measureDirectory(path.join(root, 'nope'));
    assert.equal(gone.missing, true);
    assert.equal(gone.bytes, 0);
  });

  await ok('walker aborts on signal', async () => {
    const root = tmp();
    write(path.join(root, 'x/y.bin'), 10);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(measureDirectory(root, { signal: controller.signal }), /aborted/);
  });

  await ok('walker counts unreadable folders as errors, not failures', async () => {
    const root = tmp();
    write(path.join(root, 'f.bin'), 10);
    const usage = await measureDirectory(root, {
      fsApi: {
        lstat: fs.promises.lstat as never,
        readdir: (async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }) as never,
      },
    });
    assert.equal(usage.errorCount, 1);
  });

  await ok('plan: app group exists only with userData; nothing outside the registry', () => {
    const roots = { home: '/h', stateDir: '/s', claudeProjectsDir: '/h/.claude/projects', sessionMetadataDir: '/s/session-metadata' };
    const web = buildPlan(roots);
    assert.ok(!web.some((e) => e.id.startsWith('app:')));
    const desktop = buildPlan({ ...roots, userDataDir: '/u', logsDir: '/u/logs' });
    assert.ok(desktop.some((e) => e.id === TARGET.panes && e.dir === path.join('/u', 'Partitions')));
    assert.ok(desktop.every((e) => path.isAbsolute(e.dir)));
  });

  await ok('apps: each App Store app is measured once and listed only when uninstallable', () => {
    const root = tmp();
    const state = path.join(root, 'state');
    for (const f of ['appstore/video-use/a', 'appstore/gone-app/b', 'appstore/.app-size-cache.json', 'apps/x']) write(path.join(state, f), 10);
    const roots = { home: root, stateDir: state, claudeProjectsDir: '/p', sessionMetadataDir: path.join(state, 'session-metadata') };
    const plan = buildPlan(roots).map((e) => e.id);
    assert.ok(plan.includes(TARGET.appstoreApp + 'video-use') && plan.includes(TARGET.appstoreApp + 'gone-app'));
    assert.ok(!plan.includes(TARGET.apps + 'appstore'), 'the folder is measured per app, never twice');
    assert.ok(plan.includes(TARGET.apps + 'apps'));
    const m = new Map([
      [TARGET.appstoreApp + 'video-use', { bytes: 900, missing: false, errorCount: 0 }],
      [TARGET.appstoreApp + 'gone-app', { bytes: 50, missing: false, errorCount: 0 }],
      [TARGET.appstoreApp + '.app-size-cache.json', { bytes: 4, missing: false, errorCount: 0 }],
    ]);
    const usage = summarize({ measured: m, sessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, uninstallableApps: new Set(['video-use']), now: NOW });
    assert.equal(usage.runtime.appsBytes, 954, 'the total still counts everything');
    assert.deepEqual(usage.runtime.apps, [{ id: 'video-use', bytes: 900 }]);
    assert.equal(summarize({ measured: m, sessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, now: NOW }).runtime.apps, undefined);
    assert.ok(isStorageUsage(usage));
    assert.ok(!isStorageUsage({ ...usage, runtime: { ...usage.runtime, apps: [{ id: '../x', bytes: 1 }] } }));
  });

  await ok('providers: each folder is counted once, state folders they own leave Runtime, an unused provider is hidden', () => {
    const root = tmp();
    const state = path.join(root, 'state');
    const grok = path.join(root, 'grok');
    for (const f of ['.local-llm/codex-home/sessions/a', '.local-llm/codex-home/config.toml', '.local-llm/models/m', 'other/x']) write(path.join(state, f), 10);
    for (const f of ['sessions/ws/s1/wire', 'bin/grok', 'config.toml']) write(path.join(grok, f), 10);
    const roots = {
      home: root, stateDir: state, claudeProjectsDir: '/p', sessionMetadataDir: path.join(state, 'session-metadata'), stateIsDedicated: true,
      providers: [
        { provider: 'local' as const, sessionDirs: [path.join(state, '.local-llm/codex-home/sessions')],
          otherParents: [{ dir: path.join(state, '.local-llm/codex-home'), skip: ['sessions'] }, { dir: path.join(state, '.local-llm'), skip: ['codex-home'] }] },
        { provider: 'grok' as const, sessionDirs: [path.join(grok, 'sessions')], otherParents: [{ dir: grok, skip: ['sessions'] }] },
        { provider: 'kimi' as const, sessionDirs: [path.join(root, 'kimi/sessions')], otherParents: [{ dir: path.join(root, 'kimi'), skip: ['sessions'] }] },
      ],
    };
    const ids = buildPlan(roots).map((e) => e.id);
    assert.ok(!ids.includes(TARGET.stateOther + '.local-llm'), 'the local provider folder is not also "other app data"');
    assert.ok(ids.includes(TARGET.stateOther + 'other'));
    assert.deepEqual(ids.filter((id) => id.startsWith('provider:local:')).sort(), ['provider:local:o:0:config.toml', 'provider:local:o:1:models', 'provider:local:s:0']);
    const m = new Map([
      ['provider:local:s:0', { bytes: 100, missing: false, errorCount: 0 }],
      ['provider:local:o:0:config.toml', { bytes: 5, missing: false, errorCount: 0 }],
      ['provider:local:o:1:models', { bytes: 40, missing: false, errorCount: 0 }],
      ['provider:grok:s:0', { bytes: 7, missing: false, errorCount: 0 }],
      ['provider:kimi:s:0', { bytes: 0, missing: true, errorCount: 0 }],
    ]);
    const usage = summarize({ measured: m, sessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, providerSessionCounts: { local: 3, grok: 1, kimi: 0 }, now: NOW });
    assert.deepEqual(usage.providers, [
      { provider: 'local', sessionCount: 3, sessionsBytes: 100, otherBytes: 45 },
      { provider: 'grok', sessionCount: 1, sessionsBytes: 7, otherBytes: 0 },
    ]);
    assert.equal(usage.runtime.otherBytes, 0, 'provider bytes are not in Runtime');
    assert.ok(isStorageUsage(usage));
    assert.ok(!isStorageUsage({ ...usage, providers: [{ provider: 'gemini', sessionCount: 1, sessionsBytes: 1, otherBytes: 1 }] }));
    assert.equal(summarize({ measured: m, sessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, now: NOW }).providers, undefined);
  });

  await ok('provider cleanup: sessions come from the engine, only file-backed non-Muse ones are offered, sizes sum the artifacts', async () => {
    const root = tmp();
    const old = NOW - 100 * 86_400_000;
    write(path.join(root, 'a/transcript.jsonl'), 30);
    write(path.join(root, 'a/extra.bin'), 70);
    write(path.join(root, 'b/transcript.jsonl'), 10);
    fs.mkdirSync(path.join(root, 'muse'), { recursive: true });
    fs.writeFileSync(path.join(root, 'muse/transcript.jsonl'), `${JSON.stringify({ type: 'session_meta', payload: { originator: 'cortex-muse-code' } })}\n`);
    const removed: string[] = [];
    const engine = {
      kind: 'kimi',
      listProjects: () => [{ slug: 'proj', label: 'proj', sessions: [
        { sessionId: 'old-a', title: 'Old A', mtime: old },
        { sessionId: 'fresh-b', title: 'Fresh B', mtime: NOW - 86_400_000 },
        { sessionId: 'no-file', title: 'No file', mtime: old },
        { sessionId: 'muse-1', title: 'Muse', mtime: old },
      ] }],
      getSessionFilePath: (_slug: string, id: string) => ({ 'old-a': path.join(root, 'a/transcript.jsonl'), 'fresh-b': path.join(root, 'b/transcript.jsonl'), 'muse-1': path.join(root, 'muse/transcript.jsonl') } as Record<string, string>)[id] ?? null,
      getSessionArtifactPaths: (_slug: string, id: string) => (id === 'old-a' ? [path.join(root, 'a')] : [path.join(root, 'b')]),
    } as unknown as Engine;
    const deps = { ...defaultEngineCleanupDeps('kimi', engine), now: () => NOW, hasActiveTurn: () => false, remove: async (s: { sessionId: string }) => { removed.push(s.sessionId); } };
    const preview = await previewCleanup(30, deps);
    assert.equal(preview.count, 2, 'old sessions with a file are offered; the fresh one and the file-less one are not');
    assert.ok(preview.bytes >= 100, 'size covers the whole artifact folder, not only the transcript');
    assert.equal(preview.examples[0].title, 'Old A', 'the largest session leads the examples');
    assert.equal(deps.live('x').size, 0);
    const result = await runCleanup(preview.token, deps);
    assert.deepEqual(removed.sort(), ['muse-1', 'old-a']);
    assert.equal(result.removedCount, 2);
    // The Muse Code projection is only excluded for Meta, whose engine cannot delete it.
    const meta = { ...defaultEngineCleanupDeps('meta', engine), now: () => NOW, hasActiveTurn: () => false };
    assert.equal((await previewCleanup(30, meta)).count, 1, 'for Meta the Muse Code log is not offered');
  });

  await ok('summarize groups folders and flags incomplete', () => {
    const m = new Map([
      [TARGET.transcripts, { bytes: 100, missing: false, errorCount: 0 }],
      [TARGET.records, { bytes: 5, missing: false, errorCount: 0 }],
      [TARGET.claudeCode, { bytes: 40, missing: false, errorCount: 0 }],
      [TARGET.apps + 'appstore', { bytes: 300, missing: false, errorCount: 0 }],
      [TARGET.voice + 'tts', { bytes: 20, missing: false, errorCount: 1 }],
      [TARGET.webCache + 'Cache', { bytes: 7, missing: false, errorCount: 0 }],
      [TARGET.logs, { bytes: 2, missing: false, errorCount: 0 }],
    ]);
    const usage = summarize({ measured: m, sessionCount: 3, claudeVersionCount: 2, hasAppFolders: true, now: NOW });
    assert.deepEqual(usage.code, { sessionCount: 3, transcriptsBytes: 100, recordsBytes: 5 });
    assert.equal(usage.runtime.appsBytes, 300);
    assert.equal(usage.runtime.voiceBytes, 20);
    assert.equal(usage.app?.webCacheBytes, 7);
    assert.equal(usage.app?.logsBytes, 2);
    assert.equal(usage.incomplete, true);
    assert.ok(isStorageUsage(usage));
    const web = summarize({ measured: m, sessionCount: 3, claudeVersionCount: 0, hasAppFolders: false, now: NOW });
    assert.equal(web.app, undefined);
    assert.equal(summarize({ measured: new Map([[TARGET.transcripts, { bytes: 0, missing: true, errorCount: 0 }]]), sessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, now: NOW }).code, undefined);
  });

  await ok('scan: cached, joined while running, invalidated after cleanup', async () => {
    resetStorageScanForTest();
    let calls = 0;
    let clock = NOW;
    const deps: ScanDeps = {
      roots: { home: '/h', stateDir: '/s', claudeProjectsDir: '/p', sessionMetadataDir: '/m' },
      now: () => clock,
      measure: async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return { bytes: 1, missing: false, errorCount: 0 }; },
      listSessions: async () => [1, 2],
      countVersions: async () => 3,
    };
    const perScan = buildPlan(deps.roots).length;
    const [a, b] = await Promise.all([getStorageUsage({ deps }), getStorageUsage({ deps })]);
    assert.equal(a, b);
    assert.equal(calls, perScan);
    await getStorageUsage({ deps });
    assert.equal(calls, perScan, 'served from cache');
    clock += 61_000;
    await getStorageUsage({ deps });
    assert.equal(calls, perScan * 2, 'cache expired');
    invalidateStorageUsage();
    await getStorageUsage({ deps });
    assert.equal(calls, perScan * 3, 'invalidated');
    resetStorageScanForTest();
    assert.equal((await runScan(deps, new AbortController().signal)).code?.sessionCount, 2);
  });

  await ok('session listing: only uuid transcripts; live ids need a live pid', async () => {
    const projects = tmp();
    const id = '11111111-2222-3333-4444-555555555555';
    write(path.join(projects, '-proj', `${id}.jsonl`), 10);
    write(path.join(projects, '-proj', 'agent-abc.jsonl'), 10);
    write(path.join(projects, '-proj', `${id}`, 'tool-results', 'x.txt'), 10);
    write(path.join(projects, 'stray.jsonl'), 10);
    const listed = await listClaudeSessionFiles(projects);
    assert.deepEqual(listed.map((s) => s.sessionId), [id]);
    const live = tmp();
    fs.writeFileSync(path.join(live, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'alive' }));
    fs.writeFileSync(path.join(live, '99999999.json'), JSON.stringify({ pid: 99999999, sessionId: 'dead' }));
    fs.writeFileSync(path.join(live, 'bad.json'), '{');
    assert.deepEqual([...liveClaudeSessionIds(live)], ['alive']);
  });

  await ok('cleanup preview selects only inactive, idle sessions', async () => {
    const sessions = [session('00000000-0000-0000-0000-000000000001', 120, 5000), session('00000000-0000-0000-0000-000000000002', 40, 100),
      session('00000000-0000-0000-0000-000000000003', 5), session('00000000-0000-0000-0000-000000000004', 200), session('00000000-0000-0000-0000-000000000005', 200)];
    const { deps } = cleanupDeps(sessions, {
      live: () => new Set(['00000000-0000-0000-0000-000000000004']),
      hasActiveTurn: (id) => id.endsWith('5'),
    });
    const p30 = await previewClaudeCleanup(30, deps);
    assert.equal(p30.count, 2);
    assert.equal(p30.bytes, 5100);
    assert.equal(p30.examples[0].bytes, 5000);
    assert.ok(isCleanupPreview(p30));
    const p90 = await previewClaudeCleanup(90, deps);
    assert.equal(p90.count, 1);
  });

  await ok('cleanup run: token is single-use and removes exactly the previewed list', async () => {
    const sessions = [session('00000000-0000-0000-0000-0000000000a1', 120), session('00000000-0000-0000-0000-0000000000a2', 100)];
    const { deps, removed } = cleanupDeps(sessions);
    const preview = await previewClaudeCleanup(30, deps);
    const result = await runClaudeCleanup(preview.token, deps);
    assert.deepEqual(removed.sort(), sessions.map((s) => s.sessionId).sort());
    assert.equal(result.removedCount, 2);
    assert.equal(result.freedBytes, 2000);
    assert.ok(isCleanupResult(result));
    await assert.rejects(runClaudeCleanup(preview.token, deps), CleanupPreviewExpiredError);
  });

  await ok('cleanup run: a session that woke up since the preview is skipped', async () => {
    const sessions = [session('00000000-0000-0000-0000-0000000000b1', 120), session('00000000-0000-0000-0000-0000000000b2', 120)];
    let active = false;
    const { deps, removed } = cleanupDeps(sessions, { hasActiveTurn: (id) => active && id.endsWith('b2') });
    const preview = await previewClaudeCleanup(30, deps);
    active = true;
    const result = await runClaudeCleanup(preview.token, deps);
    assert.deepEqual(removed, ['00000000-0000-0000-0000-0000000000b1']);
    assert.equal(result.skippedCount, 1);
    // A transcript touched after the preview is also left alone.
    const fresh = [session('00000000-0000-0000-0000-0000000000c1', 120)];
    const second = cleanupDeps(fresh);
    const p = await previewClaudeCleanup(30, second.deps);
    fs.utimesSync(fresh[0].file, new Date(NOW), new Date(NOW));
    assert.equal((await runClaudeCleanup(p.token, second.deps)).skippedCount, 1);
    assert.deepEqual(second.removed, []);
  });

  await ok('cleanup run: failures are counted, expiry and concurrency are refused', async () => {
    const sessions = [session('00000000-0000-0000-0000-0000000000d1', 120), session('00000000-0000-0000-0000-0000000000d2', 120)];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { deps } = cleanupDeps(sessions, {
      remove: async (s) => { if (s.sessionId.endsWith('d1')) throw new Error('boom'); await gate; },
    });
    const preview = await previewClaudeCleanup(30, deps);
    const other = await previewClaudeCleanup(30, deps);
    const running = runClaudeCleanup(preview.token, deps);
    await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(runClaudeCleanup(other.token, deps), CleanupBusyError);
    release();
    const result = await running;
    assert.equal(result.failedCount, 1);
    assert.equal(result.removedCount, 1);
    let later = NOW;
    const expiring = cleanupDeps(sessions, { now: () => later });
    const p = await previewClaudeCleanup(30, expiring.deps);
    later += 11 * 60_000;
    await assert.rejects(runClaudeCleanup(p.token, expiring.deps), CleanupPreviewExpiredError);
  });

  await ok('type guards reject malformed payloads', () => {
    assert.equal(isStorageUsage({}), false);
    assert.equal(isStorageUsage({ computedAt: 1, incomplete: false, runtime: { claudeCodeVersionCount: -1 } }), false);
    assert.equal(isCleanupPreview({ token: 1 }), false);
    assert.equal(isCleanupResult(null), false);
  });

  await ok('every storage message exists in en, vi and fr', () => {
    const keys = (m: { settings: Record<string, string> }) => Object.keys(m.settings).filter((k) => k.startsWith('storage') || k === 'navStorage').sort();
    assert.ok(keys(en as never).length > 30);
    assert.deepEqual(keys(vi as never), keys(en as never));
    assert.deepEqual(keys(fr as never), keys(en as never));
  });

  await ok('Open folder IPC names folders by id and resolves paths in the main process', () => {
    const main = fs.readFileSync(path.join(__dirname, '../electron/storage-main.js'), 'utf8');
    assert.ok(/hasOwnProperty\.call\(folders, id\)/.test(main));
    for (const id of ['cortex', 'state', 'claude', 'claudeDesktop', 'codex', 'codexDesktop', 'temp']) assert.ok(main.includes(`${id}: () =>`));
    assert.ok(!/shell\.openPath\((target|id|path)\)/.test(main), 'openPath must take the resolved folder, not renderer input');
  });

  await ok('plan: dedicated state and userData leftovers are counted once; Codex home is split', () => {
    const root = tmp();
    const state = path.join(root, 'state');
    const user = path.join(root, 'user');
    const codex = path.join(root, 'codex');
    for (const f of ['appstore/a', 'scripts/b', 'node_modules/c', 'session-metadata/d', 'usage-cache.json']) write(path.join(state, f), 10);
    for (const f of ['Cache/a', 'internal-browser/b', 'Local Storage/c', 'Crashpad/d']) write(path.join(user, f), 10);
    for (const f of ['sessions/x', 'archived_sessions/y', 'plugins/z', 'state_5.sqlite']) write(path.join(codex, f), 10);
    const roots = {
      home: root, stateDir: state, claudeProjectsDir: '/p', sessionMetadataDir: path.join(state, 'session-metadata'),
      userDataDir: user, crashDumpsDir: path.join(user, 'Crashpad'), stateIsDedicated: true, codexHomeDir: codex,
    };
    const ids = buildPlan(roots).map((e) => e.id);
    assert.ok(ids.includes(TARGET.stateOther + 'scripts') && ids.includes(TARGET.stateOther + 'node_modules') && ids.includes(TARGET.stateOther + 'usage-cache.json'));
    assert.ok(!ids.includes(TARGET.stateOther + 'appstore') && !ids.includes(TARGET.stateOther + 'session-metadata'));
    assert.ok(ids.includes(TARGET.otherCache + 'internal-browser') && ids.includes(TARGET.otherCache + 'Local Storage'));
    assert.ok(!ids.includes(TARGET.otherCache + 'Crashpad') && !ids.includes(TARGET.otherCache + 'Cache'));
    assert.deepEqual(ids.filter((id) => id.startsWith('codex:')).sort(), [TARGET.codexArchived, TARGET.codexOther + 'plugins', TARGET.codexOther + 'state_5.sqlite', TARGET.codexSessions].sort());
    assert.ok(!buildPlan({ ...roots, stateIsDedicated: false }).some((e) => e.id.startsWith(TARGET.stateOther)), 'a non-dedicated state folder (the repo in dev) is never walked');
    assert.ok(!buildPlan({ ...roots, codexHomeDir: undefined }).some((e) => e.id.startsWith('codex:')));
    const m = new Map([
      [TARGET.transcripts, { bytes: 1, missing: false, errorCount: 0 }],
      [TARGET.stateOther + 'scripts', { bytes: 50, missing: false, errorCount: 0 }],
      [TARGET.codexSessions, { bytes: 70, missing: false, errorCount: 0 }],
      [TARGET.codexArchived, { bytes: 5, missing: false, errorCount: 0 }],
      [TARGET.codexOther + 'plugins', { bytes: 9, missing: false, errorCount: 0 }],
    ]);
    const usage = summarize({ measured: m, sessionCount: 1, codexSessionCount: 4, claudeVersionCount: 0, hasAppFolders: false, now: NOW });
    assert.deepEqual(usage.codex, { sessionCount: 4, sessionsBytes: 75, otherBytes: 9 });
    assert.equal(usage.runtime.otherBytes, 50);
    assert.ok(isStorageUsage(usage));
    const none = summarize({ measured: new Map([[TARGET.codexSessions, { bytes: 0, missing: true, errorCount: 0 }]]), sessionCount: null, codexSessionCount: 0, claudeVersionCount: 0, hasAppFolders: false, now: NOW });
    assert.equal(none.codex, undefined);
  });

  await ok('codex listing: one entry per thread, newest segment heads it, sub-agents skipped', async () => {
    const dir = path.join(tmp(), 'sessions');
    const t1 = '01a1ca39-f875-7ee0-90bd-b7d3d08010af';
    const seg = '01a1ca39-ffff-7ee0-90bd-b7d3d08010af';
    const sub = '01a1ca3a-f875-7ee0-90bd-b7d3d08010af';
    const t2 = '01a1ca3b-f875-7ee0-90bd-b7d3d08010af';
    write(path.join(dir, `2026/11/01/rollout-2026-11-01T01-00-00-${t1}.jsonl`), 100);
    write(path.join(dir, `2026/11/02/rollout-2026-11-01T01-00-00-${t1}_${seg}.jsonl`), 50);
    write(path.join(dir, `2026/11/01/rollout-2026-11-01T02-00-00-${sub}.jsonl`), 7);
    write(path.join(dir, `2026/11/03/rollout-2026-11-03T01-00-00-${t2}.jsonl`), 20);
    write(path.join(dir, '2026/11/03/notes.txt'), 9);
    const listed = await listCodexSessionFiles(dir, { slug: () => '-slug', isSubagent: (f) => f.includes(sub) });
    assert.deepEqual(listed.map((s) => s.sessionId).sort(), [t1, t2].sort());
    const first = listed.find((s) => s.sessionId === t1)!;
    assert.ok(first.file.endsWith(`_${seg}.jsonl`));
    assert.equal(first.fileBytes, 150);
    const unreadable = await listCodexSessionFiles(dir, { slug: () => null, isSubagent: () => false });
    assert.equal(unreadable.length, 0);
  });

  await ok('a cleanup token only redeems for the provider that previewed it', async () => {
    const claude = cleanupDeps([session('c1', 40)]);
    const codexDeps = cleanupDeps([session('x1', 40)], { provider: 'codex' });
    const preview = await previewClaudeCleanup(30, claude.deps);
    await assert.rejects(runCleanup(preview.token, codexDeps.deps), CleanupPreviewExpiredError);
    assert.equal((await runClaudeCleanup(preview.token, claude.deps)).removedCount, 1, 'the claude token survives a codex attempt');
    const codexPreview = await previewCleanup(30, codexDeps.deps);
    assert.equal(codexPreview.count, 1);
    assert.equal((await runCleanup(codexPreview.token, codexDeps.deps)).removedCount, 1);
    assert.deepEqual(codexDeps.removed, ['x1']);
  });

  await ok('the route accepts no path and each cleanup module names only its own provider', () => {
    const route = fs.readFileSync(path.join(__dirname, '../app/api/storage/route.ts'), 'utf8');
    assert.ok(!/body\??\.(path|dir|file)/.test(route));
    assert.ok(/isCleanupProvider\(provider\)/.test(route), 'the route validates the provider');
    const claude = fs.readFileSync(path.join(__dirname, '../lib/storage/claude-cleanup.ts'), 'utf8');
    const codex = fs.readFileSync(path.join(__dirname, '../lib/storage/codex-cleanup.ts'), 'utf8');
    assert.ok(!/'(codex|grok|kimi|antigravity|meta)'/.test(claude));
    assert.ok(!/'(claude|grok|kimi|antigravity|meta)'/.test(codex));
    assert.ok(!/deleteSession|unlink|rmSync|rm\(/.test(codex), 'Codex removal goes through deleteProviderSession only');
    assert.ok(/body\.target !== 'temp'/.test(route), 'only the temp target is accepted');
    assert.ok(/isTempCleanupWindow\(body\.olderThanDays\)/.test(route), 'the temp window is validated');
  });

  await ok('temp folders: only Cortex\'s own leftovers are listed, oldest first, shared roots split per session', async () => {
    const root = tmp();
    for (const name of ['cortex-council-ab', 'codex-upload-x', 'cc-socks', 'someone-elses-build', '.X11-unix']) write(path.join(root, name, 'f'), 100);
    // The Claude CLI's per-user scratch root: live and old sessions share it, so each session is its own unit.
    write(path.join(root, 'claude-501', 's', 'live-session', 'f'), 100);
    write(path.join(root, 'claude-501', 's', 'old-session', 'f'), 100);
    write(path.join(root, 'claude-501', 'bash-edit-diff', 'f'), 100);
    fs.symlinkSync(root, path.join(root, 'cortex-link'));
    const ages = {
      'cortex-council-ab': 9, 'codex-upload-x': 40, 'cc-socks': 0,
      'claude-501/s/live-session': 0, 'claude-501/s/old-session': 20, 'claude-501/bash-edit-diff': 3,
    } as Record<string, number>;
    for (const [name, days] of Object.entries(ages)) {
      const when = new Date(NOW - days * DAY);
      fs.utimesSync(path.join(root, name), when, when);
    }
    const deps = tempDeps(root);
    const listed = await listTempEntries(deps);
    assert.deepEqual(listed.map((e) => e.name), [
      'codex-upload-x', 'claude-501/s/old-session', 'cortex-council-ab', 'claude-501/bash-edit-diff', 'cc-socks', 'claude-501/s/live-session',
    ]);
    assert.ok(!listed.some((e) => e.name === 'claude-501' || e.name === 'claude-501/s'), 'a shared holder is never a unit of its own');
    assert.ok(isTempContainer('claude-501', 0) && isTempContainer('s', 1) && !isTempContainer('cortex-x', 0) && !isTempContainer('s', 2));
    assert.ok(listed.every((e) => e.bytes > 0));
    assert.deepEqual(await measureTempFiles(deps), { entryCount: 6, bytes: listed.reduce((t, e) => t + e.bytes, 0) });
    assert.equal(await measureTempFiles({ ...deps, readdir: async () => [] }), null, 'an empty temp folder hides the group');
    assert.equal(await measureTempFiles({ ...deps, readdir: async () => { throw new Error('EACCES'); } }), null);
    assert.equal((await listTempEntries({ ...deps, uid: () => 999999 })).length, 0, 'another user\'s entries are skipped');
    assert.ok(isCortexTempName('cortex-x') && isCortexTempName('claude-501') && !isCortexTempName('yarn--1'));
    assert.ok(tempRoots().length >= 1 && tempRoots().every((dir) => path.isAbsolute(dir)));
    // A state dir the user pointed into /tmp holds live app data, not a leftover.
    const live = path.join(root, 'claude-501', 's', 'old-session');
    const guarded = await listTempEntries({ ...deps, inUse: () => [path.join(live, 'scratchpad', 'cortex')] });
    assert.ok(!guarded.some((e) => e.name === 'claude-501/s/old-session'), 'an entry holding an in-use folder is never listed');
    assert.ok(guarded.some((e) => e.name === 'cortex-council-ab'), 'its siblings still are');
    assert.equal((await listTempEntries({ ...deps, inUse: () => [root] })).length, 0, 'a temp root in use hides everything below it');
    assert.ok(new Set(tempRoots()).size === tempRoots().length, 'each temp root is measured once');
    fs.rmSync(root, { recursive: true, force: true });
  });

  await ok('temp cleanup: the window filters, the token redeems that list, a touched entry is skipped', async () => {
    resetTempCleanupForTest();
    const root = tmp();
    for (const name of ['cortex-old', 'cortex-older', 'cortex-fresh']) write(path.join(root, name, 'f'), 200);
    const age = { 'cortex-old': 9, 'cortex-older': 40, 'cortex-fresh': 0 } as Record<string, number>;
    for (const [name, days] of Object.entries(age)) {
      const when = new Date(NOW - days * DAY);
      fs.utimesSync(path.join(root, name), when, when);
    }
    let now = NOW;
    const removed: string[] = [];
    let insideOnly = true;
    const deps = tempDeps(root, { now: () => now, remove: async (dir) => {
      if (path.relative(root, dir).startsWith('..') || path.resolve(dir) === path.resolve(root)) insideOnly = false;
      removed.push(path.basename(dir));
      fs.rmSync(dir, { recursive: true, force: true });
    } });

    assert.ok(isTempCleanupWindow(7) && !isTempCleanupWindow(60));
    const preview = await previewTempCleanup(7, deps);
    assert.deepEqual(preview.examples.map((e) => e.title).sort(), ['cortex-old', 'cortex-older']);
    assert.equal(preview.count, 2, 'the fresh folder is left alone');
    assert.equal(preview.olderThanDays, 7);
    assert.ok(isCleanupPreview(preview));

    // A running task writes to one of them between the review and the run.
    const touched = new Date(now);
    fs.utimesSync(path.join(root, 'cortex-old'), touched, touched);
    const result = await runTempCleanup(preview.token, deps);
    assert.ok(isCleanupResult(result));
    assert.deepEqual(removed, ['cortex-older']);
    assert.ok(insideOnly, 'every delete stayed below the temp root');
    assert.equal(result.removedCount, 1);
    assert.equal(result.skippedCount, 1);
    assert.ok(result.freedBytes > 0);
    assert.ok(fs.existsSync(path.join(root, 'cortex-old')), 'the touched folder survives');

    await assert.rejects(runTempCleanup(preview.token, deps), CleanupPreviewExpiredError, 'a token is single-use');
    const expiring = await previewTempCleanup(1, deps);
    now += 11 * 60_000;
    await assert.rejects(runTempCleanup(expiring.token, deps), CleanupPreviewExpiredError);
    assert.equal((await previewTempCleanup(30, { ...deps, readdir: async () => [] })).count, 0);
    fs.rmSync(root, { recursive: true, force: true });
  });

  await ok('the temp group stays out of the total and the stacked bar', () => {
    const section = fs.readFileSync(path.join(__dirname, '../components/settings/storage/StorageSection.tsx'), 'utf8');
    const total = section.match(/all: ([^}]+)}/)?.[1] ?? '';
    assert.ok(total.includes('app'), 'the total still sums the counted groups');
    assert.ok(!/\btemp\b/.test(total), '/tmp must not inflate "Space you can free"');
    assert.ok(!/id: 'temp'/.test(section), 'the temp group gets no slice in the stacked bar');
    assert.ok(section.includes("t('storageNotCounted')"), 'the row says it is outside the total');
    assert.ok(!/share=\{shareOf\(sum\.temp\)\}/.test(section), 'a share bar would imply a share of the total');
  });

  await ok('temp group: empty or unreadable hides the row, and the guard rejects bad numbers', async () => {
    const base = { measured: new Map(), sessionCount: null, claudeVersionCount: 0, hasAppFolders: false, now: NOW };
    assert.deepEqual(summarize({ ...base, temp: { entryCount: 2, bytes: 4096 } }).temp, { entryCount: 2, bytes: 4096 });
    assert.equal(summarize({ ...base, temp: { entryCount: 0, bytes: 0 } }).temp, undefined);
    assert.equal(summarize({ ...base, temp: null }).temp, undefined);
    assert.ok(isStorageUsage(summarize({ ...base, temp: { entryCount: 1, bytes: 1 } })));
    assert.ok(!isStorageUsage({ ...summarize({ ...base, temp: null }), temp: { entryCount: 1, bytes: -1 } }));

    const dir = tmp();
    const roots = { home: dir, stateDir: dir, claudeProjectsDir: path.join(dir, 'p'), sessionMetadataDir: path.join(dir, 'm') };
    const deps = { roots, now: () => NOW, measure: async () => ({ bytes: 0, missing: true, errorCount: 0 }), listSessions: async () => [], countVersions: async () => 0 };
    const failing = await runScan({ ...deps, temp: async () => { throw new Error('boom'); } }, new AbortController().signal);
    assert.equal(failing.temp, undefined, 'a temp scan failure must not break the storage scan');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await ok('local models: shared stores are summed by kind, empty or unreadable stores hide the group', async () => {
    const empty = new Map<string, { bytes: number; missing: boolean; errorCount: number }>();
    const base = { measured: empty, sessionCount: null, claudeVersionCount: 0, hasAppFolders: false, now: NOW };
    const usage = summarize({ ...base, models: { modelCount: 3, stores: [
      { store: 'hf', exists: true, totalBytes: 900 },
      { store: 'ollama', exists: true, totalBytes: 400 },
      { store: 'whisper-pt', exists: true, totalBytes: 50 },
      { store: 'gguf', exists: true, totalBytes: 25 },
      { store: 'ggml', exists: false, totalBytes: 0 },
    ] } });
    assert.deepEqual(usage.models, { modelCount: 3, hfBytes: 900, ollamaBytes: 400, otherBytes: 75 });
    assert.ok(isStorageUsage(usage));
    assert.equal(summarize({ ...base, models: { modelCount: 0, stores: [{ store: 'hf', exists: false, totalBytes: 0 }] } }).models, undefined);
    assert.equal(summarize({ ...base, models: null }).models, undefined);
    assert.ok(!isStorageUsage({ ...usage, models: { modelCount: 1, hfBytes: -1, ollamaBytes: 0, otherBytes: 0 } }));

    const dir = tmp();
    const roots = { home: dir, stateDir: dir, claudeProjectsDir: path.join(dir, 'p'), sessionMetadataDir: path.join(dir, 'm') };
    const deps = { roots, now: () => NOW, measure: async () => ({ bytes: 0, missing: true, errorCount: 0 }), listSessions: async () => [], countVersions: async () => 0 };
    const failing = await runScan({ ...deps, models: async () => { throw new Error('boom'); } }, new AbortController().signal);
    assert.equal(failing.models, undefined, 'a model scan failure must not break the storage scan');
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

main().then(() => console.log('storage verification passed')).catch((error) => { console.error(error); process.exit(1); });
