import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-representation-'));
const home = path.join(root, 'home');
const stateRoot = path.join(root, 'state');
const cwd = '/tmp/cortex-session-representation/project';
const sessionId = '00000000-0000-4000-8000-000000000001';
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
const sessionsDir = path.join(home, '.codex', 'sessions', '2026', '09');
const rollout = path.join(sessionsDir, `rollout-2026-09-15-${sessionId}.jsonl`);
const fixedTime = new Date('2026-09-15T00:00:00.000Z');

function writeRollout(answer: string, target = rollout): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: sessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'same title' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: answer }] } },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n');
  fs.utimesSync(target, fixedTime, fixedTime);
}

const originalHome = os.homedir;
const originalStateRoot = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = stateRoot;
os.homedir = () => home;

try {
  fs.mkdirSync(stateRoot, { recursive: true });
  writeRollout('fixture answer');
  const route = await import('../app/api/session/[slug]/[sessionId]/route');
  const endpoint = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}?provider=codex&limit=100`;
  const params = { params: Promise.resolve({ slug, sessionId }) };

  const first = await route.GET(new Request(endpoint), params);
  assert.equal(first.status, 200);
  const firstEtag = first.headers.get('etag');
  assert.ok(firstEtag);
  assert.equal((await first.json()).messages.at(-1)?.text, 'fixture answer');

  const before = fs.statSync(rollout);
  const replacement = `${rollout}.replacement`;
  writeRollout('another answer', replacement);
  const replacementStat = fs.statSync(replacement);
  assert.equal(replacementStat.size, before.size, 'fixture needs the same byte size');
  assert.equal(replacementStat.mtimeMs, before.mtimeMs, 'fixture needs the same mtime');
  fs.renameSync(replacement, rollout);
  assert.notEqual(fs.statSync(rollout).ino, before.ino, 'fixture needs a new file identity');

  const changed = await route.GET(new Request(endpoint, { headers: { 'If-None-Match': firstEtag! } }), params);
  assert.equal(changed.status, 200, 'an atomic replacement must invalidate the old representation');
  const changedEtag = changed.headers.get('etag');
  assert.ok(changedEtag && changedEtag !== firstEtag, 'the replacement must produce a new ETag');
  assert.equal((await changed.json()).messages.at(-1)?.text, 'another answer');

  const unchanged = await route.GET(new Request(endpoint, { headers: { 'If-None-Match': changedEtag! } }), params);
  assert.equal(unchanged.status, 304);

  const sameInodeBefore = fs.statSync(rollout);
  fs.writeFileSync(rollout, fs.readFileSync(rollout, 'utf8').replace('another answer', 'changed answer'));
  fs.utimesSync(rollout, fixedTime, fixedTime);
  const sameInodeAfter = fs.statSync(rollout);
  assert.equal(sameInodeAfter.ino, sameInodeBefore.ino, 'fixture needs an in-place rewrite');
  assert.notEqual(sameInodeAfter.ctimeMs, sameInodeBefore.ctimeMs, 'fixture needs a changed ctime');
  const rewritten = await route.GET(new Request(endpoint, { headers: { 'If-None-Match': changedEtag! } }), params);
  assert.equal(rewritten.status, 200, 'an in-place rewrite must invalidate the old representation');
  assert.notEqual(rewritten.headers.get('etag'), changedEtag);
  assert.equal((await rewritten.json()).messages.at(-1)?.text, 'changed answer');
  console.log('Session representation verification passed.');
} finally {
  os.homedir = originalHome;
  if (originalStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = originalStateRoot;
  fs.rmSync(root, { recursive: true, force: true });
}
