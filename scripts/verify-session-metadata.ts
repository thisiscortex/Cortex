import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function createSqliteFixture(file: string, sql: string): void {
  const source = "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);try{db.exec(process.argv[2]);}finally{db.close();}";
  const created = spawnSync('node', ['-e', source, file, sql], { encoding: 'utf8' });
  assert.equal(created.status, 0, `SQLite metadata fixture: ${created.stderr || created.error?.message || ''}`);
}

const bunSqliteFallbackRoot = process.env.CORTEX_SQLITE_BUN_FALLBACK_FIXTURE;

if (bunSqliteFallbackRoot) {
  assert.ok((process.versions as { bun?: string }).bun, 'the isolated SQLite fallback fixture must run under Bun');
  for (const executable of ['sqlite3', 'node']) {
    const unavailable = spawnSync(executable, ['--version'], { encoding: 'utf8' });
    assert.equal((unavailable.error as NodeJS.ErrnoException | undefined)?.code, 'ENOENT', `${executable} must be unavailable in the isolated PATH`);
  }
  const codexHome = path.join(bunSqliteFallbackRoot, 'codex-home');
  const codexDb = path.join(codexHome, 'state_5.sqlite');
  const antigravityDb = path.join(bunSqliteFallbackRoot, 'antigravity.db');
  const expectedCwd = path.join(bunSqliteFallbackRoot, 'workspace');
  const digest = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const before = new Map([[codexDb, digest(codexDb)], [antigravityDb, digest(antigravityDb)]]);
  const {
    codexThreadMetadata,
    codexThreadNames,
    codexThreadNamesVerified,
  } = await import('../lib/engines/codex-thread-names');
  const { antigravityDatabaseCwd } = await import('../lib/session-metadata/antigravity');
  const names = codexThreadNames(codexHome);
  assert.equal(names.size, 177, 'Bun fallback must read every named Codex thread');
  assert.equal(names.get('thread-176'), 'Thread 176');
  assert.equal(codexThreadNamesVerified(codexHome), true, 'successful Bun fallback must be verified');
  assert.equal(codexThreadMetadata(codexHome).get('thread-176')?.cwd, expectedCwd);
  assert.equal(antigravityDatabaseCwd(antigravityDb), expectedCwd);
  for (const [file, hash] of before) assert.equal(digest(file), hash, `${path.basename(file)} must stay byte-identical`);
  console.log('Bun SQLite fallback verified without sqlite3 or child node: 177 Codex names plus Antigravity cwd, read-only.');
} else if (!process.env.CORTEX_METADATA_FIXTURE) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-metadata-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  try {
    const fallbackRoot = path.join(root, 'bun-sqlite-fallback');
    const codexHome = path.join(fallbackRoot, 'codex-home');
    const expectedCwd = path.join(fallbackRoot, 'workspace');
    const emptyPath = path.join(fallbackRoot, 'empty-path');
    fs.mkdirSync(codexHome, { recursive: true });
    fs.mkdirSync(expectedCwd, { recursive: true });
    fs.mkdirSync(emptyPath, { recursive: true });
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const rows = Array.from({ length: 177 }, (_, index) =>
      `INSERT INTO threads VALUES(${quote(`thread-${index}`)},${quote(`Thread ${index}`)},${quote(expectedCwd)},${index + 1},0);`,
    ).join('');
    createSqliteFixture(
      path.join(codexHome, 'state_5.sqlite'),
      `CREATE TABLE threads(id TEXT PRIMARY KEY,name TEXT,cwd TEXT,updated_at_ms INTEGER,updated_at INTEGER);${rows}`,
    );
    const uri = Buffer.from(pathToFileURL(expectedCwd).href);
    const varint = (value: number) => {
      const bytes: number[] = [];
      do { bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0)); value >>>= 7; } while (value);
      return Buffer.from(bytes);
    };
    const workspaceBlob = Buffer.concat([varint((7 << 3) | 2), varint(uri.length), uri]);
    createSqliteFixture(
      path.join(fallbackRoot, 'antigravity.db'),
      `CREATE TABLE trajectory_metadata_blob(id INTEGER,data BLOB);INSERT INTO trajectory_metadata_blob VALUES(1,X'${workspaceBlob.toString('hex')}');`,
    );
    const fallbackEnv = { ...process.env };
    for (const key of Object.keys(fallbackEnv)) if (key.toLowerCase() === 'path') delete fallbackEnv[key];
    const fallbackChild = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: process.cwd(), stdio: 'inherit', env: {
        ...fallbackEnv,
        PATH: emptyPath,
        HOME: home,
        USERPROFILE: home,
        CORTEX_SQLITE_BUN_FALLBACK_FIXTURE: fallbackRoot,
        CORTEX_PROJECT_DIR: path.join(root, 'fallback-state'),
        CORTEX_DATA_DIR: path.join(root, 'fallback-data'),
      },
    });
    if (fallbackChild.error) throw fallbackChild.error;
    assert.equal(fallbackChild.status, 0, 'isolated Bun SQLite fallback child must pass');

    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: process.cwd(), stdio: 'inherit', env: {
        ...process.env, HOME: home, USERPROFILE: home, CORTEX_METADATA_FIXTURE: root,
        CORTEX_PROJECT_DIR: path.join(root, 'state'), CORTEX_DATA_DIR: path.join(root, 'data'),
        GROK_HOME: path.join(root, 'grok'), KIMI_SHARE_DIR: path.join(root, 'kimi'),
      },
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
} else {
  const { ENGINE_KINDS } = await import('../lib/engines/types');
  const { SESSION_METADATA_DIR } = await import('../lib/paths');
  const { sessionCatalogProviderHome } = await import('../lib/session-catalog/provider-home');
  const { normalizeSessionCwd, sessionCwdKey } = await import('../lib/session-metadata/path');
  const { ensureCortexSessionMetadata, readCortexSessionMetadata } = await import('../lib/session-metadata/store');
  const { nativeSessionCwd } = await import('../lib/session-metadata/native');
  const { resolveMetadataProjectCwd, resolveMetadataSessionCwd } = await import('../lib/session-metadata/resolve');
  const { transcriptSessionCwd } = await import('../lib/session-metadata/transcript');
  const { withSessionMetadata } = await import('../lib/session-metadata/engine');
  const { directoryResolutionProject } = await import('../lib/session-metadata/project');
  const { trajectoryMetadataCwd, workspaceUriCwd, antigravityDatabaseCwd } = await import('../lib/session-metadata/antigravity');
  const root = process.env.CORTEX_METADATA_FIXTURE;
  const cwd = path.join(root, 'workspace');
  const nativeCwd = path.join(root, 'native-workspace');
  const transcriptCwd = path.join(root, 'transcript-workspace');
  const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  for (const directory of [cwd, nativeCwd, transcriptCwd]) fs.mkdirSync(directory, { recursive: true });
  function write(file: string, value: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  }
  const project = (ids: string[]) => [{ slug, label: 'fixture', sessions: ids.map(sessionId => ({ sessionId, title: sessionId, mtime: 0 })) }];
  const fakeEngine = (kind: import('../lib/engines/types').EngineKind, ids: string[], file?: string): import('../lib/engines/types').Engine => ({
    kind, listProjects: () => project(ids), readSession: () => ({ title: null, messages: [] }),
    getSessionFilePath: () => file || null,
    runTurn: async (input) => {
      const sessionId = input.sessionId || ids[0];
      input.control?.onSessionResumable?.(sessionId);
      return { sessionId, slug, reply: 'fixture' };
    },
  });

  // Windows paths are normalized with Windows semantics even in this macOS/Linux verifier.
  assert.equal(normalizeSessionCwd('C:/Users/A/Project/../App', 'win32'), 'C:\\Users\\A\\App');
  assert.equal(normalizeSessionCwd('\\\\server/share/App', 'win32'), '\\\\server\\share\\App');
  assert.equal(sessionCwdKey('c:/Users/A/App', 'win32'), sessionCwdKey('C:\\Users\\A\\App', 'win32'));
  assert.equal(sessionCwdKey('C:\\Users\\A\\App\\', 'win32'), sessionCwdKey('C:/Users/A/App', 'win32'));
  assert.equal(normalizeSessionCwd('/tmp/app/', 'darwin'), '/tmp/app');
  for (const value of ['C:App', '\\App', '/App', 'relative', 'C:\\App\0x']) assert.equal(normalizeSessionCwd(value, 'win32'), null);
  assert.equal(normalizeSessionCwd('C:\\App', 'darwin'), null);
  const windows = 'C:\\Users\\Anh\\My Project';
  assert.equal(JSON.parse(JSON.stringify({ cwd: windows })).cwd, windows);
  assert.equal(workspaceUriCwd('file:///C:/Users/A/My%20App', 'win32'), 'C:\\Users\\A\\My App');
  assert.equal(workspaceUriCwd('file://server/share/App', 'win32'), '\\\\server\\share\\App');
  assert.equal(workspaceUriCwd('file:///C:relative', 'win32'), null);
  const protoString = (id: number, text: string | Buffer) => {
    const value = Buffer.isBuffer(text) ? text : Buffer.from(text);
    assert.ok(value.length < 128);
    return Buffer.concat([Buffer.from([(id << 3) | 2, value.length]), value]);
  };
  const uri = `file://${cwd}`;
  const workspaceBlob = Buffer.concat([protoString(1, protoString(1, uri)), protoString(7, uri), protoString(15, 'next-field')]);
  assert.equal(trajectoryMetadataCwd(workspaceBlob), cwd, 'protobuf tags must not append z to a path');
  assert.equal(trajectoryMetadataCwd(Buffer.from([0x3a, 0xff, 0x7f])), null);
  const windowsBlob = protoString(7, 'file:///C:/Users/A/App');
  assert.equal(trajectoryMetadataCwd(windowsBlob, 'win32'), 'C:\\Users\\A\\App');
  assert.equal(trajectoryMetadataCwd(Buffer.concat([protoString(1, protoString(1, 'file:///tmp/a')), protoString(1, protoString(1, 'file:///tmp/b'))])), null);

  // Whole-line assembly, deep metadata, UTF-8 chunk boundaries, corrupt records and tool-input rejection.
  const largeLine = write(path.join(root, 'large.jsonl'), `${JSON.stringify({ cwd, text: 'á'.repeat(100_000) })}\n`);
  assert.equal(transcriptSessionCwd(largeLine), cwd);
  const deep = write(path.join(root, 'deep.jsonl'), `${JSON.stringify({ text: 'x'.repeat(300_000) })}\n{bad}\n${JSON.stringify({ payload: { cwd } })}`);
  assert.equal(transcriptSessionCwd(deep), cwd);
  const compressed = path.join(root, 'deep.jsonl.zst');
  const compressedResult = spawnSync('zstd', ['-q', '-o', compressed, deep], { encoding: 'utf8' });
  if (!compressedResult.error) {
    assert.equal(compressedResult.status, 0, compressedResult.stderr);
    assert.equal(transcriptSessionCwd(compressed), cwd);
  }
  const untrusted = write(path.join(root, 'untrusted.jsonl'), `${JSON.stringify({ type: 'tool', input: { cwd } })}\n`);
  assert.equal(transcriptSessionCwd(untrusted), null);
  write(untrusted, `${JSON.stringify({ cwd: nativeCwd })}\n`);
  assert.equal(transcriptSessionCwd(untrusted), nativeCwd, 'file revision must invalidate the scan cache');

  // Native metadata from all seven production provider layouts.
  const files = new Map<import('../lib/engines/types').EngineKind, string>();
  for (const provider of ENGINE_KINDS) {
    const home = sessionCatalogProviderHome(provider);
    const id = `native-${provider}`;
    let file: string;
    if (provider === 'claude') {
      file = write(path.join(home, slug, `${id}.jsonl`), `${JSON.stringify({ cwd: transcriptCwd })}\n`);
      write(path.join(home, slug, 'sessions-index.json'), { entries: [{ sessionId: id, projectPath: nativeCwd }] });
    } else if (provider === 'grok') {
      file = write(path.join(home, 'workspace', id, 'chat_history.jsonl'), `${JSON.stringify({ cwd: transcriptCwd })}\n`);
      write(path.join(path.dirname(file), 'summary.json'), { info: { id, cwd: nativeCwd } });
    } else if (provider === 'kimi') {
      const workspace = createHash('md5').update(nativeCwd).digest('hex');
      file = write(path.join(home, workspace, id, 'wire.jsonl'), `${JSON.stringify({ cwd: transcriptCwd })}\n`);
      write(path.join(path.dirname(home), 'kimi.json'), { work_dirs: [{ path: nativeCwd }] });
    } else if (provider === 'antigravity') {
      file = write(path.join(path.dirname(home), 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), `${JSON.stringify({ cwd: transcriptCwd })}\n`);
      write(path.join(path.dirname(home), 'cache', 'last_conversations.json'), { [nativeCwd]: id });
    } else {
      file = write(path.join(home, '2026', 'rollout', `rollout-fixture-${id}.jsonl`), `${JSON.stringify({ type: 'session_meta', payload: { cwd: transcriptCwd } })}\n`);
      const db = path.join(path.dirname(home), 'state_5.sqlite');
      const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
      const sql = `CREATE TABLE threads(id TEXT, name TEXT, cwd TEXT, updated_at_ms INTEGER, updated_at INTEGER); INSERT INTO threads VALUES(${quote(id)},'fixture',${quote(nativeCwd)},1,1);`;
      createSqliteFixture(db, sql);
    }
    files.set(provider, file);
    assert.equal(nativeSessionCwd(provider, slug, id, file), nativeCwd, `${provider}: native metadata`);
    const engine = fakeEngine(provider, [id], file);
    assert.equal(resolveMetadataProjectCwd(engine, slug), nativeCwd, `${provider}: engine metadata must outrank transcript`);
    ensureCortexSessionMetadata({ provider, sessionId: id, slug, cwd, origin: { kind: 'resume' } });
    assert.equal(resolveMetadataProjectCwd(engine, slug), cwd, `${provider}: Cortex metadata must outrank engine`);
    assert.equal(resolveMetadataSessionCwd(provider, slug, id, { locateTranscript: engine.getSessionFilePath }), cwd);
  }

  // Atomic, immutable capture; provider/home scoping and conflicts at the highest tier.
  const identity = { provider: 'claude' as const, sessionId: 'immutable' };
  const first = ensureCortexSessionMetadata({ ...identity, slug, cwd, origin: { kind: 'create' } });
  const file = fs.readdirSync(SESSION_METADATA_DIR).find(name => {
    try { return JSON.parse(fs.readFileSync(path.join(SESSION_METADATA_DIR, name), 'utf8')).sessionId === identity.sessionId; } catch { return false; }
  })!;
  const before = fs.readFileSync(path.join(SESSION_METADATA_DIR, file));
  ensureCortexSessionMetadata({ ...identity, slug, cwd: nativeCwd, origin: { kind: 'resume' } });
  assert.deepEqual(fs.readFileSync(path.join(SESSION_METADATA_DIR, file)), before);
  assert.deepEqual(readCortexSessionMetadata(identity), first);
  assert.equal(readCortexSessionMetadata({ ...identity, providerHome: path.join(root, 'other-home') }), null);
  ensureCortexSessionMetadata({ provider: 'claude', sessionId: 'conflict', slug, cwd: nativeCwd, origin: { kind: 'create' } });
  assert.equal(resolveMetadataProjectCwd(fakeEngine('claude', ['immutable', 'conflict'], files.get('claude')), slug), null);
  const grokOther = write(path.join(sessionCatalogProviderHome('grok'), 'workspace', 'grok-other', 'chat_history.jsonl'), `${JSON.stringify({ cwd })}\n`);
  write(path.join(path.dirname(grokOther), 'summary.json'), { info: { cwd: nativeCwd } });
  const hybrid = { ...fakeEngine('grok', ['native-grok', 'grok-other']), getSessionFilePath: (_slug: string, id: string) => id === 'native-grok' ? files.get('grok')! : grokOther };
  assert.equal(resolveMetadataProjectCwd(hybrid, slug), null, 'another member with a different native cwd cannot be hidden by one saved record');
  assert.equal(fs.readdirSync(SESSION_METADATA_DIR).some(name => name.startsWith('.metadata-')), false);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(SESSION_METADATA_DIR, file)).mode & 0o777, 0o600);

  // Create, fork, continue and resume all capture through the actual common wrapper.
  for (const provider of ENGINE_KINDS) {
    for (const kind of ['create', 'fork', 'continue', 'resume'] as const) {
      const id = `${provider}-${kind}`;
      const engine = withSessionMetadata(fakeEngine(provider, [id], deep));
      let callbacks = 0;
      await engine.runTurn({ prompt: 'fixture', cwd, slug,
        ...(kind === 'resume' ? { sessionId: id } : {}),
        sessionMetadataOrigin: { kind, ...(kind === 'fork' ? { forkId: 'fork_fixture_0001' } : {}) },
        onDelta: () => {}, control: { onSessionResumable: () => { callbacks++; } },
      });
      const saved = readCortexSessionMetadata({ provider, sessionId: id });
      assert.equal(saved?.cwd, cwd);
      assert.equal(saved?.origin.kind, kind);
      assert.ok(saved?.createdAt);
      assert.equal(callbacks, 1, 'lifecycle callback must be preserved');
    }
  }
  const fallbackId = 'fallback';
  assert.equal(resolveMetadataProjectCwd(fakeEngine('claude', [fallbackId], deep), slug), cwd);
  await withSessionMetadata(fakeEngine('claude', ['provider-default-cwd'], deep)).runTurn({ prompt: 'create with provider default', onDelta: () => {} });
  assert.equal(readCortexSessionMetadata({ provider: 'claude', sessionId: 'provider-default-cwd' })?.cwd, cwd);
  const agiDb = path.join(sessionCatalogProviderHome('antigravity'), 'historical-agi.db');
  fs.mkdirSync(path.dirname(agiDb), { recursive: true });
  createSqliteFixture(agiDb, `CREATE TABLE trajectory_metadata_blob(id INTEGER, data BLOB); INSERT INTO trajectory_metadata_blob VALUES(1,X'${workspaceBlob.toString('hex')}');`);
  assert.equal(antigravityDatabaseCwd(agiDb), cwd);
  assert.equal(nativeSessionCwd('antigravity', slug, 'historical-agi'), cwd, 'historical DB metadata survives a missing latest-conversation cache entry');
  const { scanAntigravityCliCatalogProjects, scanKimiCatalogProjects, scanGrokCatalogProjects } = await import('../lib/session-catalog/adapters');
  assert.ok(scanAntigravityCliCatalogProjects().projects.some(p => p.sessions.some(s => s.sessionId === 'historical-agi')));
  fs.unlinkSync(path.join(path.dirname(sessionCatalogProviderHome('kimi')), 'kimi.json'));
  assert.ok(scanKimiCatalogProjects().projects.some(p => p.sessions.some(s => s.sessionId === 'native-kimi')), 'saved metadata survives a lost Kimi workspace index');
  fs.unlinkSync(path.join(path.dirname(files.get('grok')!), 'summary.json'));
  assert.ok(scanGrokCatalogProjects().projects.some(p => p.sessions.some(s => s.sessionId === 'native-grok')), 'saved metadata survives a lost Grok summary');
  // Reading a session resolves lower tiers on demand but never freezes them as first-priority records.
  assert.equal(resolveMetadataSessionCwd('claude', slug, 'readback', { locateTranscript: () => deep }), cwd);
  assert.equal(readCortexSessionMetadata({ provider: 'claude', sessionId: 'readback' }), null);
  let observedCwd: string | undefined;
  const observe = (sessionId: string) => withSessionMetadata({ ...fakeEngine('claude', [sessionId]), runTurn: async (input) => {
    observedCwd = input.cwd;
    return { sessionId, slug, reply: 'resumed' };
  } });
  await observe('immutable').runTurn({ sessionId: 'immutable', slug, prompt: 'resume', onDelta: () => {} });
  assert.equal(observedCwd, cwd, 'saved cwd must be supplied when the caller has none');
  await observe('immutable').runTurn({ sessionId: 'immutable', slug, cwd: nativeCwd, prompt: 'resume', onDelta: () => {} });
  assert.equal(observedCwd, nativeCwd, 'an existing caller cwd must not be overridden by the record');
  await observe('immutable').runTurn({ sessionId: 'immutable', slug, cwd: path.join(root, 'gone'), prompt: 'resume', onDelta: () => {} });
  assert.equal(observedCwd, cwd, 'a dead caller cwd falls back to the record');
  const interrupted = withSessionMetadata({ ...fakeEngine('claude', ['interrupted']), runTurn: async (input) => {
    input.control?.onSessionResumable?.('interrupted');
    throw new Error('fixture stopped after persistence');
  } });
  await assert.rejects(interrupted.runTurn({ cwd, prompt: 'create', onDelta: () => {} }));
  assert.equal(readCortexSessionMetadata({ provider: 'claude', sessionId: 'interrupted' })?.cwd, cwd);

  // Renamed, moved and deleted project folders.
  const { locateDirectory, directoryIdentity } = await import('../lib/session-metadata/location');
  const { resolveMetadataProjectDirectory } = await import('../lib/session-metadata/resolve');
  const canFollow = process.platform === 'darwin' || process.platform === 'win32';
  const movable = path.join(root, 'movable-project');
  fs.mkdirSync(movable);
  ensureCortexSessionMetadata({ provider: 'codex', sessionId: 'moved', slug: 'moved', cwd: movable, origin: { kind: 'create' } });
  assert.equal(locateDirectory(movable).cwd, movable, 'an existing folder resolves to itself and is remembered');
  const renamed = path.join(root, 'elsewhere', 'renamed-project');
  fs.mkdirSync(path.dirname(renamed));
  fs.renameSync(movable, renamed);
  const movedEngine = fakeEngine('codex', ['moved']);
  const moved = resolveMetadataProjectDirectory(movedEngine, slug);
  if (canFollow) {
    assert.equal(moved.kind, 'resolved');
    assert.equal(moved.kind === 'resolved' && moved.cwd, fs.realpathSync(renamed), 'a renamed/moved folder is found by identity');
    assert.equal(moved.kind === 'resolved' && moved.relocatedFrom, movable);
    assert.equal(locateDirectory(movable).cwd, fs.realpathSync(renamed), 'the followed location is remembered');
    fs.mkdirSync(movable);
    assert.equal(locateDirectory(movable).cwd, fs.realpathSync(renamed), 'a new folder at the old path does not hide the moved project');
    fs.rmdirSync(movable);
  }
  // Same cases as the Windows UI run (ASCII rename, same-drive move, Unicode rename),
  // through the OS lookup where available and through the nearby walk alone.
  for (const osLookup of canFollow ? ['1', '0'] : ['0']) {
    const previous = process.env.CORTEX_SESSION_METADATA_OS_LOOKUP;
    process.env.CORTEX_SESSION_METADATA_OS_LOOKUP = osLookup;
    try {
      const base = path.join(root, `walk-${osLookup}`);
      fs.mkdirSync(path.join(base, 'destination'), { recursive: true });
      const cases: Array<[string, string]> = [
        ['01-rename-test', '01-renamed'],
        ['02-move-test', path.join('destination', '02-move-test')],
        ['03-unicode-test', '03-Projet déplacé 🚀'],
      ];
      for (const [from, to] of cases) {
        const id = `walk-${osLookup}-${from}`;
        const source = path.join(base, from);
        fs.mkdirSync(source);
        ensureCortexSessionMetadata({ provider: 'codex', sessionId: id, slug, cwd: source, origin: { kind: 'create' } });
        locateDirectory(source);
        fs.renameSync(source, path.join(base, to));
        const located = resolveMetadataProjectDirectory(fakeEngine('codex', [id]), slug);
        assert.equal(located.kind, 'resolved', `${from} (OS lookup ${osLookup}) must be followed`);
        assert.equal(located.kind === 'resolved' && fs.realpathSync(located.cwd), fs.realpathSync(path.join(base, to)));
      }
    } finally {
      if (previous === undefined) delete process.env.CORTEX_SESSION_METADATA_OS_LOOKUP;
      else process.env.CORTEX_SESSION_METADATA_OS_LOOKUP = previous;
    }
  }

  fs.rmSync(renamed, { recursive: true });
  const gone = resolveMetadataProjectDirectory(movedEngine, slug);
  assert.deepEqual(gone, { kind: 'missing', missing: [movable] }, 'a deleted folder is reported, not opened');
  assert.equal(directoryIdentity(movable), null);
  // A dead first-priority path gives way to an existing provider directory.
  const deadSlug = 'dead-record';
  const deadEngine = fakeEngine('grok', ['dead-grok'], files.get('grok'));
  ensureCortexSessionMetadata({ provider: 'grok', sessionId: 'dead-grok', slug: deadSlug, cwd: path.join(root, 'never-existed'), origin: { kind: 'create' } });
  assert.equal(resolveMetadataProjectCwd(deadEngine, slug), transcriptCwd, 'dead Cortex record falls through to the next tier');
  // Only existing folders become first-priority records.
  await withSessionMetadata(fakeEngine('claude', ['dead-create'])).runTurn({ cwd: path.join(root, 'not-there'), prompt: 'create', onDelta: () => {} });
  assert.equal(readCortexSessionMetadata({ provider: 'claude', sessionId: 'dead-create' }), null);
  // Several existing folders become a one-click choice.
  const otherDir = path.join(root, 'other-dir');
  fs.mkdirSync(otherDir);
  ensureCortexSessionMetadata({ provider: 'codex', sessionId: 'pair-a', slug: 'pair', cwd, origin: { kind: 'create' } });
  ensureCortexSessionMetadata({ provider: 'codex', sessionId: 'pair-b', slug: 'pair', cwd: otherDir, origin: { kind: 'create' } });
  const pair = resolveMetadataProjectDirectory(fakeEngine('codex', ['pair-a', 'pair-b']), slug);
  assert.equal(pair.kind, 'conflict');
  assert.deepEqual(pair.kind === 'conflict' && [...pair.candidates].sort(), [cwd, otherDir].sort());

  // Copied elsewhere, then deleted: the project marker travels with the copy.
  // Temp folders are never marked, so this fixture lives in the ignored .cortex-run.
  {
    const { PROJECT_MARKER, readProjectMarker, ensureProjectMarker } = await import('../lib/session-metadata/marker');
    const { captureCortexSessionMetadata } = await import('../lib/session-metadata/store');
    const markerRoot = path.join(process.cwd(), '.cortex-run', `marker-fixture-${process.pid}`);
    const copyTree = (from: string, to: string) => fs.cpSync(from, to, { recursive: true });
    const checkoutExcludes = () => { try { return fs.readFileSync(path.join(process.cwd(), '.git', 'info', 'exclude'), 'utf8').includes(PROJECT_MARKER); } catch { return false; } };
    const excludedBefore = checkoutExcludes();
    try {
      fs.mkdirSync(markerRoot, { recursive: true });
      const repo = path.join(markerRoot, 'original-project');
      fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
      assert.equal(ensureProjectMarker(fs.realpathSync(os.tmpdir())), null, 'temp folders are never marked');
      captureCortexSessionMetadata({ provider: 'codex', sessionId: 'marker-src', slug: 'marker', cwd: repo, origin: { kind: 'create' } });
      const marker = readProjectMarker(repo);
      assert.ok(marker, 'capture writes the project marker');
      assert.match(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'), /^\.config\.cortex\.json$/m, 'marker is excluded from git');
      captureCortexSessionMetadata({ provider: 'codex', sessionId: 'marker-src-2', slug: 'marker', cwd: repo, origin: { kind: 'resume' } });
      assert.equal(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8').split(PROJECT_MARKER).length, 2, 'exclude line is added once');
      const markerEngine = fakeEngine('codex', ['marker-src']);

      // A copy made while the original exists gets its own ID once Cortex uses it.
      const sibling = path.join(markerRoot, 'original-project-copy');
      copyTree(repo, sibling);
      assert.notEqual(ensureProjectMarker(sibling), marker!.projectId, 'a live duplicate is told apart');

      // Copy, then delete the original: found next to where it was.
      const nearCopy = path.join(markerRoot, 'renamed-copy');
      fs.rmSync(sibling, { recursive: true });
      copyTree(repo, nearCopy);
      fs.rmSync(repo, { recursive: true });
      const near = resolveMetadataProjectDirectory(markerEngine, slug);
      assert.equal(near.kind, 'resolved');
      assert.equal(near.kind === 'resolved' && near.cwd, nearCopy, 'a copied-then-deleted folder is found by its marker');
      assert.equal(near.kind === 'resolved' && near.relocatedFrom, repo);
      assert.equal(readProjectMarker(nearCopy)?.path, nearCopy, 'the adopted copy marker points at itself');
      assert.equal(readProjectMarker(nearCopy)?.projectId, marker!.projectId);
      // Later renames of the adopted copy are followed by identity.
      if (canFollow) {
        const renamedAgain = path.join(markerRoot, 'renamed-again');
        fs.renameSync(nearCopy, renamedAgain);
        const again = resolveMetadataProjectDirectory(markerEngine, slug);
        assert.equal(again.kind === 'resolved' && again.cwd, fs.realpathSync(renamedAgain));
        fs.renameSync(renamedAgain, nearCopy);
      }

      // Two surviving copies become a one-click choice.
      const secondCopy = path.join(markerRoot, 'second-copy');
      const repo2 = path.join(markerRoot, 'original-two');
      // Its own .git keeps the exclude walk from reaching the checkout running this verifier.
      fs.mkdirSync(path.join(repo2, '.git'), { recursive: true });
      captureCortexSessionMetadata({ provider: 'codex', sessionId: 'marker-two', slug: 'marker2', cwd: repo2, origin: { kind: 'create' } });
      copyTree(repo2, secondCopy);
      const firstCopy = path.join(markerRoot, 'first-copy');
      copyTree(repo2, firstCopy);
      fs.rmSync(repo2, { recursive: true });
      const twin = resolveMetadataProjectDirectory(fakeEngine('codex', ['marker-two']), slug);
      assert.equal(twin.kind, 'conflict');
      assert.deepEqual(twin.kind === 'conflict' && [...twin.candidates].sort(), [firstCopy, secondCopy].sort());
    } finally { fs.rmSync(markerRoot, { recursive: true, force: true }); }
    assert.equal(checkoutExcludes(), excludedBefore, 'the fixture must not touch this checkout');
  }

  // Claude sessions follow a moved project into its new slug folder.
  if (canFollow) {
    const { PROJECTS_DIR } = await import('../lib/paths');
    const { cwdToSlug } = await import('../lib/sessions');
    const { claudeEngine } = await import('../lib/engines/claude');
    for (const whole of [true, false]) {
      const original = path.join(root, whole ? 'claude-whole' : 'claude-single');
      fs.mkdirSync(original);
      const real = fs.realpathSync(original);
      const oldDir = path.join(PROJECTS_DIR, cwdToSlug(real));
      const line = `${JSON.stringify({ cwd: real })}\n`;
      write(path.join(oldDir, 'resume-me.jsonl'), line);
      write(path.join(oldDir, 'resume-me', 'subagents', 'a.jsonl'), line);
      write(path.join(oldDir, 'sibling.jsonl'), line);
      ensureCortexSessionMetadata({ provider: 'claude', sessionId: whole ? 'resume-me' : 'resume-single', slug: cwdToSlug(real), cwd: real, origin: { kind: 'create' } });
      if (!whole) {
        fs.renameSync(path.join(oldDir, 'resume-me.jsonl'), path.join(oldDir, 'resume-single.jsonl'));
        fs.renameSync(path.join(oldDir, 'resume-me'), path.join(oldDir, 'resume-single'));
      }
      const id = whole ? 'resume-me' : 'resume-single';
      locateDirectory(real);
      const target = `${real}-moved`;
      fs.renameSync(real, target);
      const newDir = path.join(PROJECTS_DIR, cwdToSlug(fs.realpathSync(target)));
      // An existing new slug folder (Claude already used there) forces a single-session move.
      if (!whole) fs.mkdirSync(newDir, { recursive: true });
      let ran: string | undefined;
      await withSessionMetadata({ ...claudeEngine, runTurn: async (input) => {
        ran = input.cwd;
        return { sessionId: id, slug: cwdToSlug(target), reply: 'ok' };
      } }).runTurn({ sessionId: id, slug: cwdToSlug(real), prompt: 'resume', onDelta: () => {} });
      assert.equal(ran, fs.realpathSync(target));
      assert.ok(fs.existsSync(path.join(newDir, `${id}.jsonl`)), 'transcript follows the project');
      assert.ok(fs.existsSync(path.join(newDir, id, 'subagents', 'a.jsonl')), 'sidecar folder follows the transcript');
      assert.equal(fs.existsSync(path.join(newDir, 'sibling.jsonl')), whole, whole ? 'idle project folder moves whole' : 'other sessions stay when the target exists');
      assert.equal(claudeEngine.getSessionFilePath!(cwdToSlug(real), id), path.join(newDir, `${id}.jsonl`), 'an open view with the old slug still finds it');
    }
  }

  // Projects left in deleted temp folders are hidden; live temp work and look-alike slugs stay.
  const { isStaleTemporaryProject, isTemporaryDirectory, withoutStaleTemporaryProjects } = await import('../lib/session-metadata/temp');
  const { cwdToSlug: toSlug } = await import('../lib/sessions');
  const tempRoot = fs.realpathSync(os.tmpdir());
  assert.ok(isTemporaryDirectory(path.join(tempRoot, 'x')) && !isTemporaryDirectory('/tmp-projects/x'));
  if (process.platform !== 'win32') assert.ok(isTemporaryDirectory('/tmp/x'));
  const tempProject = (dir: string, id: string) => {
    ensureCortexSessionMetadata({ provider: 'codex', sessionId: id, slug: toSlug(dir), cwd: dir, origin: { kind: 'create' } });
    return { slug: toSlug(dir), label: path.basename(dir), sessions: [{ sessionId: id, title: id, mtime: 0 }] };
  };
  const liveTemp = fs.mkdtempSync(path.join(tempRoot, 'cortex-live-temp-'));
  const deadTemp = fs.mkdtempSync(path.join(tempRoot, 'cortex-dead-temp-'));
  const live = tempProject(liveTemp, 'temp-live');
  const dead = tempProject(deadTemp, 'temp-dead');
  fs.rmdirSync(deadTemp);
  try {
    assert.equal(isStaleTemporaryProject('codex', dead), true, 'a deleted temp project is hidden');
    assert.equal(isStaleTemporaryProject('codex', live), false, 'an existing temp project stays');
    assert.equal(isStaleTemporaryProject('codex', { ...project(['nothing'])[0], slug: 'not-a-temp-slug' }), false);

    // A remembered stale verdict skips the resolver only while nothing it depends on changed.
    const mutableFs = fs as unknown as { lstatSync: typeof fs.lstatSync };
    const realLstat = fs.lstatSync;
    let resolverProbes = 0;
    mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => { resolverProbes += 1; return realLstat(...args); }) as typeof fs.lstatSync;
    const realNow = Date.now;
    const filtered = (input: typeof dead) => { resolverProbes = 0; return withoutStaleTemporaryProjects('codex', [input]); };
    try {
      assert.deepEqual(filtered(dead), [], 'a dead temp project is filtered');
      assert.ok(resolverProbes > 0, 'the first verdict comes from the resolver');
      assert.deepEqual(filtered(dead), [], 'a remembered verdict still filters');
      assert.equal(resolverProbes, 0, 'an unchanged dead project must not re-enter the resolver');
      const changed = { ...dead, sessions: [{ ...dead.sessions[0], mtime: 1 }] };
      assert.deepEqual(filtered(changed), []);
      assert.ok(resolverProbes > 0, 'a changed session must re-enter the resolver');
      Date.now = () => realNow() + 6 * 60_000;
      assert.deepEqual(filtered(changed), []);
      assert.ok(resolverProbes > 0, 'an expired verdict must re-enter the resolver');
      Date.now = realNow;
      filtered(dead);
      fs.mkdirSync(deadTemp);
      assert.deepEqual(filtered(dead), [dead], 'a recreated directory brings its project back on the next scan');
    } finally {
      Date.now = realNow;
      mutableFs.lstatSync = realLstat;
      fs.rmSync(deadTemp, { recursive: true, force: true });
    }
  } finally { fs.rmSync(liveTemp, { recursive: true, force: true }); }

  // Windows verbatim and device paths.
  assert.equal(normalizeSessionCwd('\\\\?\\C:\\Users\\A', 'win32'), 'C:\\Users\\A');
  assert.equal(normalizeSessionCwd('\\\\?\\UNC\\srv\\share\\x', 'win32'), '\\\\srv\\share\\x');
  assert.equal(sessionCwdKey('\\\\?\\C:\\Users\\A', 'win32'), sessionCwdKey('c:/users/a', 'win32'));
  assert.equal(normalizeSessionCwd('\\\\.\\pipe\\x', 'win32'), null);

  // A catalog-only group must still be backed by a current regular provider file.
  const { SessionCatalogStore } = await import('../lib/session-catalog/store');
  const { sessionCatalogHomeIdentity } = await import('../lib/session-catalog/service');
  const { flattenSessionCatalogProjects } = await import('../lib/session-catalog/types');
  const catalogSlug = `${slug}-catalog-only`;
  const catalogProject = { ...project(['native-codex'])[0], slug: catalogSlug };
  new SessionCatalogStore(path.dirname(SESSION_METADATA_DIR)).write({ provider: 'codex', homeIdentity: sessionCatalogHomeIdentity('codex'),
    rows: flattenSessionCatalogProjects({ provider: 'codex', homeIdentity: sessionCatalogHomeIdentity('codex'), projects: [catalogProject] }),
    coverage: { complete: true, scannedRows: 1, source: 'provider-metadata' },
  });
  const archiveEngine = fakeEngine('codex', ['native-codex'], files.get('codex'));
  const catalogOnly = directoryResolutionProject(archiveEngine, catalogSlug);
  assert.equal(catalogOnly?.sessions.length, 1);
  assert.equal(resolveMetadataProjectCwd(archiveEngine, catalogSlug, { project: catalogOnly! }), cwd);
  assert.equal(directoryResolutionProject({ ...archiveEngine, getSessionFilePath: () => null }, catalogSlug), null);

  // Continue marker survives both JSON and multipart transport.
  const { postNewSession } = await import('../components/session-workspace/createSessionStream');
  const originalFetch = globalThis.fetch;
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_url, init) => { bodies.push(init?.body); return new Response('{}'); }) as typeof fetch;
  try {
    await postNewSession({ message: 'continue', sessionOrigin: 'continue' });
    await postNewSession({ message: 'continue', sessionOrigin: 'continue' }, [new File(['{}'], 'session.jsonl')]);
    assert.equal(JSON.parse(bodies[0] as string).sessionOrigin, 'continue');
    assert.equal((bodies[1] as FormData).get('sessionOrigin'), 'continue');
  } finally { globalThis.fetch = originalFetch; }
  console.log(`Session metadata verified: seven native adapters, 28 lifecycle cases, priority/conflicts, immutable capture, ${canFollow ? 'rename/move following (OS lookup and nearby walk, incl. Unicode names), Claude session relocation, ' : ''}deleted folders, copied-then-deleted projects, stale temp projects, deep JSONL, Windows paths and continuation transport.`);
}
