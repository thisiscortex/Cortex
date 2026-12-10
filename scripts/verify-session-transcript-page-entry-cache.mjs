import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

// The page builder memoizes its flattened entries per parse. Prove that an
// append, a rewrite and a different identity each produce fresh entries rather
// than serving the previous transcript's items.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-page-entry-cache-')));
const fixture = path.join(root, 'fixture.jsonl');
const line = (id, text) => JSON.stringify({ type: 'response_item', payload: { id, role: 'user', content: text } });

const parserArtifactSha256 = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(process.cwd(), 'scripts/session-transcripts/generated/codex-parser.mjs')))
  .digest('hex');

const worker = new Worker(path.join(process.cwd(), 'scripts/session-transcripts/worker.mjs'));
const pending = new Map();
worker.on('message', (m) => { pending.get(m?.type === 'ready' ? 'ready' : m.jobId)?.(m); pending.delete(m?.type === 'ready' ? 'ready' : m.jobId); });
worker.on('error', (error) => { throw error; });
await new Promise((resolve) => pending.set('ready', resolve));

let seq = 0;
function readPage(homeIdentity = 'entry-cache-home') {
  const realFile = fs.realpathSync(fixture);
  const stat = fs.statSync(realFile);
  const identity = fs.statSync(realFile, { bigint: true });
  const rootStat = fs.statSync(root, { bigint: true });
  const jobId = `entry-cache-${seq++}`;
  return new Promise((resolve) => {
    pending.set(jobId, resolve);
    worker.postMessage({
      protocolVersion: 6, type: 'read_page', jobId, attempt: 0,
      maxBytes: 8 * 1024 * 1024, parserArtifactSha256,
      capability: {
        root: { realPath: root, dev: rootStat.dev.toString(), ino: rootStat.ino.toString() },
        file: { realPath: realFile, dev: identity.dev.toString(), ino: identity.ino.toString(), size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, revision: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` },
      },
      page: { provider: 'codex', homeIdentity, sessionId: 'entry-cache-session', start: 0, limit: 50, direction: 'forward', maxResponseBytes: 1024 * 1024 },
    });
  });
}

try {
  fs.writeFileSync(fixture, `${line('a', 'first')}\n${line('b', 'second')}\n`);
  const first = await readPage();
  assert.equal(first.type, 'page_result');
  assert.equal(first.page.totalItems, 2);

  const repeated = await readPage();
  assert.equal(repeated.page.totalItems, 2, 'a repeated read of the same parse must return the same page');
  assert.deepEqual(repeated.page.items.map((item) => item.itemId), first.page.items.map((item) => item.itemId));

  fs.appendFileSync(fixture, `${line('c', 'third')}\n`);
  const appended = await readPage();
  assert.equal(appended.page.totalItems, 3, 'an append must invalidate the memoized entries');
  assert.equal(appended.page.items[2]?.message?.text, 'third');
  assert.deepEqual(appended.page.items.slice(0, 2).map((item) => item.itemId), first.page.items.map((item) => item.itemId),
    'entries that did not change keep their identity across the invalidation');

  const other = await readPage('a-different-home');
  assert.equal(other.page.totalItems, 3);
  assert.notDeepEqual(other.page.items.map((item) => item.itemId), appended.page.items.map((item) => item.itemId),
    'a different page identity must not reuse another identity`s memoized item IDs');

  fs.writeFileSync(fixture, `${line('z', 'rewritten')}\n`);
  const rewritten = await readPage();
  assert.equal(rewritten.page.totalItems, 1, 'a rewrite must invalidate the memoized entries');
  assert.equal(rewritten.page.items[0]?.message?.text, 'rewritten');

  console.log('Session transcript page entry cache verification passed.');
} finally {
  await worker.terminate();
  fs.rmSync(root, { recursive: true, force: true });
}
