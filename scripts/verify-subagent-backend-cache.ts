#!/usr/bin/env bun
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const fixture = path.join(path.dirname(scriptPath), 'fixtures', 'subagents', 'codex');
const parentId = '11111111-1111-4111-8111-111111111111';
const childId = '22222222-2222-4222-8222-222222222222';
const slug = '-tmp-subagent-fixture';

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

async function verify() {
  const headerReads: string[] = [];
  const registryReads: string[] = [];
  (globalThis as any).__cortexCodexHeaderReadProbe = (filePath: string) => headerReads.push(filePath);
  (globalThis as any).__cortexSubagentRegistryReadProbe = (filePath: string) => registryReads.push(filePath);

  const { getEngine } = await import('../lib/engines');
  const {
    codexSessionSlugFromRolloutFile,
    codexSubagentSessionInfoFromRolloutFile,
  } = await import('../lib/engines/codex');
  const { clearSubagentServerCaches, listSubagents } = await import('../lib/subagents');

  const parentFile = getEngine('codex').getSessionFilePath?.(slug, parentId);
  const childFile = getEngine('codex').getSessionFilePath?.(slug, childId);
  if (!parentFile || !childFile?.endsWith('.zst')) throw new Error('Fixture rollout paths were not resolved.');

  assert.equal(codexSessionSlugFromRolloutFile(childFile), null,
    'a transient decoder validation failure fails closed');
  assert.equal(codexSessionSlugFromRolloutFile(childFile), slug,
    'a transient decoder failure is not cached as a durable missing session');
  assert.equal(codexSubagentSessionInfoFromRolloutFile(childFile)?.parentThreadId, parentId);
  assert.equal(codexSessionSlugFromRolloutFile(childFile), slug);
  assert.equal(codexSubagentSessionInfoFromRolloutFile(childFile)?.agentPath, '/root/alpha');
  assert.equal(headerReads.filter((file) => file === childFile).length, 2,
    'only the failed validation retries; successful slug and sub-agent metadata share one cached read');

  const readFailMarker = process.env.SUBAGENT_BACKEND_CACHE_FAIL_READ_MARKER!;
  fs.writeFileSync(readFailMarker, '1');
  try {
    assert.deepEqual(listSubagents('codex', slug, childId), [],
      'a transient registry decoder failure returns no unverified rows');
  } finally {
    fs.rmSync(readFailMarker, { force: true });
  }
  assert.equal(listSubagents('codex', slug, childId).length, 1,
    'a transient registry decoder failure is not cached for the unchanged source revision');

  const first = listSubagents('codex', slug, parentId);
  assert.equal(first.length, 2);
  first[0].label = 'mutated caller copy';
  const second = listSubagents('codex', slug, parentId);
  assert.notEqual(second[0].label, 'mutated caller copy', 'registry cache returns caller-isolated rows');
  assert.equal(registryReads.filter((file) => file === parentFile).length, 1,
    'unchanged registry reads provider JSONL only once');

  clearSubagentServerCaches();
  assert.equal(codexSessionSlugFromRolloutFile(childFile), slug, 'cache purge keeps provider readback available');
  assert.equal(headerReads.filter((file) => file === childFile).length, 3,
    'privacy purge evicts cached child header facts');
  assert.equal(listSubagents('codex', slug, parentId).length, 2);
  assert.equal(registryReads.filter((file) => file === parentFile).length, 2,
    'privacy purge evicts cached child registry rows');

  fs.appendFileSync(parentFile, '\n');
  const changed = listSubagents('codex', slug, parentId);
  assert.equal(changed.length, 2);
  assert.equal(registryReads.filter((file) => file === parentFile).length, 3,
    'source revision invalidates the compact registry cache');

  const { GET: registryGet } = await import('../app/api/session/[slug]/[sessionId]/subagents/route');
  const registryResponse = await registryGet(
    new Request(`http://cortex.local/api/session/${slug}/${parentId}/subagents?provider=codex`),
    { params: Promise.resolve({ slug, sessionId: parentId }) },
  );
  assert.equal(registryResponse.status, 200);
  assert.match(registryResponse.headers.get('server-timing') || '', /^registry;dur=\d+(?:\.\d+)?$/,
    'registry route exposes content-free server timing');

  const { GET: pageGet } = await import('../app/api/session/[slug]/[sessionId]/subagents/[agentId]/page/route');
  const pageResponse = await pageGet(
    new Request(`http://cortex.local/api/session/${slug}/${parentId}/subagents/${childId}/page?provider=codex`),
    { params: Promise.resolve({ slug, sessionId: parentId, agentId: childId }) },
  );
  assert.equal(pageResponse.status, 200);
  assert.match(pageResponse.headers.get('server-timing') || '', /^read;dur=\d+(?:\.\d+)?, page;dur=\d+(?:\.\d+)?$/,
    'child page route exposes read/page timing without transcript content');

  const malformed = path.join(path.dirname(childFile), 'rollout-malformed-50000000-0000-4000-8000-000000000005.jsonl.zst');
  fs.writeFileSync(malformed, 'not-zstd');
  assert.equal(codexSessionSlugFromRolloutFile(malformed), null, 'malformed zstd metadata fails closed');
  assert.equal(codexSubagentSessionInfoFromRolloutFile(malformed), null, 'malformed zstd cannot authorize a child');
  const truncated = path.join(path.dirname(childFile), 'rollout-truncated-70000000-0000-4000-8000-000000000007.jsonl.zst');
  fs.copyFileSync(childFile, truncated);
  fs.truncateSync(truncated, Math.max(1, fs.statSync(truncated).size - 8));
  assert.equal(codexSessionSlugFromRolloutFile(truncated), null,
    'a valid metadata prefix with a truncated archive tail fails closed');
  assert.equal(codexSubagentSessionInfoFromRolloutFile(truncated), null,
    'a truncated archive tail never authorizes a parent-child binding');
  const raceFile = path.join(path.dirname(childFile), 'rollout-race-80000000-0000-4000-8000-000000000008.jsonl.zst');
  const replacementPlain = path.join(path.dirname(childFile), 'race-replacement.jsonl');
  const replacementZstd = `${replacementPlain}.zst`;
  fs.copyFileSync(childFile, raceFile);
  fs.writeFileSync(replacementPlain, `${JSON.stringify({
    type: 'session_meta',
    payload: {
      id: '80000000-0000-4000-8000-000000000008',
      session_id: '80000000-0000-4000-8000-000000000008',
      cwd: '/tmp/subagent-race-new',
      thread_source: 'subagent',
      parent_thread_id: parentId,
      source: { subagent: { thread_spawn: { parent_thread_id: parentId, agent_path: '/root/race-new' } } },
    },
  })}\n`);
  execFileSync(process.env.SUBAGENT_BACKEND_CACHE_REAL_ZSTD!, ['-q', '-f', replacementPlain, '-o', replacementZstd]);
  (globalThis as any).__cortexCodexHeaderValidatedProbe = (filePath: string) => {
    if (filePath !== raceFile) return;
    delete (globalThis as any).__cortexCodexHeaderValidatedProbe;
    fs.renameSync(replacementZstd, raceFile);
  };
  assert.equal(codexSessionSlugFromRolloutFile(raceFile), null,
    'a zstd replaced between integrity validation and prefix read fails revision authority');
  assert.equal(codexSessionSlugFromRolloutFile(raceFile), '-tmp-subagent-race-new',
    'the replacement can be authorized only by a fresh validation/read cycle');
  const oversized = path.join(path.dirname(childFile), 'rollout-oversized-60000000-0000-4000-8000-000000000006.jsonl.zst');
  const oversizedFd = fs.openSync(oversized, 'w');
  try { fs.ftruncateSync(oversizedFd, 256 * 1024 * 1024 + 1); } finally { fs.closeSync(oversizedFd); }
  assert.equal(codexSessionSlugFromRolloutFile(oversized), null, 'oversized compressed metadata fails closed before authorization');

  fs.unlinkSync(childFile);
  assert.equal(codexSessionSlugFromRolloutFile(childFile), null, 'deleted source invalidates cached metadata');
  console.log('Sub-agent backend metadata and registry cache verification passed.');
}

if (process.env.SUBAGENT_BACKEND_CACHE_CHILD === '1') {
  await verify();
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-subagent-cache-'));
  const home = path.join(root, 'home');
  const codexDir = path.join(root, 'codex', 'sessions', '2026', '09', '25');
  const bin = path.join(root, 'bin');
  const failMarker = path.join(root, 'zstd-validation-failed-once');
  const readFailMarker = path.join(root, 'zstd-read-failure');
  const realZstd = findExecutable('zstd');
  if (!realZstd) throw new Error('zstd is required for the sub-agent cache verifier.');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  const proxy = path.join(bin, 'zstd-proxy.cjs');
  fs.writeFileSync(proxy, [
    "const fs = require('node:fs');",
    "const { spawnSync } = require('node:child_process');",
    "const args = process.argv.slice(2);",
    "if (args[0] === '-t' && !fs.existsSync(process.env.SUBAGENT_BACKEND_CACHE_FAIL_MARKER)) {",
    "  fs.writeFileSync(process.env.SUBAGENT_BACKEND_CACHE_FAIL_MARKER, '1');",
    "  process.exit(1);",
    "}",
    "if (args[0] === '-dc' && fs.existsSync(process.env.SUBAGENT_BACKEND_CACHE_FAIL_READ_MARKER)) process.exit(1);",
    "const result = spawnSync(process.env.SUBAGENT_BACKEND_CACHE_REAL_ZSTD, args, { stdio: 'inherit' });",
    "process.exit(result.status ?? 1);",
  ].join('\n'));
  const shim = path.join(bin, process.platform === 'win32' ? 'zstd.cmd' : 'zstd');
  fs.writeFileSync(shim, process.platform === 'win32'
    ? `@"${process.execPath}" "${proxy}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${proxy}" "$@"\n`, { mode: 0o700 });
  const parentFile = path.join(codexDir, `rollout-2026-09-25T00-00-00-${parentId}.jsonl`);
  const childFile = path.join(codexDir, `rollout-2026-09-25T00-00-01-${childId}.jsonl`);
  fs.copyFileSync(path.join(fixture, 'parent.jsonl'), parentFile);
  fs.copyFileSync(path.join(fixture, 'alpha.jsonl'), childFile);
  execFileSync(realZstd, ['-q', '--rm', childFile]);
  try {
    const result = spawnSync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}${path.delimiter}${process.env.PATH || ''}`,
        CORTEX_DATA_DIR: path.join(root, 'cortex-state'),
        CORTEX_SESSION_CATALOG_TEST_MODE: '1',
        CORTEX_SESSION_CATALOG_TEST_ROOT: root,
        SUBAGENT_BACKEND_CACHE_CHILD: '1',
        SUBAGENT_BACKEND_CACHE_FAIL_MARKER: failMarker,
        SUBAGENT_BACKEND_CACHE_FAIL_READ_MARKER: readFailMarker,
        SUBAGENT_BACKEND_CACHE_REAL_ZSTD: realZstd,
      },
      encoding: 'utf8',
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) process.exitCode = result.status || 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
