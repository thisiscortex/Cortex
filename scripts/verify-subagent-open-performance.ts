#!/usr/bin/env bun
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const WARMUPS = 5;
const SAMPLES = 30;
const parentId = '10000000-0000-4000-8000-000000000001';
const plainId = '20000000-0000-4000-8000-000000000002';
const zstdId = '30000000-0000-4000-8000-000000000003';
const nestedId = '40000000-0000-4000-8000-000000000004';
const fixtureCwd = '/tmp/subagent-open-performance';
const slug = '-tmp-subagent-open-performance';

type Metric = {
  sourceColdMs: number;
  warmMs: number[];
  responseBytes: number;
  visibleMessages: number;
  sourceColdDecoderCalls: number;
  warmDecoderCalls: number;
};

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function elapsed<T>(run: () => T): { value: T; ms: number } {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
}

async function elapsedAsync<T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await run();
  return { value, ms: performance.now() - started };
}

function zstdCalls(logFile: string): number {
  try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length; }
  catch { return 0; }
}

async function runChild() {
  const counts = new Map<string, number>();
  (globalThis as typeof globalThis & { __cortexSessionPerformanceProbe?: (name: string) => void }).__cortexSessionPerformanceProbe = (name) => {
    counts.set(name, (counts.get(name) || 0) + 1);
  };
  const { listSubagents, pageSubagentConversation, readSubagentConversation } = await import('../lib/subagents');
  const logFile = process.env.SUBAGENT_PERF_ZSTD_LOG!;

  const measure = async (agentId: string): Promise<Metric> => {
    const beforeCold = zstdCalls(logFile);
    const sourceCold = await elapsedAsync(() => readSubagentConversation('codex', slug, parentId, agentId));
    const afterCold = zstdCalls(logFile);
    const page = pageSubagentConversation(sourceCold.value, null, '');
    const warmMs: number[] = [];
    for (let index = 0; index < WARMUPS; index += 1) await readSubagentConversation('codex', slug, parentId, agentId);
    for (let index = 0; index < SAMPLES; index += 1) {
      warmMs.push((await elapsedAsync(() => readSubagentConversation('codex', slug, parentId, agentId))).ms);
    }
    const afterWarm = zstdCalls(logFile);
    return {
      sourceColdMs: sourceCold.ms,
      warmMs,
      responseBytes: Buffer.byteLength(JSON.stringify(page)),
      visibleMessages: page.messages.length,
      sourceColdDecoderCalls: afterCold - beforeCold,
      warmDecoderCalls: afterWarm - afterCold,
    };
  };

  const plain = await measure(plainId);
  const beforePlainRegistry = zstdCalls(logFile);
  const plainRegistryCold = elapsed(() => listSubagents('codex', slug, plainId));
  const afterPlainRegistryCold = zstdCalls(logFile);
  const plainRegistryWarm: number[] = [];
  for (let index = 0; index < WARMUPS; index += 1) listSubagents('codex', slug, plainId);
  for (let index = 0; index < SAMPLES; index += 1) plainRegistryWarm.push(elapsed(() => listSubagents('codex', slug, plainId)).ms);
  const afterPlainRegistryWarm = zstdCalls(logFile);

  const zstd = await measure(zstdId);
  const beforeZstdRegistry = zstdCalls(logFile);
  const zstdRegistryCold = elapsed(() => listSubagents('codex', slug, zstdId));
  const afterZstdRegistryCold = zstdCalls(logFile);
  const zstdRegistryWarm: number[] = [];
  for (let index = 0; index < WARMUPS; index += 1) listSubagents('codex', slug, zstdId);
  for (let index = 0; index < SAMPLES; index += 1) zstdRegistryWarm.push(elapsed(() => listSubagents('codex', slug, zstdId)).ms);
  const afterZstdRegistryWarm = zstdCalls(logFile);

  assert.equal(plain.visibleMessages, zstd.visibleMessages, 'plain/zstd fixtures must expose the same small visible transcript');
  assert.equal(plainRegistryCold.value.length, 1, 'plain child exposes one nested child');
  assert.equal(zstdRegistryCold.value.length, 1, 'zstd child exposes one nested child');
  assert(plain.responseBytes < 512 * 1024 && zstd.responseBytes < 512 * 1024, 'opening pages stay response-bounded');
  assert.equal(plain.sourceColdDecoderCalls + plain.warmDecoderCalls
    + afterPlainRegistryWarm - beforePlainRegistry, 0, 'plain child path never starts zstd');
  assert((counts.get('codex_normalize') || 0) <= 2, 'each source revision normalizes at most once across cold and warm opens');
  assert(zstd.sourceColdDecoderCalls <= 3, 'source-cold transcript uses only validation, bounded metadata and one full decoder');
  assert.equal(zstd.warmDecoderCalls, 0, 'warm transcript reads start no zstd decoders');
  assert(afterZstdRegistryCold - beforeZstdRegistry <= 1, 'source-cold nested registry performs at most one full decoder');
  assert.equal(afterZstdRegistryWarm - afterZstdRegistryCold, 0, 'warm nested registry reads start no zstd decoders');

  const summarize = (metric: Metric, registryCold: number, registryWarm: readonly number[], registryColdDecoders: number, registryWarmDecoders: number) => ({
    sourceColdTranscriptMs: Number(metric.sourceColdMs.toFixed(3)),
    warmTranscriptP50Ms: Number(percentile(metric.warmMs, 0.5).toFixed(3)),
    warmTranscriptP95Ms: Number(percentile(metric.warmMs, 0.95).toFixed(3)),
    sourceColdRegistryMs: Number(registryCold.toFixed(3)),
    warmRegistryP50Ms: Number(percentile(registryWarm, 0.5).toFixed(3)),
    warmRegistryP95Ms: Number(percentile(registryWarm, 0.95).toFixed(3)),
    visibleMessages: metric.visibleMessages,
    responseBytes: metric.responseBytes,
    sourceColdTranscriptDecoderCalls: metric.sourceColdDecoderCalls,
    warmTranscriptDecoderCalls: metric.warmDecoderCalls,
    sourceColdRegistryDecoderCalls: registryColdDecoders,
    warmRegistryDecoderCalls: registryWarmDecoders,
  });

  process.stdout.write(`${JSON.stringify({
    schemaVersion: 1,
    kind: 'hermetic_backend_fixture_phase1',
    measurementState: process.env.SUBAGENT_PERF_WORKTREE_DIRTY === '1' ? 'uncommitted_worktree' : 'committed',
    workingTreeDirty: process.env.SUBAGENT_PERF_WORKTREE_DIRTY === '1',
    warmupCount: WARMUPS,
    sampleCount: SAMPLES,
    contentIncluded: false,
    environment: {
      platform: process.platform,
      architecture: process.arch,
      node: process.version,
      bun: process.versions.bun || null,
      commit: process.env.SUBAGENT_PERF_COMMIT || null,
    },
    fixtures: {
      plainBytes: Number(process.env.SUBAGENT_PERF_PLAIN_BYTES),
      zstdCompressedBytes: Number(process.env.SUBAGENT_PERF_ZSTD_COMPRESSED_BYTES),
      zstdDecodedBytes: Number(process.env.SUBAGENT_PERF_ZSTD_DECODED_BYTES),
      plainSha256: process.env.SUBAGENT_PERF_PLAIN_SHA256,
      zstdSha256: process.env.SUBAGENT_PERF_ZSTD_SHA256,
    },
    operationCounts: Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))),
    plain: summarize(
      plain, plainRegistryCold.ms, plainRegistryWarm,
      afterPlainRegistryCold - beforePlainRegistry,
      afterPlainRegistryWarm - afterPlainRegistryCold,
    ),
    zstd: summarize(
      zstd, zstdRegistryCold.ms, zstdRegistryWarm,
      afterZstdRegistryCold - beforeZstdRegistry,
      afterZstdRegistryWarm - afterZstdRegistryCold,
    ),
  })}\n`);
}

function findExecutable(name: string): string | null {
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd'] : [''];
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension}`);
      try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* keep looking */ }
    }
  }
  return null;
}

function hiddenRecord(index: number, bytes: number): string {
  let blob = '';
  for (let part = 0; blob.length < bytes; part += 1) {
    blob += createHash('sha256').update(`${index}:${part}`).digest('hex');
  }
  return JSON.stringify({ type: 'event_msg', payload: { type: 'subagent_perf_hidden', index, blob: blob.slice(0, bytes) } });
}

function sessionMeta(id: string, threadSource: 'user' | 'subagent', parentThreadId?: string): string {
  return JSON.stringify({
    type: 'session_meta', timestamp: '2026-10-26T00:00:00.000Z',
    payload: {
      id, session_id: id, cwd: fixtureCwd, thread_source: threadSource,
      ...(parentThreadId ? {
        parent_thread_id: parentThreadId,
        agent_path: `/root/${id.slice(0, 4)}`,
        source: { subagent: { thread_spawn: { parent_thread_id: parentThreadId, depth: 1 } } },
      } : {}),
    },
  });
}

function childLines(id: string, decodedBytes: number): string[] {
  const lines = [
    sessionMeta(id, 'subagent', parentId),
    JSON.stringify({ type: 'response_item', timestamp: '2026-10-26T00:00:01.000Z', payload: {
      type: 'agent_message', author: '/root', recipient: `/root/${id.slice(0, 4)}`,
      content: [{ type: 'input_text', text: `Message Type: NEW_TASK\nTask name: /root/${id.slice(0, 4)}\nSender: /root\nPayload:\n` }],
      encrypted_content: 'encrypted-fixture',
    } }),
    JSON.stringify({ type: 'event_msg', timestamp: '2026-10-26T00:00:02.000Z', payload: {
      type: 'item_completed', item: { type: 'SubAgentActivity', kind: 'started', agent_thread_id: nestedId, agent_path: `/root/${id.slice(0, 4)}/nested` },
    } }),
  ];
  const hiddenCount = Math.max(1, Math.floor(decodedBytes / (16 * 1024)));
  for (let index = 0; index < hiddenCount; index += 1) lines.push(hiddenRecord(index, 16 * 1024));
  for (let index = 0; index < 8; index += 1) {
    lines.push(JSON.stringify({ type: 'response_item', timestamp: `2026-10-26T00:01:${String(index).padStart(2, '0')}.000Z`, payload: {
      type: 'message', role: index % 2 ? 'assistant' : 'user', content: [{ type: index % 2 ? 'output_text' : 'input_text', text: `visible fixture ${index}` }],
    } }));
  }
  return lines;
}

function writeLines(file: string, lines: readonly string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

if (process.env.SUBAGENT_PERF_CHILD === '1') {
  await runChild();
} else {
  const realZstd = findExecutable('zstd');
  assert(realZstd, 'zstd is required for the sub-agent open performance verifier');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-subagent-open-perf-'));
  const home = path.join(root, 'home');
  const day = path.join(root, 'codex', 'sessions', '2026', '10', '26');
  const bin = path.join(root, 'bin');
  const decoderLog = path.join(root, 'zstd-calls.log');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(decoderLog, '');
  const proxy = path.join(bin, 'zstd-proxy.cjs');
  fs.writeFileSync(proxy, [
    "const fs = require('node:fs');",
    "const { spawnSync } = require('node:child_process');",
    "fs.appendFileSync(process.env.SUBAGENT_PERF_ZSTD_LOG, '1\\n');",
    "const result = spawnSync(process.env.SUBAGENT_PERF_REAL_ZSTD, process.argv.slice(2), { stdio: 'inherit' });",
    "process.exit(result.status ?? 1);",
  ].join('\n'));
  const shim = path.join(bin, process.platform === 'win32' ? 'zstd.cmd' : 'zstd');
  fs.writeFileSync(shim, process.platform === 'win32'
    ? `@"${process.execPath}" "${proxy}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${proxy}" "$@"\n`, { mode: 0o700 });

  const parentFile = path.join(day, `rollout-2026-10-26T00-00-00-${parentId}.jsonl`);
  writeLines(parentFile, [
    sessionMeta(parentId, 'user'),
    ...[plainId, zstdId].map((id, index) => JSON.stringify({ type: 'event_msg', timestamp: `2026-10-26T00:00:0${index + 1}.000Z`, payload: {
      type: 'item_completed', item: { type: 'SubAgentActivity', kind: 'started', agent_thread_id: id, agent_path: `/root/${id.slice(0, 4)}` },
    } })),
  ]);
  writeLines(path.join(day, `rollout-2026-10-26T00-00-01-${plainId}.jsonl`), childLines(plainId, 2 * 1024 * 1024));
  const plainFile = path.join(day, `rollout-2026-10-26T00-00-01-${plainId}.jsonl`);
  const zstdPlain = path.join(day, `rollout-2026-10-26T00-00-02-${zstdId}.jsonl`);
  const zstdFile = `${zstdPlain}.zst`;
  writeLines(zstdPlain, childLines(zstdId, 8 * 1024 * 1024));
  const zstdDecodedBytes = fs.statSync(zstdPlain).size;
  const compressed = spawnSync(realZstd, ['-q', '-f', zstdPlain, '-o', zstdFile], { encoding: 'utf8' });
  if (compressed.status !== 0) throw new Error(compressed.stderr || 'Could not create zstd performance fixture.');
  fs.unlinkSync(zstdPlain);
  const digest = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: path.dirname(scriptPath), encoding: 'utf8' }).stdout?.trim() || '';
  const workingTreeDirty = !!spawnSync('git', ['status', '--porcelain'], { cwd: path.dirname(scriptPath), encoding: 'utf8' }).stdout?.trim();

  try {
    const result = spawnSync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}${path.delimiter}${process.env.PATH || ''}`,
        CORTEX_DATA_DIR: path.join(root, 'cortex-state'),
        CORTEX_SESSION_CATALOG_TEST_MODE: '1',
        CORTEX_SESSION_CATALOG_TEST_ROOT: root,
        SUBAGENT_PERF_CHILD: '1',
        SUBAGENT_PERF_REAL_ZSTD: realZstd,
        SUBAGENT_PERF_ZSTD_LOG: decoderLog,
        SUBAGENT_PERF_COMMIT: commit,
        SUBAGENT_PERF_WORKTREE_DIRTY: workingTreeDirty ? '1' : '0',
        SUBAGENT_PERF_PLAIN_BYTES: String(fs.statSync(plainFile).size),
        SUBAGENT_PERF_ZSTD_COMPRESSED_BYTES: String(fs.statSync(zstdFile).size),
        SUBAGENT_PERF_ZSTD_DECODED_BYTES: String(zstdDecodedBytes),
        SUBAGENT_PERF_PLAIN_SHA256: digest(plainFile),
        SUBAGENT_PERF_ZSTD_SHA256: digest(zstdFile),
      },
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) process.exitCode = result.status || 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
