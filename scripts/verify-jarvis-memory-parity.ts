import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-jarvis-memory-'));
const previousStateRoot = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');

const projectSlug = '-tmp-cortex-jarvis-memory-project';
const request = 'Implement the requested change without creating a branch.';
const claim = 'Never create or switch Git branches unless the user explicitly requests it.';

try {
  const memory = await import('../lib/memory');
  const { realtimeExecutorContext } = await import('../lib/voice/realtime-executor-context');
  const { stripBrowserMemory } = await import('../lib/browser-memory');
  const { stripSurfaceContext } = await import('../lib/surface-context');

  await memory.writeMemory({
    scope: 'project',
    subject: 'git.branching',
    kind: 'constraint',
    claim,
    why: 'The user owns branch selection.',
    importance: 1,
    confidence: 1,
    volatility: 0,
  }, {
    providerKind: 'codex',
    slug: projectSlug,
    sessionId: 'memory-source-session',
    timestamp: Date.now(),
  }, projectSlug);

  const typedBlock = memory.memoryContextForTurn({ projectSlug, query: request });
  assert.match(typedBlock, /<cortex_memory>/);
  assert.ok(typedBlock.includes(claim));

  const voice = await realtimeExecutorContext({
    request,
    origin: 'http://127.0.0.1:3100',
    provider: 'codex',
    projectSlug,
    cwd: root,
    voiceModel: 'fixture-fast',
    sessionModel: 'fixture-session',
    signal: new AbortController().signal,
  });
  assert.ok(voice.prompt.includes(typedBlock), 'voice must inject the same bounded Memory block as typed turns');
  assert.equal(
    stripBrowserMemory(stripSurfaceContext(voice.prompt)),
    request,
    'Memory remains hidden from the visible provider user row',
  );

  const unrelated = await realtimeExecutorContext({
    request: 'Summarize the unrelated project.',
    origin: 'http://127.0.0.1:3100',
    provider: 'codex',
    projectSlug: '-tmp-unrelated-project',
    cwd: root,
    signal: new AbortController().signal,
  });
  assert.equal(unrelated.prompt.includes(claim), false, 'project Memory must not bleed into another project');

  console.log('Jarvis Memory parity verification passed.');
} finally {
  if (previousStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previousStateRoot;
  fs.rmSync(root, { recursive: true, force: true });
}
