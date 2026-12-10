// @ts-expect-error Bun supplies this module only to the fixture runner.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearCodexRolloutHeaderFacts,
  codexSessionOriginatorFromRolloutFile,
  codexSessionSlugFromRolloutFile,
  codexSubagentSessionInfoFromRolloutFile,
  prefetchCodexHeaderFacts,
} from './codex';
import { resolveRolloutHistoryChain, rolloutHasHistoryBase } from './codex-history-chain';

const PARENT = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';

function sessionMeta(id: string, extra: Record<string, unknown> = {}): string {
  return `${JSON.stringify({
    type: 'session_meta',
    payload: { id, session_id: id, cwd: '/tmp/fixture-probe', ...extra },
  })}\n`;
}

function userMessage(text: string): string {
  return `${JSON.stringify({ type: 'response_item', payload: { type: 'user_message', content: text } })}\n`;
}

function fixtureSetup(): { dir: string; plain: string; valid: string; subagent: string; truncated: string; malformed: string } {
  try {
    execFileSync('zstd', ['--version'], { stdio: 'ignore' });
  } catch {
    throw new Error('zstd is required for the header-facts tests (same hard dependency as the reader).');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-header-facts-'));
  const plain = path.join(dir, `rollout-2026-01-01T00-00-00-${PARENT}.jsonl`);
  fs.writeFileSync(plain, `${sessionMeta(PARENT, { originator: 'codex_exec' })}${userMessage('hello fixture')}`);
  const validSrc = path.join(dir, 'valid.jsonl');
  fs.writeFileSync(validSrc, `${sessionMeta(CHILD)}${userMessage('child fixture')}`);
  const valid = path.join(dir, `rollout-2026-01-01T00-00-01-${CHILD}.jsonl.zst`);
  execFileSync('zstd', ['-q', '-f', validSrc, '-o', valid]);
  const subSrc = path.join(dir, 'sub.jsonl');
  fs.writeFileSync(
    subSrc,
    sessionMeta('33333333-3333-4333-8333-333333333333', {
      thread_source: 'subagent',
      parent_thread_id: PARENT,
      agent_path: '/root/fixture',
      source: { subagent: { thread_spawn: { parent_thread_id: PARENT, agent_path: '/root/fixture' } } },
    }),
  );
  const subagent = path.join(dir, `rollout-2026-01-01T00-00-02-33333333-3333-4333-8333-333333333333.jsonl.zst`);
  execFileSync('zstd', ['-q', '-f', subSrc, '-o', subagent]);
  const truncated = path.join(dir, `rollout-2026-01-01T00-00-03-44444444-4444-4444-8444-444444444444.jsonl.zst`);
  fs.copyFileSync(valid, truncated);
  fs.truncateSync(truncated, Math.max(1, fs.statSync(truncated).size - 8));
  const malformed = path.join(dir, `rollout-2026-01-01T00-00-04-55555555-5555-4555-8555-555555555555.jsonl.zst`);
  fs.writeFileSync(malformed, 'not-zstd');
  return { dir, plain, valid, subagent, truncated, malformed };
}

let fixture: ReturnType<typeof fixtureSetup>;
let headerReads: string[];
let validatedReads: string[];

beforeEach(() => {
  fixture = fixtureSetup();
  clearCodexRolloutHeaderFacts();
  headerReads = [];
  validatedReads = [];
  (globalThis as any).__cortexCodexHeaderReadProbe = (filePath: string) => {
    headerReads.push(filePath);
  };
  (globalThis as any).__cortexCodexHeaderValidatedProbe = (filePath: string) => {
    validatedReads.push(filePath);
  };
});

afterEach(() => {
  delete (globalThis as any).__cortexCodexHeaderReadProbe;
  delete (globalThis as any).__cortexCodexHeaderValidatedProbe;
  clearCodexRolloutHeaderFacts();
  fs.rmSync(fixture.dir, { recursive: true, force: true });
});

test('sync and prefetched headers agree on valid archives', async () => {
  const syncSlug = codexSessionSlugFromRolloutFile(fixture.valid);
  expect(syncSlug).toBeString();
  const syncSub = codexSubagentSessionInfoFromRolloutFile(fixture.subagent);
  expect(syncSub?.parentThreadId).toBe(PARENT);

  clearCodexRolloutHeaderFacts();
  const prefetch = await prefetchCodexHeaderFacts([fixture.valid, fixture.subagent, fixture.plain]);
  expect(prefetch).toEqual({ files: 3, cached: 0, probed: 3 });
  expect(codexSessionSlugFromRolloutFile(fixture.valid)).toBe(syncSlug);
  expect(codexSubagentSessionInfoFromRolloutFile(fixture.subagent)).toEqual(syncSub);
  expect(codexSessionOriginatorFromRolloutFile(fixture.plain)).toBe('codex_exec');
  expect(codexSessionOriginatorFromRolloutFile(fixture.valid)).toBeNull();

  const readsAfterWarm = headerReads.length;
  const second = await prefetchCodexHeaderFacts([fixture.valid, fixture.subagent, fixture.plain]);
  expect(second).toEqual({ files: 3, cached: 3, probed: 0 });
  expect(headerReads.length).toBe(readsAfterWarm);
});

test('truncated and malformed archives fail closed in both paths and are never cached', async () => {
  for (const file of [fixture.truncated, fixture.malformed]) {
    expect(codexSessionSlugFromRolloutFile(file)).toBeNull();
    expect(codexSubagentSessionInfoFromRolloutFile(file)).toBeNull();
  }
  const readsAfterSync = headerReads.length;
  const prefetch = await prefetchCodexHeaderFacts([fixture.truncated, fixture.malformed]);
  expect(prefetch.probed).toBe(2);
  expect(codexSessionSlugFromRolloutFile(fixture.truncated)).toBeNull();
  expect(codexSubagentSessionInfoFromRolloutFile(fixture.malformed)).toBeNull();
  expect(headerReads.length).toBeGreaterThan(readsAfterSync);
});

test('prefetch fires the same validation and read probes as the sync reader', async () => {
  await prefetchCodexHeaderFacts([fixture.valid]);
  expect(validatedReads).toEqual([fixture.valid]);
  expect(headerReads).toEqual([fixture.valid]);
});

function segmentMeta(threadId: string, historyId: string, endByteOffset: number, extra: Record<string, unknown> = {}): string {
  return `${JSON.stringify({
    type: 'session_meta',
    payload: {
      id: threadId,
      session_id: threadId,
      cwd: '/tmp/fixture-probe',
      history_base: { thread_id: historyId, end_byte_offset: endByteOffset },
      ...extra,
    },
  })}\n`;
}

function writeSegmentFixture(
  dir: string,
  stamp: string,
  threadId: string,
  segmentId: string,
  metaLine: string,
  compress: boolean,
): string {
  const base = `rollout-${stamp}-${threadId}_${segmentId}.jsonl`;
  if (!compress) {
    const file = path.join(dir, base);
    fs.writeFileSync(file, metaLine);
    return file;
  }
  const src = path.join(dir, `${threadId}-${segmentId}.src.jsonl`);
  fs.writeFileSync(src, metaLine);
  const file = path.join(dir, `${base}.zst`);
  execFileSync('zstd', ['-q', '-f', src, '-o', file]);
  return file;
}

const SEG_THREAD = '66666666-6666-4666-8666-666666666666';
const SEG_ID = '77777777-7777-4777-8777-777777777777';
const BASE_THREAD = '88888888-8888-4888-8888-888888888888';

test('segment history base resolves from a bounded prefix read', () => {
  const plainSeg = writeSegmentFixture(fixture.dir, '2026-01-02T00-00-01', SEG_THREAD, SEG_ID, segmentMeta(SEG_THREAD, BASE_THREAD, 128), false);
  const zstSeg = writeSegmentFixture(fixture.dir, '2026-01-02T00-00-02', SEG_THREAD, SEG_ID, segmentMeta(SEG_THREAD, BASE_THREAD, 128), true);
  expect(rolloutHasHistoryBase(fixture.valid)).toBe(false);
  expect(rolloutHasHistoryBase(plainSeg)).toBe(true);
  expect(rolloutHasHistoryBase(zstSeg)).toBe(true);
  // Cached second read stays consistent without touching the file again.
  expect(rolloutHasHistoryBase(zstSeg)).toBe(true);
});

test('a truncated tail still reports its valid prefix base but the chain fails closed', () => {
  const padding = Array.from({ length: 2000 }, (_, i) => `${JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', text: `pad-${i}-` + 'x'.repeat(140) } })}\n`).join('');
  const zstSeg = writeSegmentFixture(fixture.dir, '2026-01-02T00-00-03', SEG_THREAD, SEG_ID, segmentMeta(SEG_THREAD, BASE_THREAD, 128) + padding, true);
  const cut = path.join(fixture.dir, `rollout-2026-01-02T00-00-04-${SEG_THREAD}_${SEG_ID}.jsonl.zst`);
  fs.copyFileSync(zstSeg, cut);
  fs.truncateSync(cut, Math.max(1, fs.statSync(cut).size - 8));
  // Best effort at listing time: the valid prefix still names its base.
  expect(rolloutHasHistoryBase(cut)).toBe(true);
  // Authority stays closed: chain resolution fails and every consumer
  // degrades to the head file.
  const chain = resolveRolloutHistoryChain(cut, () => null);
  expect(chain.ok).toBe(false);
});

test('an oversized first line falls back to the full read with the same answer', () => {
  const bigMeta = segmentMeta(SEG_THREAD, BASE_THREAD, 128, { padding: 'x'.repeat(300 * 1024) });
  const bigSeg = writeSegmentFixture(fixture.dir, '2026-01-02T00-00-05', SEG_THREAD, SEG_ID, bigMeta, true);
  expect(rolloutHasHistoryBase(bigSeg)).toBe(true);
});

test('a changed file invalidates prefetched facts', async () => {
  await prefetchCodexHeaderFacts([fixture.plain]);
  const before = codexSessionSlugFromRolloutFile(fixture.plain);
  fs.appendFileSync(fixture.plain, `${userMessage('another turn')}\n`);
  await prefetchCodexHeaderFacts([fixture.plain]);
  expect(headerReads.filter((file) => file === fixture.plain).length).toBe(2);
  expect(codexSessionSlugFromRolloutFile(fixture.plain)).toBe(before);
});
