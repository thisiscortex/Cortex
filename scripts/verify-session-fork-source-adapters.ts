import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureRoot = process.env.CORTEX_FORK_SOURCE_FIXTURE_ROOT;
if (!fixtureRoot) {
  const launcherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-fork-sources-'));
  const launcherHome = path.join(launcherRoot, 'home');
  const launcherState = path.join(launcherRoot, 'state');
  fs.mkdirSync(launcherHome, { recursive: true });
  fs.mkdirSync(launcherState, { recursive: true });
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOME: launcherHome,
      USERPROFILE: launcherHome,
      CORTEX_FORK_SOURCE_FIXTURE_ROOT: launcherRoot,
      CORTEX_PROJECT_DIR: launcherState,
      CORTEX_DATA_DIR: path.join(launcherRoot, 'data'),
      GROK_HOME: path.join(launcherRoot, 'grok'),
      KIMI_SHARE_DIR: path.join(launcherRoot, 'kimi'),
    },
    stdio: 'inherit',
  });
  fs.rmSync(launcherRoot, { recursive: true, force: true });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

const root = fixtureRoot;
const home = path.join(root, 'home');
const state = path.join(root, 'state');
const forksRoot = path.join(root, 'forks');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(state, { recursive: true });

process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.CORTEX_PROJECT_DIR = state;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.GROK_HOME = path.join(root, 'grok');
process.env.KIMI_SHARE_DIR = path.join(root, 'kimi');

const slugFor = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const jsonl = (rows: unknown[]) => `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
const digest = (filePath: string) => createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
const fixtureMessages = (label: string) => Array.from({ length: 260 }, (_, index) => ({
  role: index % 2 === 0 ? 'user' : 'assistant',
  text: `${label} full-history canary ${index}`,
}));

interface SourceFixture {
  provider: 'claude' | 'codex' | 'meta' | 'local' | 'antigravity' | 'grok' | 'kimi';
  slug: string;
  sessionId: string;
  sourcePath: string;
  finalCanary: string;
}

function writeCodexFixture(sessionsDir: string, provider: SourceFixture['provider'], ordinal: number): SourceFixture {
  const sessionId = `00000000-0000-4000-8000-${ordinal.toString(16).padStart(12, '0')}`;
  const cwd = path.join(root, 'workspaces', provider);
  const dir = path.join(sessionsDir, '2026', '09');
  const sourcePath = path.join(dir, `rollout-2026-09-16-${sessionId}.jsonl`);
  const messages = fixtureMessages(provider);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(sourcePath, jsonl([
    { type: 'session_meta', payload: { id: sessionId, session_id: sessionId, cwd, model: 'fixture-model' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: `${provider}-turn` } },
    ...messages.map((message) => ({
      type: 'response_item',
      payload: {
        type: 'message',
        role: message.role,
        phase: message.role === 'assistant' ? 'final_answer' : undefined,
        content: [{ type: message.role === 'user' ? 'input_text' : 'output_text', text: message.text }],
      },
    })),
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: `${provider}-turn` } },
  ]));
  return { provider, slug: slugFor(cwd), sessionId, sourcePath, finalCanary: messages.at(-1)!.text };
}

function writeClaudeFixture(): SourceFixture {
  const provider = 'claude';
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const cwd = path.join(root, 'workspaces', provider);
  const slug = slugFor(cwd);
  const sourcePath = path.join(home, '.claude', 'projects', slug, `${sessionId}.jsonl`);
  const messages = fixtureMessages(provider);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(sourcePath, jsonl(messages.map((message, index) => message.role === 'user'
    ? { type: 'user', cwd, timestamp: index, message: { content: message.text } }
    : { type: 'assistant', cwd, timestamp: index, message: { model: 'claude-fixture', stop_reason: 'end_turn', content: [{ type: 'text', text: message.text }] } })));
  return { provider, slug, sessionId, sourcePath, finalCanary: messages.at(-1)!.text };
}

function writeAntigravityFixture(): SourceFixture {
  const provider = 'antigravity';
  const sessionId = 'agy-source-fixture';
  const cwd = path.join(root, 'workspaces', provider);
  const cliRoot = path.join(home, '.gemini', 'antigravity-cli');
  const sourcePath = path.join(cliRoot, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
  const messages = fixtureMessages(provider);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.join(cliRoot, 'conversations'), { recursive: true });
  fs.mkdirSync(path.join(cliRoot, 'cache'), { recursive: true });
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(path.join(cliRoot, 'conversations', `${sessionId}.db`), 'fixture');
  fs.writeFileSync(path.join(cliRoot, 'cache', 'last_conversations.json'), JSON.stringify({ [cwd]: sessionId }));
  fs.writeFileSync(sourcePath, jsonl(messages.map((message) => message.role === 'user'
    ? { source: 'USER', type: 'USER_INPUT', content: `<USER_REQUEST>${message.text}</USER_REQUEST>` }
    : { source: 'MODEL', type: 'PLANNER_RESPONSE', content: message.text })));
  return { provider, slug: slugFor(cwd), sessionId, sourcePath, finalCanary: messages.at(-1)!.text };
}

function writeImportedAntigravityFixture(): SourceFixture {
  const provider = 'antigravity';
  const rawId = 'imported-source-fixture';
  const cwd = path.join(root, 'workspaces', 'antigravity-imported');
  const sourcePath = path.join(home, '.gemini', 'antigravity', 'conversations', `${rawId}.pb`);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(sourcePath, Buffer.from([
    'Please inspect this imported source transcript in full.',
    JSON.stringify({ DirectoryPath: cwd }),
    'Here is the imported source result after inspection.',
  ].join('\0')));
  return {
    provider,
    slug: slugFor(cwd),
    sessionId: `import:${rawId}`,
    sourcePath,
    finalCanary: 'imported source',
  };
}

function writeGrokFixture(): SourceFixture {
  const provider = 'grok';
  const sessionId = 'grok-source-fixture';
  const cwd = path.join(root, 'workspaces', provider);
  const dir = path.join(process.env.GROK_HOME!, 'sessions', encodeURIComponent(cwd), sessionId);
  const sourcePath = path.join(dir, 'chat_history.jsonl');
  const messages = fixtureMessages(provider);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
    info: { id: sessionId, cwd },
    session_summary: 'Grok source fixture',
    current_model_id: 'grok-build',
    updated_at: new Date().toISOString(),
  }));
  fs.writeFileSync(sourcePath, jsonl(messages.map((message) => ({ type: message.role, content: message.text }))));
  return { provider, slug: slugFor(cwd), sessionId, sourcePath, finalCanary: messages.at(-1)!.text };
}

function writeKimiFixture(): SourceFixture {
  const provider = 'kimi';
  const sessionId = 'kimi-source-fixture';
  const cwd = path.join(root, 'workspaces', provider);
  const workspace = createHash('md5').update(cwd).digest('hex');
  const dir = path.join(process.env.KIMI_SHARE_DIR!, 'sessions', workspace, sessionId);
  const sourcePath = path.join(dir, 'wire.jsonl');
  const messages = fixtureMessages(provider);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(process.env.KIMI_SHARE_DIR!, 'kimi.json'), JSON.stringify({ work_dirs: [{ path: cwd }] }));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ title: 'Kimi source fixture' }));
  fs.writeFileSync(sourcePath, jsonl(messages.map((message) => ({ role: message.role, content: message.text }))));
  return { provider, slug: slugFor(cwd), sessionId, sourcePath, finalCanary: messages.at(-1)!.text };
}

try {
  const fixtures: SourceFixture[] = [
    writeClaudeFixture(),
    writeCodexFixture(path.join(home, '.codex', 'sessions'), 'codex', 2),
    writeCodexFixture(path.join(state, '.meta-model-api', 'codex-home', 'sessions'), 'meta', 3),
    writeCodexFixture(path.join(state, '.local-llm', 'codex-home', 'sessions'), 'local', 4),
    writeAntigravityFixture(),
    writeImportedAntigravityFixture(),
    writeGrokFixture(),
    writeKimiFixture(),
  ];

  const [engines, snapshotStore, forkService, turnGate, antigravityStore, capabilityStore, firstSend, dispatchStore, targetStore, agyRunner] = await Promise.all([
    import('../lib/engines'),
    import('../lib/session-fork/snapshot'),
    import('../lib/session-fork/service'),
    import('../lib/session-turn-gate'),
    import('../lib/antigravity-store'),
    import('../lib/session-fork/capability'),
    import('../lib/session-fork/first-send'),
    import('../lib/session-fork/dispatch'),
    import('../lib/session-fork/target-store'),
    import('../lib/antigravity-cli-runner'),
  ]);
  const { prepareSessionForkRequest, SessionForkServiceError } = forkService;
  const matrix = new Set<string>();
  let forkOrdinal = 0;

  for (const fixture of fixtures) {
    const engine = engines.getEngine(fixture.provider);
    assert.equal(engine.getSessionFilePath?.(fixture.slug, fixture.sessionId), fixture.sourcePath);
    const before = digest(fixture.sourcePath);
    const targets = fixture.sessionId.startsWith('import:') ? ['codex'] as const : engines.ENGINE_KINDS;
    for (const targetProvider of targets) {
      forkOrdinal += 1;
      const prepared = prepareSessionForkRequest({
        sourceProvider: fixture.provider,
        sourceSlug: fixture.slug,
        sourceSessionId: fixture.sessionId,
        targetProvider,
        clientRequestId: `production-source-${forkOrdinal}`,
        forkId: `fork_production_source_${forkOrdinal}`,
        providerHomeKey: `isolated-${fixture.provider}`,
        root: forksRoot,
      });
      const snapshot = snapshotStore.readSessionForkSnapshot({ forkId: prepared.forkId, root: forksRoot });
      assert(snapshot.messages.some((message) => message.text.includes(fixture.finalCanary)), `${fixture.provider} full source canary is missing`);
      if (!fixture.sessionId.startsWith('import:')) {
        assert(prepared.messageCount > 240, `${fixture.provider} source must bypass the 240-message UI cap`);
        matrix.add(`${fixture.provider}->${targetProvider}`);
      }

      const capability = capabilityStore.mintSessionForkFirstSendCapability({
        forkId: prepared.forkId,
        provider: targetProvider,
        cwd: prepared.cwd,
      });
      const authority = firstSend.authorizeSessionForkFirstSend({
        capability,
        forkRequestId: `first-send-${forkOrdinal}`,
        provider: targetProvider,
        cwd: prepared.cwd,
        root: forksRoot,
      });
      const bootstrap = firstSend.compileAuthorizedSessionForkBootstrap({
        authority,
        targetInputTokens: 32_000,
        reservedTokens: 4_000,
        root: forksRoot,
      });
      assert(bootstrap.text.includes(fixture.finalCanary), `${fixture.provider}->${targetProvider} bootstrap lost its final canary`);
      const requestDigest = firstSend.sessionForkFirstSendRequestDigest({
        authority,
        message: `first child command ${forkOrdinal}`,
        attachments: [],
        execution: { model: 'fixture', reasoning: 'low', permissionMode: 'default' },
      });
      const claim = dispatchStore.claimSessionForkFirstSend({ capability, currentRequestDigest: requestDigest, root: forksRoot });
      assert.equal(claim.kind, 'claimed');
      const target = {
        provider: targetProvider,
        sessionId: `target-${forkOrdinal}`,
        slug: slugFor(prepared.cwd),
        cwd: prepared.cwd,
      } as const;
      assert.deepEqual(targetStore.adoptDurableSessionForkTarget({ forkId: prepared.forkId, lease: claim.lease, target, root: forksRoot }), target);
      assert.deepEqual(targetStore.readDurableSessionForkTarget({ forkId: prepared.forkId, root: forksRoot }), target);
      assert.deepEqual(
        targetStore.adoptDurableSessionForkTarget({ forkId: prepared.forkId, lease: claim.lease, target, root: forksRoot }),
        target,
        'a repeated readback of the same target must not mint a second identity',
      );
      assert.equal(
        dispatchStore.claimSessionForkFirstSend({ capability, currentRequestDigest: requestDigest, root: forksRoot }).kind,
        'existing',
        'the first-send claim must stay exclusive after adoption',
      );
    }
    assert.equal(digest(fixture.sourcePath), before, `${fixture.provider} parent transcript must remain immutable`);
  }
  assert.equal(matrix.size, 49, 'the production-source contract matrix must cover seven writable sources × seven targets');

  const antigravity = fixtures.find((fixture) => fixture.sessionId === 'agy-source-fixture')!;
  const lease = turnGate.tryAcquireSessionTurn('antigravity', antigravity.sessionId, 'source-adapter-fixture');
  assert(lease, 'fixture must acquire the Antigravity parent turn');
  try {
    assert.throws(
      () => prepareSessionForkRequest({
        sourceProvider: 'antigravity',
        sourceSlug: antigravity.slug,
        sourceSessionId: antigravity.sessionId,
        targetProvider: 'claude',
        clientRequestId: 'production-source-active-parent',
        providerHomeKey: 'isolated-antigravity',
        root: forksRoot,
      }),
      (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_active',
    );
  } finally {
    lease.release();
  }

  const quarantine = turnGate.quarantineSessionTurn('antigravity', antigravity.sessionId, 'source-adapter-quarantine');
  try {
    assert.throws(
      () => prepareSessionForkRequest({
        sourceProvider: 'antigravity',
        sourceSlug: antigravity.slug,
        sourceSessionId: antigravity.sessionId,
        targetProvider: 'claude',
        clientRequestId: 'production-source-quarantined-parent',
        providerHomeKey: 'isolated-antigravity',
        root: forksRoot,
      }),
      (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_active',
    );
  } finally {
    quarantine.release();
  }

  assert.equal(antigravityStore.getAntigravitySessionFilePath('', '../escape'), null);
  const symlinkId = 'agy-symlink-fixture';
  const symlinkPath = path.join(home, '.gemini', 'antigravity-cli', 'brain', symlinkId, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(symlinkPath), { recursive: true });
  fs.symlinkSync(antigravity.sourcePath, symlinkPath);
  assert.equal(antigravityStore.getAntigravitySessionFilePath('', symlinkId), null);
  await assert.rejects(
    () => agyRunner.runAgyTurn({
      sessionId: 'import:read-only-target',
      prompt: 'must not reach auth or spawn',
      cwd: path.join(root, 'workspaces', 'antigravity-imported'),
    }),
    (error: unknown) => (error as { code?: unknown; status?: unknown })?.code === 'antigravity_session_read_only'
      && (error as { status?: unknown }).status === 409,
  );

  console.log('Session fork production source/portable contract verification passed (49 pairs + Antigravity imported read-only enforcement).');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
