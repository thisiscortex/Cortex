import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

assert.equal(process.env.CORTEX_META_MODEL_API, '1', 'Enable Meta only for this test process.');
assert.equal(process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT, '4');
assert.equal(process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS, '256');
assert(process.env.CORTEX_PROJECT_DIR && path.isAbsolute(process.env.CORTEX_PROJECT_DIR));

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-meta-fork-live-cwd-'));
const forkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-meta-fork-live-state-'));
const digest = (filePath) => createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
const model = 'muse-spark-1.2';

try {
  const [metaModule, codexModule, forkService, capabilityModule, firstSendModule, dispatchModule, targetModule, snapshotModule, contextModule, browserMemory, proxyModule, appServerModule] = await Promise.all([
    import('../lib/engines/meta'),
    import('../lib/engines/codex'),
    import('../lib/session-fork/service'),
    import('../lib/session-fork/capability'),
    import('../lib/session-fork/first-send'),
    import('../lib/session-fork/dispatch'),
    import('../lib/session-fork/target-store'),
    import('../lib/session-fork/snapshot'),
    import('../lib/session-fork/context'),
    import('../lib/browser-memory'),
    import('../lib/meta-model-api/proxy'),
    import('../lib/engines/codex-app-server'),
  ]);
  const { metaEngine } = metaModule;
  const { codexEngine } = codexModule;
  const pre = `LIVE_PRE_META_${randomUUID().slice(0, 8)}`;
  const post = `LIVE_POST_META_${randomUUID().slice(0, 8)}`;
  const parent = await metaEngine.runTurn({
    cwd,
    prompt: `Remember exactly ${pre}. Reply only ACK. Do not use tools.`,
    model,
    reasoning: 'low',
    permissionMode: 'full',
    providerBrowserAccess: 'disabled',
  });
  assert.match(parent.reply.trim(), /ACK/i);
  const parentFile = metaEngine.getSessionFilePath?.(parent.slug, parent.sessionId);
  assert(parentFile && fs.lstatSync(parentFile).isFile() && !fs.lstatSync(parentFile).isSymbolicLink());
  const parentDigestBefore = digest(parentFile);
  const prepare = (targetProvider, suffix) => forkService.prepareSessionForkRequest({
    sourceProvider: 'meta',
    sourceSlug: parent.slug,
    sourceSessionId: parent.sessionId,
    targetProvider,
    clientRequestId: `meta-live-${suffix}-${randomUUID()}`,
    forkId: `fork_meta_live_${suffix}_${randomUUID().replaceAll('-', '')}`,
    providerHomeKey: 'meta-live-isolated-home',
    root: forkRoot,
  });
  const sourceFork = prepare('codex', 'source');
  const targetFork = prepare('meta', 'target');
  assert.equal(digest(parentFile), parentDigestBefore, 'Meta fork preparation mutated the parent transcript');
  for (const fork of [sourceFork, targetFork]) {
    const archive = snapshotModule.readSessionForkSnapshot({ forkId: fork.forkId, root: forkRoot });
    const archiveText = archive.messages.map((message) => message.text).join('\n');
    assert(archiveText.includes(pre));
    assert(!archiveText.includes(post));
  }

  const parentPost = await metaEngine.runTurn({
    cwd,
    sessionId: parent.sessionId,
    prompt: `This is after the fork cutoff. Remember exactly ${post}. Reply only ACK. Do not use tools.`,
    model,
    reasoning: 'low',
    permissionMode: 'full',
    providerBrowserAccess: 'disabled',
  });
  assert.equal(parentPost.sessionId, parent.sessionId);
  assert.notEqual(digest(parentFile), parentDigestBefore, 'Meta did not persist its post-cutoff parent turn');

  const dispatchFork = async ({ fork, provider, engine, currentMessage }) => {
    const capability = capabilityModule.mintSessionForkFirstSendCapability({
      forkId: fork.forkId,
      provider,
      cwd: fork.cwd,
    });
    const authority = firstSendModule.authorizeSessionForkFirstSend({
      capability,
      forkRequestId: `first-send-${randomUUID()}`,
      provider,
      cwd: fork.cwd,
      root: forkRoot,
    });
    const bootstrap = firstSendModule.compileAuthorizedSessionForkBootstrap({
      authority,
      targetInputTokens: provider === 'meta' ? 1_000_000 : 272_000,
      reservedTokens: 8_192,
      root: forkRoot,
    });
    const requestDigest = firstSendModule.sessionForkFirstSendRequestDigest({
      authority,
      message: currentMessage,
      attachments: [],
      execution: { model: provider === 'meta' ? model : 'gpt-5.6-luna', reasoning: 'low', permissionMode: 'full' },
    });
    const claim = dispatchModule.claimSessionForkFirstSend({ capability, currentRequestDigest: requestDigest, root: forkRoot });
    assert.equal(claim.kind, 'claimed');
    const result = await engine.runTurn({
      cwd: fork.cwd,
      prompt: browserMemory.withRuntimeMemory(currentMessage, bootstrap.text),
      systemPrompt: contextModule.SESSION_FORK_BOOTSTRAP_SYSTEM_PROMPT,
      model: provider === 'meta' ? model : 'gpt-5.6-luna',
      reasoning: 'low',
      permissionMode: 'full',
      providerBrowserAccess: 'disabled',
    });
    const persisted = engine.readSession(result.slug, result.sessionId, { full: true });
    assert(persisted.messages.length > 0);
    targetModule.adoptDurableSessionForkTarget({
      forkId: fork.forkId,
      lease: claim.lease,
      target: { provider, sessionId: result.sessionId, slug: result.slug, cwd: fork.cwd },
      root: forkRoot,
    });
    return result;
  };

  const codexChild = await dispatchFork({
    fork: sourceFork,
    provider: 'codex',
    engine: codexEngine,
    currentMessage: 'Return the exact inherited LIVE_PRE_META_ token and append SOURCE_OK. Do not use tools or mention any LIVE_POST_META_ token.',
  });
  assert(codexChild.reply.includes(pre) && codexChild.reply.includes('SOURCE_OK'));
  assert(!codexChild.reply.includes(post));

  const metaChild = await dispatchFork({
    fork: targetFork,
    provider: 'meta',
    engine: metaEngine,
    currentMessage: 'Return the exact inherited LIVE_PRE_META_ token and append FIRST_OK. Do not use tools or mention any LIVE_POST_META_ token.',
  });
  assert(metaChild.reply.includes(pre) && metaChild.reply.includes('FIRST_OK'));
  assert(!metaChild.reply.includes(post));
  appServerModule.disposeAppServerPool();
  const metaSecond = await metaEngine.runTurn({
    cwd,
    sessionId: metaChild.sessionId,
    prompt: 'Repeat the inherited LIVE_PRE_META_ token from this child and append SECOND_OK. Do not use tools.',
    model,
    reasoning: 'low',
    permissionMode: 'full',
    providerBrowserAccess: 'disabled',
  });
  assert.equal(metaSecond.sessionId, metaChild.sessionId);
  assert(metaSecond.reply.includes(pre) && metaSecond.reply.includes('SECOND_OK'));
  assert(!metaSecond.reply.includes(post));
  const target = targetModule.readDurableSessionForkTarget({ forkId: targetFork.forkId, root: forkRoot });
  assert.deepEqual(target, { provider: 'meta', sessionId: metaChild.sessionId, slug: metaChild.slug, cwd: targetFork.cwd });
  const proxy = await proxyModule.ensureMetaCredentialProxy();
  const budget = proxy.liveTestBudget();
  assert.deepEqual(budget, { generationLimit: 4, maxOutputTokens: 256, generationCount: 4 });
  const metaConversation = metaEngine.readSession(metaChild.slug, metaChild.sessionId, { full: true });
  const usageMessages = metaConversation.messages.filter((message) => !!message.usage).length;
  console.log(JSON.stringify({
    ok: true,
    source: {
      route: 'meta->codex', parent: parent.sessionId, child: codexChild.sessionId,
      forkId: sourceFork.forkId, pre, post, parentDigestPreservedAtPrepare: true,
      parentAppendChangedDigest: true, firstRecall: true, postExcluded: true,
    },
    target: {
      route: 'meta->meta', parent: parent.sessionId, child: metaChild.sessionId,
      forkId: targetFork.forkId, firstRecall: true, secondResumeAfterHarnessRelaunch: true,
      postExcluded: true, usageMessages,
    },
    upstream: budget,
  }, null, 2));
} catch (error) {
  let budget = null;
  try {
    const { ensureMetaCredentialProxy } = await import('../lib/meta-model-api/proxy');
    budget = (await ensureMetaCredentialProxy()).liveTestBudget();
  } catch { /* proxy never reached readiness */ }
  console.error(JSON.stringify({
    ok: false,
    status: typeof error?.status === 'number' ? error.status : null,
    code: typeof error?.code === 'string' ? error.code : null,
    upstreamStatus: /\b429\b/.test(String(error?.message || '')) ? 429 : null,
    upstream: budget,
  }));
  throw error;
} finally {
  try {
    const { disposeAppServerPool } = await import('../lib/engines/codex-app-server');
    disposeAppServerPool({ emergency: true });
  } catch { /* no process was started */ }
  try {
    const { resetMetaCredentialProxy } = await import('../lib/meta-model-api/proxy');
    await resetMetaCredentialProxy();
  } catch { /* no proxy was started */ }
  fs.rmSync(cwd, { recursive: true, force: true });
  fs.rmSync(forkRoot, { recursive: true, force: true });
}
