import { createHash } from 'crypto';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { fileURLToPath } from 'url';

const ROUTE_CHILD_FLAG = '--route-child';
const QUICK = process.argv.includes('--quick');
const ROUTE_CHILD = process.argv.includes(ROUTE_CHILD_FLAG);
const HTTP_MATRIX = process.argv.includes('--http-matrix');
const SERVER_RUNTIME = optionalArg('--server-runtime') || process.execPath;
const LARGE_SESSION_IDS = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
] as const;

interface Fixture {
  root: string;
  home: string;
  stateRoot: string;
  sessionsDir: string;
  slug: string;
  sourceRolloutCount: number;
  largeSessionIds: readonly [string, string];
  largeBytes: number;
  digest: string;
}

interface Sample {
  label: string;
  ms: number;
}

function writeResult(value: unknown) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

function rounded(value: number): number {
  return Number(value.toFixed(2));
}

function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
}

function summary(samples: Sample[]) {
  const values = samples.map((sample) => sample.ms);
  return {
    count: values.length,
    minMs: rounded(Math.min(...values)),
    p50Ms: rounded(percentile(values, 0.5)),
    p95Ms: rounded(percentile(values, 0.95)),
    maxMs: rounded(Math.max(...values)),
  };
}

function measure<T>(label: string, work: () => T): { sample: Sample; value: T } {
  const started = performance.now();
  const value = work();
  return { sample: { label, ms: performance.now() - started }, value };
}

async function measureEventLoop<T>(work: () => T): Promise<{ value: T; delayMs: number }> {
  const started = performance.now();
  const timer = new Promise<number>((resolve) => setTimeout(() => resolve(performance.now() - started), 0));
  const value = work();
  return { value, delayMs: await timer };
}

function fixtureCwd(index: number): string {
  return '/fixture/codex-perf/project-' + String(index).padStart(5, '0');
}

function cwdToSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function rolloutPath(sessionsDir: string, sessionId: string): string {
  return path.join(sessionsDir, '2026', '09', 'rollout-2026-09-15-' + sessionId + '.jsonl');
}

function sessionId(index: number): string {
  return '00000000-0000-4000-8000-' + index.toString(16).padStart(12, '0');
}

function headerEntries(id: string, cwd: string, label: string): unknown[] {
  return [
    { timestamp: '2026-09-15T00:00:00.000Z', type: 'turn_context', payload: { cwd, session_id: id, model: 'fixture-codex-model' } },
    { timestamp: '2026-09-15T00:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: label + ' user prompt' }] } },
    { timestamp: '2026-09-15T00:00:02.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: label + ' assistant reply' }] } },
    { timestamp: '2026-09-15T00:00:03.000Z', type: 'event_msg', payload: { type: 'task_complete', turn_id: 'fixture-turn-' + id.slice(-4) } },
  ];
}

function writeJsonl(filePath: string, entries: unknown[]) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n', 'utf8');
}

function writeLargeRollout(filePath: string, id: string, cwd: string, targetBytes: number) {
  const prefix = headerEntries(id, cwd, 'large').map((entry) => JSON.stringify(entry)).join('\n') + '\n';
  const filler = JSON.stringify({
    timestamp: '2026-09-15T00:00:04.000Z',
    type: 'event_msg',
    payload: { type: 'fixture_noise', text: 'x'.repeat(4_000) },
  }) + '\n';
  const count = Math.max(1, Math.ceil((targetBytes - Buffer.byteLength(prefix, 'utf8')) / Buffer.byteLength(filler, 'utf8')));
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, prefix + filler.repeat(count), 'utf8');
}

function fixtureDigest(sessionsDir: string): string {
  const rows: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) rows.push(path.relative(sessionsDir, full) + ':' + fs.statSync(full).size);
    }
  };
  walk(sessionsDir);
  return createHash('sha256').update(rows.sort().join('\n')).digest('hex');
}

function fileDigest(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function currentBuildProvenance(): {
  readonly buildId: string;
  readonly routeArtifact: { readonly path: string; readonly sha256: string };
  readonly measuredSourceSha256: string;
  readonly harnessSha256: string;
} {
  const root = process.cwd();
  const buildIdPath = path.join(root, '.next', 'BUILD_ID');
  const routeArtifactPath = path.join(root, '.next', 'server', 'app', 'api', 'session', '[slug]', '[sessionId]', 'route.js');
  const measuredInputs = [
    'app/api/session/[slug]/[sessionId]/route.ts',
    'lib/engines/codex.ts',
    'lib/engines/session-directory.ts',
    'lib/session-settings.ts',
    'lib/codex-turn-claims.ts',
  ];
  if (!fs.existsSync(buildIdPath) || !fs.existsSync(routeArtifactPath)) {
    throw new Error('The current Next build is missing the measured session-route artifact.');
  }
  const digest = createHash('sha256');
  for (const relativePath of measuredInputs) {
    digest.update(relativePath);
    digest.update('\0');
    digest.update(fs.readFileSync(path.join(root, relativePath)));
    digest.update('\0');
  }
  return {
    buildId: fs.readFileSync(buildIdPath, 'utf8').trim(),
    routeArtifact: { path: path.relative(root, routeArtifactPath), sha256: fileDigest(routeArtifactPath) },
    measuredSourceSha256: digest.digest('hex'),
    harnessSha256: fileDigest(fileURLToPath(import.meta.url)),
  };
}

function createFixture(metadataRows: number, largeBytes: number): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-perf-'));
  const home = path.join(root, 'fixture-home');
  const stateRoot = path.join(root, 'fixture-state');
  const sessionsDir = path.join(home, '.codex', 'sessions');
  fs.mkdirSync(stateRoot, { recursive: true });
  for (let index = 0; index < metadataRows; index += 1) {
    const id = sessionId(index + 10);
    const filePath = rolloutPath(sessionsDir, id);
    writeJsonl(filePath, headerEntries(id, fixtureCwd(index), 'metadata-' + index));
    const timestamp = new Date(Date.UTC(2026, 8, 1, 0, 0, index % 60, Math.floor(index / 60)));
    fs.utimesSync(filePath, timestamp, timestamp);
  }
  if (largeBytes > 0) {
    writeLargeRollout(rolloutPath(sessionsDir, LARGE_SESSION_IDS[0]), LARGE_SESSION_IDS[0], fixtureCwd(metadataRows + 1), largeBytes);
    writeLargeRollout(rolloutPath(sessionsDir, LARGE_SESSION_IDS[1]), LARGE_SESSION_IDS[1], fixtureCwd(metadataRows + 2), largeBytes);
  }
  return {
    root,
    home,
    stateRoot,
    sessionsDir,
    slug: cwdToSlug(fixtureCwd(metadataRows + 1)),
    sourceRolloutCount: metadataRows + (largeBytes > 0 ? LARGE_SESSION_IDS.length : 0),
    largeSessionIds: LARGE_SESSION_IDS,
    largeBytes,
    digest: fixtureDigest(sessionsDir),
  };
}

function assertFixtureIntegrity(fixture: Fixture, label: string): void {
  const target = rolloutPath(fixture.sessionsDir, fixture.largeSessionIds[0]);
  if (!fs.existsSync(target)) throw new Error(label + ' target rollout is missing');
  const targetBytes = fs.statSync(target).size;
  if (fixture.largeBytes > 0 && targetBytes < fixture.largeBytes) {
    throw new Error(label + ' target rollout shrank to ' + String(targetBytes) + ' bytes');
  }
  const digest = fixtureDigest(fixture.sessionsDir);
  if (digest !== fixture.digest) throw new Error(label + ' fixture digest changed before measurement');
}

function cleanupFixture(fixture: Fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true });
}

function appendFixtureBytes(filePath: string, bytes: number) {
  const line = JSON.stringify({
    timestamp: '2026-09-15T00:00:05.000Z',
    type: 'event_msg',
    payload: { type: 'fixture_append', text: 'a'.repeat(Math.max(1, bytes - 200)) },
  }) + '\n';
  fs.appendFileSync(filePath, line, 'utf8');
}

function rewriteFixture(filePath: string, id: string, cwd: string) {
  writeJsonl(filePath, headerEntries(id, cwd, 'rewritten'));
  const timestamp = new Date(Date.now() + 1_000);
  fs.utimesSync(filePath, timestamp, timestamp);
}

function patchHomedir(home: string): () => void {
  const homeApi = os as unknown as { homedir: () => string };
  const original = homeApi.homedir;
  homeApi.homedir = () => home;
  return () => {
    homeApi.homedir = original;
  };
}

function requiredArg(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : '';
  if (!value) throw new Error('Missing ' + name);
  return value;
}

function optionalArg(name: string): string | null {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : '';
  if (!value) return null;
  if (!path.isAbsolute(value) || !fs.statSync(value).isFile()) {
    throw new Error(name + ' must name an absolute executable file');
  }
  return value;
}

function runtimeVersion(executable: string): string {
  const result = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 10_000 });
  if (result.status !== 0) throw new Error('Could not read server runtime version for ' + executable);
  return String(result.stdout || '').trim();
}

function createRolloutTraceHook(fixture: Fixture): { hookPath: string; tracePath: string; clockPath: string } {
  const hookPath = path.join(fixture.root, 'rollout-fs-trace.cjs');
  const tracePath = path.join(fixture.root, 'rollout-fs-trace.jsonl');
  const clockPath = path.join(fixture.root, 'rollout-clock-offset-ms');
  fs.writeFileSync(tracePath, '');
  fs.writeFileSync(clockPath, '0');
  fs.writeFileSync(hookPath, [
    "const fs = require('fs');",
    "const path = require('path');",
    "const sessionsRoot = path.resolve(process.env.CORTEX_ROLLOUT_TRACE_ROOT || '');",
    "const tracePath = process.env.CORTEX_ROLLOUT_TRACE_FILE || '';",
    'const append = fs.appendFileSync.bind(fs);',
    'function underSessions(value) {',
    "  return typeof value === 'string' && sessionsRoot && (path.resolve(value) === sessionsRoot || path.resolve(value).startsWith(sessionsRoot + path.sep));",
    '}',
    'function bytes(value) {',
    "  return typeof value === 'string' ? Buffer.byteLength(value, 'utf8') : value && typeof value.byteLength === 'number' ? value.byteLength : 0;",
    '}',
    'function record(kind, filePath, size) {',
    '  if (!tracePath || !underSessions(filePath)) return;',
    "  append(tracePath, JSON.stringify({ kind, filePath: path.relative(sessionsRoot, filePath), bytes: size || 0 }) + '\\n');",
    '}',
    'globalThis.__cortexSessionPerformanceProbe = function(kind) {',
    '  if (!tracePath) return;',
    "  append(tracePath, JSON.stringify({ kind, filePath: '', bytes: 0 }) + '\\n');",
    '};',
    'globalThis.__cortexSessionPerformanceNow = function() {',
    "  const clockPath = process.env.CORTEX_ROLLOUT_CLOCK_FILE || '';",
    "  if (!clockPath) return Date.now();",
    "  const offset = Number(fs.readFileSync(clockPath, 'utf8'));",
    '  return Date.now() + (Number.isFinite(offset) ? offset : 0);',
    '};',
    'const readFileSync = fs.readFileSync.bind(fs);',
    'fs.readFileSync = function(filePath, ...args) {',
    '  const result = readFileSync(filePath, ...args);',
    "  if (typeof filePath === 'string') record('readFileSync', filePath, bytes(result));",
    '  return result;',
    '};',
    'const descriptors = new Map();',
    'const openSync = fs.openSync.bind(fs);',
    'fs.openSync = function(filePath, ...args) {',
    '  const fd = openSync(filePath, ...args);',
    "  if (typeof filePath === 'string') descriptors.set(fd, filePath);",
    '  return fd;',
    '};',
    'const readSync = fs.readSync.bind(fs);',
    'fs.readSync = function(fd, ...args) {',
    '  const result = readSync(fd, ...args);',
    "  if (result && descriptors.has(fd)) record('readSync', descriptors.get(fd), result);",
    '  return result;',
    '};',
    'const closeSync = fs.closeSync.bind(fs);',
    'fs.closeSync = function(fd) { descriptors.delete(fd); return closeSync(fd); };',
    'const statSync = fs.statSync.bind(fs);',
    'fs.statSync = function(filePath, ...args) {',
    '  const result = statSync(filePath, ...args);',
    "  if (typeof filePath === 'string') record('statSync', filePath, 0);",
    '  return result;',
    '};',
    'const readdirSync = fs.readdirSync.bind(fs);',
    'fs.readdirSync = function(filePath, ...args) {',
    '  const result = readdirSync(filePath, ...args);',
    "  if (typeof filePath === 'string') record('readdirSync', filePath, 0);",
    '  return result;',
    '};',
    '',
  ].join('\n'));
  return { hookPath, tracePath, clockPath };
}

function readRolloutTrace(tracePath: string): { readonly reads: number; readonly bytes: number; readonly stats: number; readonly readdirs: number; readonly normalizations: number } {
  const entries = fs.readFileSync(tracePath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { kind?: unknown; bytes?: unknown });
  return {
    reads: entries.filter((entry) => entry.kind === 'readFileSync' || entry.kind === 'readSync').length,
    bytes: entries.reduce((total, entry) => total + ((entry.kind === 'readFileSync' || entry.kind === 'readSync') && typeof entry.bytes === 'number' ? entry.bytes : 0), 0),
    stats: entries.filter((entry) => entry.kind === 'statSync').length,
    readdirs: entries.filter((entry) => entry.kind === 'readdirSync').length,
    normalizations: entries.filter((entry) => entry.kind === 'codex_normalize').length,
  };
}

async function measureRoute(handler: any, endpoint: string, etag?: string | null) {
  const started = performance.now();
  const timer = new Promise<number>((resolve) => setTimeout(() => resolve(performance.now() - started), 0));
  const url = new URL(endpoint);
  const parts = url.pathname.split('/');
  const response = await handler(
    new Request(endpoint, { headers: etag ? { 'If-None-Match': etag } : undefined }),
    { params: Promise.resolve({ slug: decodeURIComponent(parts.at(-2) || ''), sessionId: decodeURIComponent(parts.at(-1) || '') }) },
  );
  const body = await response.arrayBuffer();
  return {
    status: response.status,
    ms: rounded(performance.now() - started),
    eventLoopDelayMs: rounded(await timer),
    etag: response.headers.get('etag'),
    responseBytes: body.byteLength,
  };
}

async function runRouteChild() {
  const home = requiredArg('--home');
  const stateRoot = requiredArg('--state-root');
  const slug = requiredArg('--slug');
  const id = requiredArg('--session-id');
  const restoreHome = patchHomedir(home);
  const originalStateRoot = process.env.CORTEX_PROJECT_DIR;
  process.env.CORTEX_PROJECT_DIR = stateRoot;
  const fsAny = fs as any;
  const originalRead = fsAny.readSync;
  const originalReadFile = fsAny.readFileSync;
  let readSyncBytes = 0;
  let readFileBytes = 0;
  fsAny.readSync = (...args: any[]) => {
    const count = originalRead(...args);
    readSyncBytes += Math.max(0, count);
    return count;
  };
  fsAny.readFileSync = (...args: any[]) => {
    const result = originalReadFile(...args);
    readFileBytes += typeof result === 'string' ? Buffer.byteLength(result, 'utf8') : result.byteLength;
    return result;
  };
  try {
    const route = await import('@/app/api/session/[slug]/[sessionId]/route');
    const endpoint = 'http://127.0.0.1/api/session/' + encodeURIComponent(slug) + '/' + encodeURIComponent(id) + '?provider=codex&limit=100';
    const first = await measureRoute(route.GET, endpoint);
    const firstCounts = { readSyncBytes, readFileBytes };
    readSyncBytes = 0;
    readFileBytes = 0;
    const unchanged = await measureRoute(route.GET, endpoint, first.etag);
    const dbPath = path.join(home, '.codex', 'state_9.sqlite');
    execFileSync('sqlite3', [
      dbPath,
      "create table threads (id TEXT PRIMARY KEY, name TEXT); insert into threads (id, name) values ('" + id + "', 'Fixture renamed title');",
    ], { timeout: 10_000 });
    readSyncBytes = 0;
    readFileBytes = 0;
    const titleChanged = await measureRoute(route.GET, endpoint, first.etag);
    if (titleChanged.status !== 200) throw new Error('A changed Codex title must invalidate the previous ETag');
    fs.writeFileSync(path.join(stateRoot, 'session-settings.json'), JSON.stringify({ [id]: { permissionMode: 'full' } }));
    readSyncBytes = 0;
    readFileBytes = 0;
    const settingsChanged = await measureRoute(route.GET, endpoint, titleChanged.etag);
    if (settingsChanged.status !== 200) throw new Error('Changed session settings must invalidate the previous ETag');
    readSyncBytes = 0;
    readFileBytes = 0;
    const inProcessSamples: Sample[] = [];
    const inProcessRuns: ReturnType<typeof summary>[] = [];
    for (let index = 0; index < 5; index += 1) {
      const warmup = await measureRoute(route.GET, endpoint, settingsChanged.etag);
      if (warmup.status !== 304 || warmup.responseBytes !== 0) {
        throw new Error('In-process conditional warmup ' + String(index + 1) + ' was not an empty 304');
      }
    }
    for (let run = 1; run <= 3; run += 1) {
      const runSamples: Sample[] = [];
      for (let request = 1; request <= 100; request += 1) {
        const warm = await measureRoute(route.GET, endpoint, settingsChanged.etag);
        if (warm.status !== 304 || warm.responseBytes !== 0) {
          throw new Error('In-process warm request ' + String(run) + '/' + String(request) + ' was not an empty 304');
        }
        const sample = { label: 'warm-in-process-' + String(run) + '-' + String(request), ms: warm.ms };
        inProcessSamples.push(sample);
        runSamples.push(sample);
      }
      inProcessRuns.push(summary(runSamples));
    }
    const inProcessSummary = summary(inProcessSamples);
    if (inProcessSummary.p95Ms > 20) {
      throw new Error('Warm in-process p95 ' + String(inProcessSummary.p95Ms) + 'ms exceeds K04 20ms');
    }
    if (readSyncBytes !== 0 || readFileBytes !== 0) {
      throw new Error('Warm in-process 304 path read transcript bytes');
    }
    writeResult({
      type: 'route',
      first: { ...first, ...firstCounts },
      warmInProcess: {
        warmups: 5,
        runs: 3,
        requestsPerRun: 100,
        summary: inProcessSummary,
        runSummaries: inProcessRuns,
        readSyncBytes,
        readFileBytes,
      },
    });
  } finally {
    fsAny.readSync = originalRead;
    fsAny.readFileSync = originalReadFile;
    restoreHome();
    if (originalStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
    else process.env.CORTEX_PROJECT_DIR = originalStateRoot;
  }
}

async function readerBaseline() {
  const module = await import('@/lib/engines/codex');
  const rows = QUICK ? [240] : [240, 1_000, 10_000];
  const reports: unknown[] = [];
  for (const count of rows) {
    const fixture = createFixture(count, 0);
    try {
      const reader = module.createCodexRolloutReader(fixture.sessionsDir);
      const samples: Sample[] = [];
      let visibleSessionCount = 0;
      for (let run = 0; run < 3; run += 1) {
        reader.invalidate();
        const measured = measure('list-cold-' + (run + 1), () => reader.listProjects());
        samples.push(measured.sample);
        visibleSessionCount = measured.value.reduce((sum, project) => sum + project.sessions.length, 0);
      }
      const warm = measure('list-warm', () => reader.listProjects());
      samples.push(warm.sample);
      if (visibleSessionCount === 0 || visibleSessionCount > 500) throw new Error('Unexpected visible session count ' + visibleSessionCount);
      reports.push({
        sourceRolloutCount: fixture.sourceRolloutCount,
        visibleSessionCount,
        truncatedByCurrentLimit: fixture.sourceRolloutCount > visibleSessionCount,
        fixtureDigest: fixture.digest,
        listSummary: summary(samples),
      });
    } finally {
      cleanupFixture(fixture);
    }
  }
  return reports;
}

async function transcriptBaseline() {
  const largeBytes = QUICK ? 8 * 1024 * 1024 : 56 * 1024 * 1024;
  const fixture = createFixture(240, largeBytes);
  // Route/HTTP measurements need an untouched large target. The append/rewrite
  // reader fixture below deliberately shrinks its target and cannot serve both.
  const routeFixture = createFixture(QUICK ? 240 : 10_000, largeBytes);
  const module = await import('@/lib/engines/codex');
  try {
    const reader = module.createCodexRolloutReader(fixture.sessionsDir);
    const id = fixture.largeSessionIds[0];
    const filePath = rolloutPath(fixture.sessionsDir, id);
    const cold = measure('read-cold', () => reader.readSession(fixture.slug, id));
    const warm = measure('read-warm', () => reader.readSession(fixture.slug, id));
    appendFixtureBytes(filePath, 64 * 1024);
    const appended = await measureEventLoop(() => reader.readSession(fixture.slug, id));
    rewriteFixture(filePath, id, fixtureCwd(241));
    const rewritten = measure('read-after-rewrite', () => reader.readSession(fixture.slug, id));
    if (!cold.value.messages.length || !rewritten.value.messages.length) throw new Error('Large fixture transcript was not parsed');
    return {
      fixture,
      routeFixture,
      report: {
        sourceRolloutCount: fixture.sourceRolloutCount,
        fixtureDigest: fixture.digest,
        parseMessageCounts: {
          cold: cold.value.messages.length,
          warm: warm.value.messages.length,
          afterAppend: appended.value.messages.length,
          afterRewrite: rewritten.value.messages.length,
        },
        samples: [
          { ...cold.sample, ms: rounded(cold.sample.ms) },
          { ...warm.sample, ms: rounded(warm.sample.ms) },
          { label: 'read-after-append', ms: rounded(appended.delayMs) },
          { ...rewritten.sample, ms: rounded(rewritten.sample.ms) },
        ],
      },
    };
  } catch (error) {
    cleanupFixture(fixture);
    cleanupFixture(routeFixture);
    throw error;
  }
}

async function streamBaseline() {
  const reducer = await import('@/lib/session-stream-reducer');
  const stream = (name: string) => {
    const events: any[] = [{ type: 'turn', turnId: 'fixture-' + name }];
    for (let index = 0; index < 500; index += 1) {
      events.push({ type: 'delta', text: name + '-' + index + ' ' });
      if (index % 125 === 0) events.push({ type: 'tool', name: 'fixture_tool', id: name + '-tool-' + index, input: { index } });
      if (index % 200 === 0) events.push({ type: 'thinking', text: 'fixture thinking ' + index });
    }
    events.push({ type: 'done', reply: 'fixture done', sessionId: 'fixture-' + name, slug: '-fixture' });
    return events;
  };
  const streams = [stream('a'), stream('b')];
  const digest = (events: any[]) => {
    let state = reducer.createInitialSessionStreamState();
    for (const event of events) state = reducer.applySessionStreamEvent(state, event, '/api/session/fixture').state;
    return createHash('sha256').update(JSON.stringify(state)).digest('hex');
  };
  const samples: Sample[] = [];
  for (let run = 0; run < 3; run += 1) {
    const measured = await measureEventLoop(() => digest([...streams[0], ...streams[1]]));
    samples.push({ label: 'two-stream-' + (run + 1), ms: measured.delayMs });
  }
  return {
    totalEvents: streams[0].length + streams[1].length,
    digestA: digest(streams[0]),
    digestB: digest(streams[1]),
    eventLoopSummary: summary(samples),
    rendererStatus: 'PENDING',
    rendererReason: 'S07 owns React commit and input-to-paint profiling. This lane measures protocol work only.',
  };
}

function routeBaseline(fixture: Fixture) {
  assertFixtureIntegrity(fixture, 'in-process route');
  const child = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), ROUTE_CHILD_FLAG, '--home', fixture.home, '--state-root', fixture.stateRoot, '--slug', fixture.slug, '--session-id', fixture.largeSessionIds[0]],
    { encoding: 'utf8' },
  );
  if (child.status !== 0) throw new Error('Route baseline child failed: ' + String(child.stderr || child.error || '').slice(0, 1_000));
  const line = String(child.stdout || '').trim().split('\n').at(-1);
  if (!line) throw new Error('Route baseline child produced no JSON');
  return JSON.parse(line);
}

function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a local HTTP port'));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    const timeout = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await waitForExit(child, 5_000);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await waitForExit(child, 5_000);
  }
}

function waitForSqliteReaderReady(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for SQLite WAL reader')), 5_000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error('SQLite WAL reader exited early (' + String(code) + ')'));
    });
    child.stdout?.once('data', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

async function waitForServer(port: number, output: () => string): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = net.createConnection({ host: '127.0.0.1', port });
        const timeout = setTimeout(() => {
          socket.destroy();
          reject(new Error('connection timeout'));
        }, 1_000);
        socket.once('connect', () => {
          clearTimeout(timeout);
          socket.end();
          resolve();
        });
        socket.once('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out starting local Next server: ' + lastError + '\n' + output().slice(-2_000));
}

async function fetchRoute(endpoint: string, etag?: string | null) {
  const started = performance.now();
  const response = await fetch(endpoint, {
    headers: etag ? { 'If-None-Match': etag } : undefined,
  });
  const body = await response.text();
  return {
    status: response.status,
    ms: performance.now() - started,
    etag: response.headers.get('etag'),
    body,
  };
}

async function httpRepresentationMatrix(fixture: Fixture) {
  assertFixtureIntegrity(fixture, 'local HTTP');
  const build = currentBuildProvenance();
  const id = fixture.largeSessionIds[0];
  const targetPath = rolloutPath(fixture.sessionsDir, id);
  const targetTimestamp = new Date('2026-09-15T00:00:00.000Z');
  fs.utimesSync(targetPath, targetTimestamp, targetTimestamp);
  const targetBytes = fs.statSync(targetPath).size;
  const dbPath = path.join(fixture.home, '.codex', 'state_9.sqlite');
  const sqliteWrapperDir = path.join(fixture.root, 'sqlite-wrapper');
  const sqliteQueryLog = path.join(sqliteWrapperDir, 'queries.log');
  const rolloutTrace = createRolloutTraceHook(fixture);
  const realSqlite = execFileSync('which', ['sqlite3'], { encoding: 'utf8', timeout: 10_000 }).trim();
  if (!realSqlite) throw new Error('sqlite3 is required for the active-WAL HTTP matrix');
  fs.mkdirSync(sqliteWrapperDir, { recursive: true });
  const sqliteWrapper = path.join(sqliteWrapperDir, 'sqlite3');
  fs.writeFileSync(sqliteWrapper, [
    '#!/bin/sh',
    'printf "query\\n" >> "$CORTEX_SQLITE_QUERY_LOG"',
    'exec "$CORTEX_REAL_SQLITE3" "$@"',
    '',
  ].join('\n'), { mode: 0o755 });
  const sqliteQueryCount = () => {
    try {
      return fs.readFileSync(sqliteQueryLog, 'utf8').trim().split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  const resetSqliteQueryCount = () => fs.writeFileSync(sqliteQueryLog, '');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.rmSync(path.join(fixture.stateRoot, 'session-settings.json'), { force: true });
  for (const candidate of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
    fs.rmSync(candidate, { force: true });
  }
  execFileSync('sqlite3', [
    dbPath,
    "PRAGMA journal_mode=WAL; CREATE TABLE threads (id TEXT PRIMARY KEY, name TEXT); "
      + "INSERT INTO threads (id, name) VALUES ('" + id + "', 'Fixture initial title');",
  ], { timeout: 10_000, stdio: 'ignore' });

  const port = await freeLocalPort();
  const endpoint = 'http://127.0.0.1:' + port
    + '/api/session/' + encodeURIComponent(fixture.slug) + '/' + encodeURIComponent(id)
    + '?provider=codex&limit=100';
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!fs.existsSync(nextBin)) throw new Error('Missing Next runtime; run bun install before --http-matrix');
  const output: string[] = [];
  const server = spawn(SERVER_RUNTIME, [nextBin, 'start', '-p', String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOME: fixture.home,
      CORTEX_PROJECT_DIR: fixture.stateRoot,
      CORTEX_REAL_SQLITE3: realSqlite,
      CORTEX_SQLITE_QUERY_LOG: sqliteQueryLog,
      CORTEX_ROLLOUT_TRACE_ROOT: fixture.sessionsDir,
      CORTEX_ROLLOUT_TRACE_FILE: rolloutTrace.tracePath,
      CORTEX_ROLLOUT_CLOCK_FILE: rolloutTrace.clockPath,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${rolloutTrace.hookPath}`].filter(Boolean).join(' '),
      PATH: sqliteWrapperDir + path.delimiter + (process.env.PATH || ''),
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const capture = (chunk: Buffer) => {
    output.push(chunk.toString('utf8'));
    while (output.length > 40) output.shift();
  };
  server.stdout?.on('data', capture);
  server.stderr?.on('data', capture);

  let reader: ChildProcess | null = null;
  try {
    await waitForServer(port, () => output.join(''));
    const initial = await fetchRoute(endpoint);
    if (initial.status !== 200 || !initial.etag) throw new Error('Initial local HTTP representation was not cacheable');
    const initialMeasurement = {
      status: initial.status,
      ms: rounded(initial.ms),
      responseBytes: Buffer.byteLength(initial.body, 'utf8'),
      etag: initial.etag,
    };
    let etag = initial.etag;

    const coldRolloutTrace = readRolloutTrace(rolloutTrace.tracePath);
    if (coldRolloutTrace.reads < 1 || coldRolloutTrace.bytes < targetBytes || coldRolloutTrace.normalizations < 1) {
      throw new Error('Rollout trace positive control did not observe the cold parser path');
    }

    fs.writeFileSync(rolloutTrace.tracePath, '');
    for (let index = 0; index < 5; index += 1) {
      const warmup = await fetchRoute(endpoint, etag);
      if (warmup.status !== 304) throw new Error('Warmup conditional request ' + String(index + 1) + ' was not 304');
    }
    resetSqliteQueryCount();

    const samples: Sample[] = [];
    const runSummaries: ReturnType<typeof summary>[] = [];
    for (let run = 1; run <= 3; run += 1) {
      const runSamples: Sample[] = [];
      for (let request = 1; request <= 100; request += 1) {
        const response = await fetchRoute(endpoint, etag);
        if (response.status !== 304 || response.body.length !== 0) {
          throw new Error('Warm HTTP request ' + String(run) + '/' + String(request) + ' was not an empty 304');
        }
        const sample = { label: 'warm-http-' + String(run) + '-' + String(request), ms: response.ms };
        samples.push(sample);
        runSamples.push(sample);
      }
      runSummaries.push(summary(runSamples));
    }
    const warmSummary = summary(samples);
    if (warmSummary.p95Ms > 50) {
      throw new Error('Warm local HTTP p95 ' + String(warmSummary.p95Ms) + 'ms exceeds K04 50ms');
    }
    const warmTitleQueries = sqliteQueryCount();
    if (warmTitleQueries !== 0) {
      throw new Error('Warm local HTTP requests queried the Codex title index ' + String(warmTitleQueries) + ' times');
    }
    const warmRolloutTrace = readRolloutTrace(rolloutTrace.tracePath);
    if (warmRolloutTrace.reads !== 0 || warmRolloutTrace.bytes !== 0 || warmRolloutTrace.normalizations !== 0) {
      throw new Error('Warm local HTTP requests read or normalized a rollout');
    }

    reader = spawn('sqlite3', [dbPath], { stdio: ['pipe', 'pipe', 'ignore'] });
    reader.stdin?.write('BEGIN; SELECT name FROM threads WHERE id = \'' + id + '\';\n');
    await waitForSqliteReaderReady(reader);
    execFileSync('sqlite3', [
      dbPath,
      "PRAGMA wal_autocheckpoint=0; UPDATE threads SET name = 'Fixture active WAL title' WHERE id = '" + id + "';",
    ], { timeout: 10_000, stdio: 'ignore' });
    const walPath = dbPath + '-wal';
    if (!fs.existsSync(walPath) || fs.statSync(walPath).size <= 0) {
      throw new Error('Fixture did not retain an active SQLite WAL');
    }
    resetSqliteQueryCount();
    const walEtag = etag;
    const walChanged = await fetchRoute(endpoint, etag);
    if (
      walChanged.status !== 200
      || !walChanged.etag
      || walChanged.etag === walEtag
      || !walChanged.body.includes('Fixture active WAL title')
    ) {
      throw new Error('Active WAL title change did not invalidate the HTTP representation');
    }
    if (sqliteQueryCount() !== 1) throw new Error('Active WAL title refresh must query the title index exactly once');
    etag = walChanged.etag;
    const walStable = await fetchRoute(endpoint, etag);
    if (walStable.status !== 304 || sqliteQueryCount() !== 1) {
      throw new Error('Fresh ETag after an active WAL title change was not a query-free 304');
    }

    const settingsPath = path.join(fixture.stateRoot, 'session-settings.json');
    const settingsTempPath = settingsPath + '.matrix-temp';
    fs.writeFileSync(settingsTempPath, JSON.stringify({
      [id]: { permissionMode: 'full' },
    }));
    fs.renameSync(settingsTempPath, settingsPath);
    resetSqliteQueryCount();
    const settingsEtag = etag;
    const settingsChanged = await fetchRoute(endpoint, etag);
    if (
      settingsChanged.status !== 200
      || !settingsChanged.etag
      || settingsChanged.etag === settingsEtag
      || !settingsChanged.body.includes('"permissionMode":"full"')
    ) {
      throw new Error('Settings change did not invalidate the HTTP representation');
    }
    if (sqliteQueryCount() !== 0) throw new Error('Settings-only mutation must not query the Codex title index');
    const settingsStable = await fetchRoute(endpoint, settingsChanged.etag);
    if (settingsStable.status !== 304 || sqliteQueryCount() !== 0) {
      throw new Error('Fresh ETag after settings mutation was not a title-query-free 304');
    }

    const pageSelector = await fetchRoute(endpoint.replace('limit=100', 'limit=1'), settingsChanged.etag);
    if (pageSelector.status !== 200 || !pageSelector.etag || pageSelector.etag === settingsChanged.etag) {
      throw new Error('A changed page selector must invalidate the session representation ETag');
    }
    const pageBefore = await fetchRoute(endpoint.replace('limit=100', 'limit=1&before=1'), pageSelector.etag);
    if (pageBefore.status !== 200 || !pageBefore.etag || pageBefore.etag === pageSelector.etag || !pageBefore.body.includes('"pageEnd":1')) {
      throw new Error('A changed page cursor must invalidate the session representation ETag');
    }

    const sourcePath = targetPath;
    const identityBefore = fs.statSync(sourcePath);
    const replacementPath = `${sourcePath}.replacement`;
    const replacementBytes = fs.readFileSync(sourcePath);
    const replacementOffset = replacementBytes.indexOf(Buffer.from('fixture_noise'));
    if (replacementOffset < 0) throw new Error('The representation fixture cannot create a same-size replacement');
    replacementBytes[replacementOffset] = 'F'.charCodeAt(0);
    fs.writeFileSync(replacementPath, replacementBytes);
    fs.utimesSync(replacementPath, identityBefore.atime, identityBefore.mtime);
    fs.renameSync(replacementPath, sourcePath);
    const identityAfter = fs.statSync(sourcePath);
    if (identityAfter.size !== identityBefore.size || identityAfter.mtimeMs !== identityBefore.mtimeMs || identityAfter.ino === identityBefore.ino) {
      throw new Error('The representation fixture failed to create a same-size, same-mtime atomic replacement');
    }
    const identityChanged = await fetchRoute(endpoint, settingsChanged.etag);
    if (identityChanged.status !== 200 || !identityChanged.etag || identityChanged.etag === settingsChanged.etag) {
      throw new Error('A same-size, same-mtime atomic source replacement must invalidate the previous session representation');
    }

    const rewrittenCwd = fixtureCwd(fixture.sourceRolloutCount - 1).replaceAll('-', '_');
    rewriteFixture(sourcePath, id, rewrittenCwd);
    const cwdChanged = await fetchRoute(endpoint, identityChanged.etag);
    if (
      cwdChanged.status !== 200
      || !cwdChanged.etag
      || cwdChanged.etag === identityChanged.etag
      || !cwdChanged.body.includes(`"cwd":"${rewrittenCwd}"`)
    ) {
      throw new Error('A same-slug cwd rewrite must invalidate the previous session representation');
    }

    fs.appendFileSync(sourcePath, `${JSON.stringify({
      timestamp: '2026-09-15T00:00:04.000Z',
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'fixture-lifecycle-turn' },
    })}\n`);
    const lifecycleChanged = await fetchRoute(endpoint, cwdChanged.etag);
    if (
      lifecycleChanged.status !== 200
      || !lifecycleChanged.etag
      || lifecycleChanged.etag === cwdChanged.etag
      || !lifecycleChanged.body.includes('"activeTurn":true')
    ) {
      throw new Error('A fresh active-turn lifecycle row must invalidate the previous session representation');
    }

    const claimsPath = path.join(fixture.stateRoot, '.codex-turn-claims.json');
    fs.writeFileSync(claimsPath, JSON.stringify({
      [id]: { pid: 0x7ffffffe, startedAt: Date.now() },
    }));
    const ownerExited = await fetchRoute(endpoint, lifecycleChanged.etag);
    if (
      ownerExited.status !== 200
      || !ownerExited.etag
      || ownerExited.etag === lifecycleChanged.etag
      || !ownerExited.body.includes('"activeTurn":false')
    ) {
      throw new Error('A dead Cortex turn owner must invalidate cached active lifecycle state');
    }

    fs.writeFileSync(claimsPath, '{}');
    fs.appendFileSync(sourcePath, `${JSON.stringify({
      timestamp: '2026-09-15T00:00:05.000Z',
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'fixture-expiry-turn' },
    })}\n`);
    const activeBeforeExpiry = await fetchRoute(endpoint, ownerExited.etag);
    if (activeBeforeExpiry.status !== 200 || !activeBeforeExpiry.etag || !activeBeforeExpiry.body.includes('"activeTurn":true')) {
      throw new Error('A fresh external active turn must remain active before its lease expires');
    }
    fs.writeFileSync(rolloutTrace.clockPath, String(31 * 60 * 1000));
    const expired = await fetchRoute(endpoint, activeBeforeExpiry.etag);
    fs.writeFileSync(rolloutTrace.clockPath, '0');
    if (
      expired.status !== 200
      || !expired.etag
      || expired.etag === activeBeforeExpiry.etag
      || !expired.body.includes('"activeTurn":false')
    ) {
      throw new Error('An expired external active-turn lease must invalidate cached lifecycle state');
    }

    fs.rmSync(sourcePath);
    const deleted = await fetchRoute(endpoint, expired.etag);
    if (deleted.status !== 404) throw new Error('A deleted source rollout must not return a cached session representation');

    const nextPackage = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'node_modules', 'next', 'package.json'), 'utf8')) as { version?: unknown };
    return {
      runtime: {
        driver: {
          executable: process.execPath,
          version: process.version,
          bun: process.versions.bun ?? null,
        },
        server: {
          executable: SERVER_RUNTIME,
          version: runtimeVersion(SERVER_RUNTIME),
        },
        next: typeof nextPackage.version === 'string' ? nextPackage.version : null,
      },
      build,
      fixture: {
        sourceRolloutCount: fixture.sourceRolloutCount,
        targetBytes,
        digest: fixture.digest,
      },
      initial: initialMeasurement,
      warmups: 5,
      runs: 3,
      requestsPerRun: 100,
      warmSummary,
      runSummaries,
      titleQueries: { warm: 0, activeWalRefresh: 1, settingsRefresh: 0 },
      rolloutReads: { cold: coldRolloutTrace, warm: warmRolloutTrace },
      activeWal: { retained: true, invalidated: true, freshEtag304: true },
      settingsInvalidated: true,
      representationMutations: {
        pageSelectorInvalidated: true,
        pageCursorInvalidated: true,
        atomicSameSizeMtimeReplacementInvalidated: true,
        sameSlugCwdRewriteInvalidated: true,
        lifecycleInvalidated: true,
        ownerExitInvalidated: true,
        leaseExpiryInvalidated: true,
        sourceDeletionReturnedNotFound: true,
      },
    };
  } finally {
    reader?.stdin?.end();
    if (reader) await stopChild(reader);
    await stopChild(server);
  }
}

if (ROUTE_CHILD) {
  await runRouteChild();
} else {
  const lists = await readerBaseline();
  const transcript = await transcriptBaseline();
  try {
    const route = routeBaseline(transcript.routeFixture);
    const httpMatrix = HTTP_MATRIX ? await httpRepresentationMatrix(transcript.routeFixture) : null;
    const stream = await streamBaseline();
    writeResult({
      ok: true,
      harness: 'session-performance-baseline-v1',
      mode: QUICK ? 'quick' : 'full',
      lists,
      transcript: transcript.report,
      route,
      ...(httpMatrix ? { httpMatrix } : {}),
      stream,
      electronStartupStatus: 'PENDING',
      electronStartupReason: 'S07 and S11 own Electron renderer and packaged startup profiling.',
      realCodexSmokeStatus: 'PENDING',
      realCodexSmokeReason: 'Requires explicit test sessions and is not run by this synthetic verifier.',
    });
  } finally {
    cleanupFixture(transcript.fixture);
    cleanupFixture(transcript.routeFixture);
  }
}
