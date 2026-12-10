import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allUsageEvents } from '../lib/usage/aggregate';
import type { UsageEvent, UsageFileSummary, UsageScanIndex } from '../lib/usage/types';
import { createSessionForkBoundary } from '../lib/session-fork/boundary';
import { mintSessionForkFirstSendCapability } from '../lib/session-fork/capability';
import { claimSessionForkFirstSend, SessionForkDispatchError } from '../lib/session-fork/dispatch';
import { transitionSessionForkOperation } from '../lib/session-fork/operation';
import { readSessionForkSnapshot, writeSessionForkSnapshot } from '../lib/session-fork/snapshot';
import {
  adoptDurableSessionForkTarget,
  readDurableSessionForkTarget,
  SessionForkTargetStoreError,
} from '../lib/session-fork/target-store';
import { createSessionForkCapabilityRecord } from '../lib/session-fork/types';
import { ENGINE_KINDS } from '../lib/engines/types';
import type { ChatMessage } from '../lib/types';

const soak = process.argv.includes('--soak');
const settleMs = soak ? 60_000 : 0;
const measuredCycles = 20;
const warmupCycles = 5;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-recovery-'));
const cwd = path.join(root, 'workspace');
fs.mkdirSync(cwd);

function source(sessionId: string) {
  return { provider: 'codex' as const, providerHomeKey: 'fixture-home', sessionId, slug: 'fixture-project' };
}

function messages(generation: number): ChatMessage[] {
  return [
    { role: 'user', text: `shared inherited question ${generation}` },
    { role: 'assistant', text: `shared inherited answer ${generation}` },
  ];
}

function publishLifecycle(index: number): string {
  const forkId = `fork_recovery_${String(index).padStart(3, '0')}`;
  const rows = messages(index);
  const boundary = createSessionForkBoundary({
    source: source(`source-${index}`),
    sourceRevision: `revision-${index}`,
    messages: rows,
    completedMessageCount: rows.length,
    activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId, boundary, messages: rows, cwd, root });
  const capability = mintSessionForkFirstSendCapability({ forkId, provider: 'claude', cwd });
  const requestDigest = index.toString(16).padStart(64, '0');
  const claim = claimSessionForkFirstSend({ capability, currentRequestDigest: requestDigest, root });
  assert.equal(claim.kind, 'claimed');
  assert.equal(claimSessionForkFirstSend({ capability, currentRequestDigest: requestDigest, root }).kind, 'existing');
  adoptDurableSessionForkTarget({
    forkId,
    lease: claim.lease,
    target: { provider: 'claude', sessionId: `child-${index}`, slug: 'fixture-project', cwd },
    root,
  });
  assert.equal(readDurableSessionForkTarget({ forkId, root })?.sessionId, `child-${index}`);
  assert.equal(readSessionForkSnapshot({ forkId, root }).messages.length, rows.length);
  return forkId;
}

function stagingEntries(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.name.startsWith('.staging-') || entry.name.startsWith('.dispatch-') || entry.name.startsWith('.target-')) out.push(full);
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

function usageFile(filePath: string, events: UsageEvent[]): UsageFileSummary {
  return { provider: 'claude', filePath, mtimeMs: 1, size: 1, events };
}

try {
  // A portable archive cannot duplicate provider usage because its schema has
  // only visible role/text rows. A native provider copy, when later qualified,
  // is deduplicated by the provider event identity; a genuinely new paid call
  // keeps its distinct identity even when its text is identical.
  const tokenEvent = (sessionId: string, dedupKey: string): UsageEvent => ({
    provider: 'claude',
    model: 'claude-opus-5',
    timestamp: '2026-09-16T00:00:00.000Z',
    cwd,
    sessionId,
    dedupKey,
    tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
  });
  const parentEvent = tokenEvent('parent', 'claude:message-parent:request-parent');
  const copiedNativeEvent = { ...parentEvent, sessionId: 'native-child' };
  const realChildEvent = tokenEvent('native-child', 'claude:message-child:request-child');
  const paidDuplicateTextEvent = tokenEvent('portable-child', 'claude:message-paid-duplicate:request-paid-duplicate');
  const usageIndex: UsageScanIndex = {
    scannedAt: '2026-09-16T00:00:00.000Z',
    files: {
      parent: usageFile('/fixture/parent.jsonl', [parentEvent]),
      nativeChild: usageFile('/fixture/native-child.jsonl', [copiedNativeEvent, realChildEvent]),
      portableChild: usageFile('/fixture/portable-child.jsonl', [paidDuplicateTextEvent]),
    },
  };
  const usageEvents = allUsageEvents(usageIndex);
  assert.equal(usageEvents.length, 3, 'copied native usage is deduped while two real paid child calls remain');
  assert.equal(usageEvents.reduce((sum, event) => sum + event.tokens.input + event.tokens.output, 0), 360);

  const lineageRows: ChatMessage[] = [
    { role: 'user', text: 'same visible text' },
    { role: 'assistant', text: 'same visible text', usage: { inputTokens: 999_999, outputTokens: 999_999 } as never },
  ];
  const lineageBoundary = createSessionForkBoundary({
    source: source('lineage-parent'), sourceRevision: 'lineage-1', messages: lineageRows,
    completedMessageCount: lineageRows.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId: 'fork_lineage_root', boundary: lineageBoundary, messages: lineageRows, cwd, root });
  const firstArchive = readSessionForkSnapshot({ forkId: 'fork_lineage_root', root });
  assert.deepEqual(Object.keys(firstArchive.messages[1]).sort(), ['role', 'text'], 'portable history must not persist usage metadata');

  const secondRows: ChatMessage[] = [
    ...firstArchive.messages,
    { role: 'user', text: 'generation two question' },
    { role: 'assistant', text: 'generation two answer' },
  ];
  const secondBoundary = createSessionForkBoundary({
    source: source('lineage-child-1'), sourceRevision: 'lineage-2', messages: secondRows,
    completedMessageCount: secondRows.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId: 'fork_lineage_second', boundary: secondBoundary, messages: secondRows, cwd, root });
  fs.rmSync(path.join(root, 'fork_lineage_root'), { recursive: true });
  const secondArchive = readSessionForkSnapshot({ forkId: 'fork_lineage_second', root });
  const thirdRows: ChatMessage[] = [
    ...secondArchive.messages,
    { role: 'user', text: 'generation three question' },
    { role: 'assistant', text: 'generation three answer' },
  ];
  const thirdBoundary = createSessionForkBoundary({
    source: source('lineage-child-2'), sourceRevision: 'lineage-3', messages: thirdRows,
    completedMessageCount: thirdRows.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId: 'fork_lineage_third', boundary: thirdBoundary, messages: thirdRows, cwd, root });
  const thirdArchive = readSessionForkSnapshot({ forkId: 'fork_lineage_third', root });
  assert.equal(thirdArchive.messages.length, 6);
  assert.equal(thirdArchive.messages.filter((row) => row.text === 'same visible text').length, 2,
    'three-generation materialization must retain the original prefix exactly once');
  assert.equal('parentForkId' in JSON.parse(fs.readFileSync(path.join(root, 'fork_lineage_third', 'manifest.json'), 'utf8')), false,
    'snapshots are flat immutable archives, so an ancestor cycle cannot be encoded');

  // Unknown/partial first-send state remains one durable dispatch and cannot
  // silently send a second child or claim readiness.
  const unresolvedRows = messages(900);
  const unresolvedBoundary = createSessionForkBoundary({
    source: source('unresolved-source'), sourceRevision: 'unresolved-revision', messages: unresolvedRows,
    completedMessageCount: unresolvedRows.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId: 'fork_unresolved', boundary: unresolvedBoundary, messages: unresolvedRows, cwd, root });
  const unresolvedCapability = mintSessionForkFirstSendCapability({ forkId: 'fork_unresolved', provider: 'claude', cwd });
  const unresolved = claimSessionForkFirstSend({ capability: unresolvedCapability, currentRequestDigest: 'e'.repeat(64), root });
  assert.equal(unresolved.kind, 'claimed');
  assert.equal(readDurableSessionForkTarget({ forkId: 'fork_unresolved', root }), null);
  assert.equal(claimSessionForkFirstSend({ capability: unresolvedCapability, currentRequestDigest: 'e'.repeat(64), root }).kind, 'existing');
  assert.throws(
    () => claimSessionForkFirstSend({ capability: unresolvedCapability, currentRequestDigest: 'f'.repeat(64), root }),
    (error) => error instanceof SessionForkDispatchError && error.code === 'reconciliation_required',
  );

  // An injected ENOSPC before publication cleans staging and leaves no readable
  // target. The parent/archive created earlier remains readable.
  const diskRows = messages(901);
  const diskBoundary = createSessionForkBoundary({
    source: source('disk-source'), sourceRevision: 'disk-revision', messages: diskRows,
    completedMessageCount: diskRows.length, activeTurn: false,
  });
  const originalWriteFileSync = fs.writeFileSync;
  (fs as typeof fs & { writeFileSync: typeof fs.writeFileSync }).writeFileSync = ((filePath: fs.PathOrFileDescriptor, ...args: unknown[]) => {
    if (String(filePath).includes('.staging-fork_diskfull')) {
      throw Object.assign(new Error('fixture disk full'), { code: 'ENOSPC' });
    }
    return (originalWriteFileSync as (...values: unknown[]) => unknown)(filePath, ...args);
  }) as typeof fs.writeFileSync;
  try {
    assert.throws(() => writeSessionForkSnapshot({ forkId: 'fork_diskfull', boundary: diskBoundary, messages: diskRows, cwd, root }), /disk full/);
  } finally {
    (fs as typeof fs & { writeFileSync: typeof fs.writeFileSync }).writeFileSync = originalWriteFileSync;
  }
  assert.equal(fs.existsSync(path.join(root, 'fork_diskfull')), false);
  assert.deepEqual(stagingEntries(), []);
  assert.equal(readSessionForkSnapshot({ forkId: 'fork_lineage_third', root }).messages.length, 6);
  assert.equal(transitionSessionForkOperation('preparing', 'cancelled'), 'cancelled');

  // Native usage attribution stays unavailable rather than being advertised
  // from fixture-only evidence.
  const capabilities = createSessionForkCapabilityRecord();
  for (const provider of ENGINE_KINDS) assert.equal(capabilities[provider].native, 'disabled');

  for (let index = 0; index < warmupCycles; index++) publishLifecycle(1_000 + index);
  const baselineListeners = process.eventNames().reduce((sum, event) => sum + process.listenerCount(event), 0);
  const rss: number[] = [];
  for (let index = 0; index < measuredCycles; index++) {
    const forkId = publishLifecycle(2_000 + index);
    // Flag-off readback is intentionally supported: durable read APIs have no
    // feature-flag gate and do not mutate or delete the snapshot.
    const previousFlag = process.env.CORTEX_SESSION_FORKS;
    process.env.CORTEX_SESSION_FORKS = '0';
    assert.equal(readSessionForkSnapshot({ forkId, root }).messages.length, 2);
    if (previousFlag === undefined) delete process.env.CORTEX_SESSION_FORKS;
    else process.env.CORTEX_SESSION_FORKS = previousFlag;
    if (settleMs) await new Promise((resolve) => setTimeout(resolve, settleMs));
    const bunRuntime = (globalThis as typeof globalThis & { Bun?: { gc?: (force?: boolean) => void } }).Bun;
    if (typeof bunRuntime?.gc === 'function') bunRuntime.gc(true);
    rss.push(process.memoryUsage().rss);
  }
  const finalListeners = process.eventNames().reduce((sum, event) => sum + process.listenerCount(event), 0);
  const firstMedian = median(rss.slice(0, 5));
  const lastMedian = median(rss.slice(-5));
  const growth = lastMedian - firstMedian;
  const bound = Math.max(20 * 1024 * 1024, firstMedian * 0.1);
  assert.ok(growth <= bound, `settled RSS grew by ${growth} bytes (bound ${bound})`);
  assert.equal(finalListeners, baselineListeners, 'fork lifecycle must not leak process listeners');
  assert.deepEqual(stagingEntries(), [], 'atomic lifecycle must not leave staging files');

  // Corrupt receipt recovery fails closed while retaining the durable archive.
  const corruptFork = publishLifecycle(9_999);
  fs.writeFileSync(path.join(root, corruptFork, 'target.json'), '{broken');
  assert.throws(
    () => readDurableSessionForkTarget({ forkId: corruptFork, root }),
    (error) => error instanceof SessionForkTargetStoreError && error.code === 'target_corrupt',
  );
  assert.equal(readSessionForkSnapshot({ forkId: corruptFork, root }).messages.length, 2);

  console.log(JSON.stringify({
    ok: true,
    mode: soak ? 'soak-60s' : 'quick',
    cycles: measuredCycles,
    firstMedianRss: firstMedian,
    lastMedianRss: lastMedian,
    growthBytes: growth,
    growthBoundBytes: bound,
    listeners: finalListeners,
    usageEvents: usageEvents.length,
  }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
