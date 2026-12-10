import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function verify() {
// Isolated provider store: no user auth, session or project is mutated.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-session-opening-')));
const originalHome = os.homedir;
const originalTemp = os.tmpdir;
const envKeys = ['CORTEX_PROJECT_DIR', 'CORTEX_DATA_DIR', 'CORTEX_SESSION_CATALOG_TEST_MODE', 'CORTEX_SESSION_CATALOG_TEST_ROOT'] as const;
const saved = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const home = path.join(root, 'home');
const scratch = path.join(root, 'scratch');
for (const dir of [home, scratch]) fs.mkdirSync(dir, { recursive: true });
os.homedir = () => home;
os.tmpdir = () => scratch;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = path.join(scratch, 'provider-fixture');
fs.mkdirSync(process.env.CORTEX_SESSION_CATALOG_TEST_ROOT, { recursive: true });

try {
  const { CODEX_SESSIONS_DIR } = await import('../lib/paths');
  const { getEngine } = await import('../lib/engines');
  const { cwdToSlug } = await import('../lib/sessions');
  const { captureCortexSessionMetadata } = await import('../lib/session-metadata/store');
  const { existingRealtimeExecutorIdentity } = await import('../lib/voice/realtime-executor-session');
  const { GET: capability } = await import('../app/api/voice/capability/route');
  fs.mkdirSync(CODEX_SESSIONS_DIR, { recursive: true });
  const ids = ['01100000-0000-4000-8000-000000000001', '01100000-0000-4000-8000-000000000002'];
  const dirs = [path.join(home, 'project-a'), path.join(home, 'project-b')];
  const files: string[] = [];
  for (let i = 0; i < ids.length; i++) {
    fs.mkdirSync(dirs[i], { recursive: true });
    const plain = path.join(CODEX_SESSIONS_DIR, `rollout-2026-12-08T00-00-00-${ids[i]}.jsonl`);
    const fd = fs.openSync(plain, 'wx', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify({ type: 'session_meta', payload: { id: ids[i], cwd: home } }) + '\n');
      if (i === 0) {
        const padding = JSON.stringify({ type: 'ignored_fixture', padding: 'x'.repeat(64 * 1024) }) + '\n';
        for (let j = 0; j < 1100; j++) fs.writeSync(fd, padding);
        assert.ok(fs.fstatSync(fd).size > 64 * 1024 * 1024);
      }
      fs.writeSync(fd, JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Remember the project color amber.' }] } }) + '\n');
      fs.writeSync(fd, JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'The project color is amber.' }] } }) + '\n');
    } finally { fs.closeSync(fd); }
    if (i === 0) {
      execFileSync('zstd', ['-q', '--', plain]);
      fs.unlinkSync(plain);
      files.push(plain + '.zst');
    } else files.push(plain);
    captureCortexSessionMetadata({ provider: 'codex', sessionId: ids[i], slug: cwdToSlug(home), cwd: dirs[i], origin: { kind: 'resume' } });
  }
  const hashes = files.map(file => createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  const historyStore = await import('../lib/voice/history-store');
  const { GET: historyGet } = await import('../app/api/voice/history/route');
  const { projectSavedVoiceHistory, savedVoiceInsertionIndex } = await import('../lib/voice/history-merge');
  const historyFile = historyStore.voiceHistoryFile('codex', ids[0]);
  for (let i = 0; i < 205; i++) historyStore.appendVoiceHistoryFile(historyFile, {
    id: 'call-a:' + i, role: i % 2 ? 'assistant' : 'user', text: 'voice fixture ' + i, timestamp: 1_700_000_000_000 + i,
  });
  historyStore.appendVoiceHistoryFile(historyFile, { id: 'call-a:204', role: 'user', text: 'duplicate transport delivery', timestamp: 1_700_000_000_204 });
  assert.equal(historyStore.readVoiceHistoryFile(historyFile).length, 205);
  assert.equal(fs.statSync(historyFile).mode & 0o777, 0o600);
  assert.notEqual(historyStore.voiceHistoryFile('claude', ids[0]), historyFile);
  assert.notEqual(historyStore.voiceHistoryFile('codex', ids[0], 'different-home'), historyFile);
  const historyUrl = (slug: string, before?: number) => new Request('http://localhost/api/voice/history?' + new URLSearchParams({ provider: 'codex', slug, sessionId: ids[0], ...(before === undefined ? {} : { before: String(before) }) }));
  const firstPage = await historyGet(historyUrl(cwdToSlug(dirs[0])));
  assert.equal(firstPage.status, 200);
  const page = await firstPage.json();
  assert.equal(page.rows.length, 200); assert.equal(page.before, 5);
  assert.equal(page.rows[0].sequence, 6);
  const older = await (await historyGet(historyUrl(cwdToSlug(dirs[0]), page.before))).json();
  assert.equal(older.rows.length, 5); assert.equal(older.before, null);
  assert.equal(new Set([...older.rows, ...page.rows].map(row => row.id)).size, 205);
  assert.equal((await historyGet(historyUrl('unrelated-project'))).status, 404);
  assert.equal((await historyGet(historyUrl(cwdToSlug(dirs[0]), -1))).status, 400);
  const canonical = [{ role: 'user' as const, text: 'yes', timestamp: 10_000 }, { role: 'user' as const, text: 'yes', timestamp: 20_000 }];
  Object.defineProperty(canonical[1], 'transcriptItemId', { value: 'provider:exact-row', enumerable: false });
  const projected = projectSavedVoiceHistory(canonical, [{ id: 'near', role: 'user', text: 'yes', timestamp: 20_100, sequence: 1 }, { id: 'later', role: 'assistant', text: 'voice only', timestamp: 40_000, sequence: 2 }]);
  assert.equal(projected.messages?.length, 2, 'speech must not change provider action ordinals');
  assert.equal(projected.messages?.[0].voice, undefined);
  assert.equal(projected.messages?.[1].voice, true);
  assert.equal(projected.messages?.[1].transcriptItemId, 'provider:exact-row');
  assert.equal(projectSavedVoiceHistory([], [{ id: 'repeat-a', role: 'user', text: 'yes', timestamp: 1, sequence: 1 }, { id: 'repeat-b', role: 'user', text: 'yes', timestamp: 2, sequence: 2 }]).turns.length, 2, 'repeated spoken phrases remain distinct turns');
  assert.equal(projected.turns.length, 1); assert.equal(projected.turns[0].seq, 2);
  assert.equal(savedVoiceInsertionIndex([{ role: 'assistant', text: 'a', timestamp: 1 }, { role: 'assistant', text: 'b', timestamp: 3 }, { role: 'user', text: 'next', timestamp: 4 }], 2), 2, 'archived speech cannot disappear inside an indivisible assistant group');

  const engine = getEngine('codex');
  assert.equal(engine.getProjectDirectory?.(cwdToSlug(home)), null, 'the group intentionally spans two exact-session directories');
  for (let i = 0; i < ids.length; i++) {
    const canonical = existingRealtimeExecutorIdentity('codex', cwdToSlug(home), ids[i]);
    assert.equal(canonical?.cwd, fs.realpathSync(dirs[i]));
    assert.deepEqual(existingRealtimeExecutorIdentity('codex', cwdToSlug(dirs[i]), ids[i]), canonical, 'sidebar/current-directory alias resolves to the same provider identity');
    assert.equal(existingRealtimeExecutorIdentity('codex', cwdToSlug(dirs[1 - i]), ids[i]), null);
    const conversation = engine.readSession(canonical!.slug, ids[i]);
    assert.equal(conversation.messages.length, 2);
    assert.equal(conversation.messages.at(-1)?.text, 'The project color is amber.');
  }
  assert.equal(existingRealtimeExecutorIdentity('codex', cwdToSlug(home), 'missing-session'), null);
  const response = await capability(new Request(`http://localhost/api/voice/capability?engine=codex&slug=wrong-project&sessionId=${ids[0]}`));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'executor_session_missing', 'identity errors cannot advertise local model installation');
  assert.deepEqual(files.map(file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')), hashes);
  assert.deepEqual(fs.readdirSync(scratch).filter(name => name.startsWith('cortex-codex-read-')), []);
  // A failed archive decode also removes its private scratch and exposes no prefix as a valid transcript.
  const brokenId = '01100000-0000-4000-8000-000000000003';
  const broken = path.join(CODEX_SESSIONS_DIR, `rollout-2026-12-08T00-00-00-${brokenId}.jsonl.zst`);
  fs.writeFileSync(broken, fs.readFileSync(files[0]).subarray(0, 100));
  const { createCodexRolloutReader } = await import('../lib/engines/codex');
  assert.throws(() => createCodexRolloutReader(CODEX_SESSIONS_DIR).readSession('', brokenId));
  assert.deepEqual(fs.readdirSync(scratch).filter(name => name.startsWith('cortex-codex-read-')), []);
  const torn = path.join(root, 'torn-history', 'voice.jsonl');
  historyStore.appendVoiceHistoryFile(torn, { id: 'committed', role: 'user', text: 'keep me', timestamp: 1 });
  fs.appendFileSync(torn, '{"id":"uncommitted');
  assert.equal(historyStore.readVoiceHistoryFile(torn).length, 1, 'a torn final append cannot hide committed history');
  historyStore.appendVoiceHistoryFile(torn, { id: 'next', role: 'assistant', text: 'after recovery', timestamp: 2 });
  assert.deepEqual(historyStore.readVoiceHistoryFile(torn).map(row => row.id), ['committed', 'next']);
  const deletedHistory = historyStore.voiceHistoryFile('codex', ids[1]);
  historyStore.appendVoiceHistoryFile(deletedHistory, { id: 'delete-proof', role: 'user', text: 'private deleted speech', timestamp: 10 });
  engine.deleteSession!(cwdToSlug(home), ids[1]);
  assert.equal(fs.existsSync(deletedHistory), false, 'provider deletion also deletes exact-session voice history');
  assert.equal(historyStore.readVoiceHistoryFile(historyFile).length, 205, 'deleting one session cannot erase another voice archive');
  console.log('Voice session opening: >64 MiB decoded archive, exact cwd in conflicting group, sidebar alias, cross-project/missing rejection, no local fallback, immutable sources and decoder cleanup passed.');
} finally {
  os.homedir = originalHome;
  os.tmpdir = originalTemp;
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
  fs.rmSync(root, { recursive: true, force: true });
}

}
void verify().catch(error => { console.error(error); process.exitCode = 1; });
