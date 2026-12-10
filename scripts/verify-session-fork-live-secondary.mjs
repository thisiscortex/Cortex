import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-secondary-fork-live-state-'));
const cwdRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-secondary-fork-live-cwd-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;

const digest = (filePath) => createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
const requestId = (label) => `live-${label}-${randomUUID()}`;
const jsonRequest = (url, body) => new Request(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function readNdjson(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const text = await response.text();
  const events = text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line));
  const failure = events.find((event) => event.type === 'error' || event.type === 'auth_required');
  if (failure) throw Object.assign(new Error(failure.error || 'Provider turn failed.'), { code: failure.code });
  const done = [...events].reverse().find((event) => event.type === 'done');
  if (!done?.sessionId || !done?.slug) throw new Error('Provider turn returned no canonical session identity.');
  return { events, done, adoption: events.find((event) => event.type === 'session_adopted') || null };
}

try {
  const [newRoute, existingRoute, forkRoute, capabilityRoute, historyRoute, statusRoute, engines] = await Promise.all([
    import('../app/api/session/new/route'),
    import('../app/api/session/[slug]/[sessionId]/route'),
    import('../app/api/session-forks/route'),
    import('../app/api/session-forks/[forkId]/first-send-capability/route'),
    import('../app/api/session-forks/[forkId]/history/route'),
    import('../app/api/session-forks/[forkId]/route'),
    import('../lib/engines'),
  ]);

  const modelFor = (provider) => provider === 'codex' ? 'gpt-5.6-luna' : undefined;
  const start = async (provider, cwd, message, fork) => readNdjson(await newRoute.POST(jsonRequest(
    `http://127.0.0.1/api/session/new?provider=${provider}`,
    {
      provider,
      cwd,
      message,
      permissionMode: 'full',
      reasoning: provider === 'codex' || provider === 'grok' ? 'low' : undefined,
      model: modelFor(provider),
      ...(fork ? { forkCapability: fork.capability, forkRequestId: fork.forkRequestId } : {}),
    },
  )));
  const resume = async (provider, identity, message) => readNdjson(await existingRoute.POST(jsonRequest(
    `http://127.0.0.1/api/session/${encodeURIComponent(identity.slug)}/${encodeURIComponent(identity.sessionId)}?provider=${provider}`,
    { provider, message, permissionMode: 'full', reasoning: provider === 'codex' || provider === 'grok' ? 'low' : undefined, model: modelFor(provider) },
  ), { params: Promise.resolve({ slug: identity.slug, sessionId: identity.sessionId }) }));

  const cases = [
    { label: 'agy-source', source: 'antigravity', target: 'codex' },
    { label: 'grok-source', source: 'grok', target: 'codex' },
    { label: 'agy-target', source: 'codex', target: 'antigravity' },
    { label: 'grok-target', source: 'codex', target: 'grok' },
  ];
  const results = [];
  for (const [index, item] of cases.entries()) {
    const cwd = path.join(cwdRoot, `${index}-${item.label}`);
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const pre = `LIVE_PRE_${item.label.toUpperCase().replaceAll('-', '_')}_${randomUUID().slice(0, 8)}`;
    const post = `LIVE_POST_${item.label.toUpperCase().replaceAll('-', '_')}_${randomUUID().slice(0, 8)}`;
    const parent = await start(item.source, cwd, `Remember exactly ${pre}. Reply only ACK. Do not use tools.`);
    assert.match(String(parent.done.reply).trim(), /ACK/i);
    const parentEngine = engines.getEngine(item.source);
    const parentFile = parentEngine.getSessionFilePath?.(parent.done.slug, parent.done.sessionId);
    assert(parentFile && fs.lstatSync(parentFile).isFile() && !fs.lstatSync(parentFile).isSymbolicLink());
    const parentDigestBefore = digest(parentFile);
    const forkRequestId = requestId(item.label);
    const preparedResponse = await forkRoute.POST(jsonRequest('http://127.0.0.1/api/session-forks', {
      sourceProvider: item.source,
      sourceSlug: parent.done.slug,
      sourceSessionId: parent.done.sessionId,
      targetProvider: item.target,
      clientRequestId: forkRequestId,
    }));
    const prepared = await preparedResponse.json();
    assert.equal(preparedResponse.status, 201, JSON.stringify(prepared));
    assert.equal(digest(parentFile), parentDigestBefore, 'fork preparation mutated the parent transcript');
    const historyResponse = await historyRoute.GET(new Request(
      `http://127.0.0.1/api/session-forks/${prepared.forkId}/history?cursor=0&limit=100`,
    ), { params: Promise.resolve({ forkId: prepared.forkId }) });
    assert.equal(historyResponse.status, 200);
    const history = await historyResponse.json();
    const archiveText = history.messages.map((message) => message.text).join('\n');
    assert(archiveText.includes(pre), 'portable archive omitted the authenticated source canary');
    assert(!archiveText.includes(post), 'portable archive contained a post-cutoff canary before it existed');

    await resume(item.source, parent.done, `This is after the fork cutoff. Remember exactly ${post}. Reply only ACK. Do not use tools.`);
    const parentDigestAfterOwnAppend = digest(parentFile);
    assert.notEqual(parentDigestAfterOwnAppend, parentDigestBefore, 'the provider did not persist its post-cutoff parent turn');
    const capabilityResponse = await capabilityRoute.POST(jsonRequest(
      `http://127.0.0.1/api/session-forks/${prepared.forkId}/first-send-capability`,
      { provider: item.target },
    ), { params: Promise.resolve({ forkId: prepared.forkId }) });
    const capability = await capabilityResponse.json();
    assert.equal(capabilityResponse.status, 200, JSON.stringify(capability));
    const first = await start(item.target, prepared.cwd, 'Return the exact inherited token beginning LIVE_PRE_ and append FIRST_OK. Do not use tools or mention any LIVE_POST_ token.', {
      capability: capability.capability,
      forkRequestId,
    });
    assert(first.adoption, 'first send emitted no canonical adoption');
    assert.equal(first.adoption.provider, item.target);
    assert.equal(first.adoption.sessionId, first.done.sessionId);
    assert(String(first.done.reply).includes(pre), 'target first send did not recall the pre-cutoff canary');
    assert(!String(first.done.reply).includes(post), 'target first send leaked the post-cutoff canary');
    assert(String(first.done.reply).includes('FIRST_OK'));
    const second = await resume(item.target, first.done, 'Repeat the LIVE_PRE_ token already inherited by this child and append SECOND_OK. Do not use tools.');
    assert.equal(second.done.sessionId, first.done.sessionId, 'second send did not resume the canonical child');
    assert(String(second.done.reply).includes(pre));
    assert(String(second.done.reply).includes('SECOND_OK'));
    assert(!String(second.done.reply).includes(post));
    const statusResponse = await statusRoute.GET(new Request(`http://127.0.0.1/api/session-forks/${prepared.forkId}`), {
      params: Promise.resolve({ forkId: prepared.forkId }),
    });
    assert.equal(statusResponse.status, 200);
    const status = await statusResponse.json();
    assert.equal(status.state, 'adopted');
    assert.deepEqual(status.target, {
      provider: item.target,
      sessionId: first.done.sessionId,
      slug: first.done.slug,
      cwd: prepared.cwd,
    });
    const childConversation = engines.getEngine(item.target).readSession(first.done.slug, first.done.sessionId, { full: true });
    assert(childConversation.messages.some((message) => message.text.includes('SECOND_OK')));
    results.push({
      route: `${item.source}->${item.target}`,
      parent: parent.done.sessionId,
      child: first.done.sessionId,
      forkId: prepared.forkId,
      cwd,
      pre,
      post,
      archiveMessages: history.messages.length,
      parentDigestPreservedAtPrepare: true,
      parentAppendChangedDigest: true,
      firstRecall: true,
      postExcluded: true,
      secondResume: true,
      providerProcessRelaunch: item.target === 'antigravity' || item.target === 'grok',
    });
  }
  console.log(JSON.stringify({ ok: true, cases: results }, null, 2));
} finally {
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(cwdRoot, { recursive: true, force: true });
}
