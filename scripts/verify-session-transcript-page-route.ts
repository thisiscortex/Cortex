import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { applySessionTranscriptPage, EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE, snapshotSessionTranscriptPages } from '../lib/session-transcripts/page-client';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-page-route-'));
const home = path.join(root, 'home');
const cwd = '/tmp/cortex-session-page-route/project';
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
const sessionId = '00000000-0000-4000-8000-000000000101';
const giantSessionId = '00000000-0000-4000-8000-000000000102';
const mcpSessionId = '00000000-0000-4000-8000-000000000103';
const usageSessionId = '00000000-0000-4000-8000-000000000104';
const attachmentSessionId = '00000000-0000-4000-8000-000000000105';
const changeSessionId = '00000000-0000-4000-8000-000000000106';
const zstdSessionId = '00000000-0000-4000-8000-000000000107';
const largeInputSessionId = '00000000-0000-4000-8000-000000000108';
const backwardSessionId = '00000000-0000-4000-8000-000000000109';
const activeSessionId = '00000000-0000-4000-8000-000000000110';
const staleActiveSessionId = '00000000-0000-4000-8000-000000000111';
const wrappedTitleSessionId = '00000000-0000-4000-8000-000000000112';
const fragmentedHiddenSessionId = '00000000-0000-4000-8000-000000000113';
const oversizedHiddenSessionId = '00000000-0000-4000-8000-000000000114';
const fragmentedAssistantSessionId = '00000000-0000-4000-8000-000000000115';
const largeSourceSessionId = '00000000-0000-4000-8000-000000000116';
const capturedAliasSessionId = '00000000-0000-4000-8000-000000000117';
const capturedAliasCwd = path.join(root, 'captured-alias-project');
const capturedAliasSlug = capturedAliasCwd.replace(/[^a-zA-Z0-9]/g, '-');

function rolloutPath(id: string): string {
  return path.join(home, '.codex', 'sessions', '2026', '09', `rollout-2026-09-15-${id}.jsonl`);
}

function writeRollout(id: string, answer: string, target = rolloutPath(id)): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fixture prompt' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: answer }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeMcpRollout(): void {
  const target = rolloutPath(mcpSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: mcpSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'show the page' }] } },
    { type: 'response_item', payload: { id: 'mcp-tool', role: 'assistant', type: 'custom_tool_call', name: 'show_page', input: { value: 1 }, turn_id: 'mcp-turn' } },
    { type: 'event_msg', payload: { type: 'mcp_tool_call_end', event_id: 'mcp-complete', turn_id: 'mcp-turn', result: { Ok: { content: [{ type: 'resource', resource: { uri: 'ui://fixture/page', mimeType: 'text/html', text: '<main>fixture page</main>' } }] } } } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeUsageRollout(): void {
  const target = rolloutPath(usageSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: usageSessionId, model: 'gpt-5.2-codex' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'price this' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', model: 'gpt-5.2-codex', content: [{ type: 'output_text', text: 'priced reply' }] } },
    { type: 'event_msg', payload: { type: 'token_count', model: 'gpt-5.2-codex', info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 10, output_tokens: 30, total_tokens: 130 } } } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeAttachmentRollout(): void {
  const target = rolloutPath(attachmentSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: attachmentSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'visible attachment prompt\nAttached files:\n- /tmp/cortex-page-fixture.png\n- /tmp/cortex-page-fixture.txt' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify({ name: 'display_tool', arguments: { message: 'humanized tool response' } }) }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeChangeRollout(): void {
  const target = rolloutPath(changeSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: changeSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'change a file' }] } },
    { type: 'response_item', payload: { id: 'change-tool', role: 'assistant', type: 'custom_tool_call', name: 'apply_patch', input: { patch: `*** Update File: ${cwd}/src/fixture.ts\n-old\n+new` }, turn_id: 'change-turn' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'change complete' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeZstdRollout(): void {
  const plain = rolloutPath(zstdSessionId);
  fs.mkdirSync(path.dirname(plain), { recursive: true });
  fs.writeFileSync(plain, [
    { type: 'session_meta', payload: { cwd, id: zstdSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'compressed prompt' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'compressed answer' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  fs.writeFileSync(`${plain}.zst`, zstdCompressSync(fs.readFileSync(plain)));
  fs.unlinkSync(plain);
}

function writeManyRollout(id: string, count: number): void {
  const target = rolloutPath(id);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const rows: unknown[] = [{ type: 'session_meta', payload: { cwd, id } }];
  for (let index = 0; index < count; index += 1) {
    rows.push({ type: 'response_item', payload: { type: 'message', role: index % 2 ? 'assistant' : 'user', content: [{ type: index % 2 ? 'output_text' : 'input_text', text: `many ${index}` }] } });
  }
  fs.writeFileSync(target, rows.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeLargeSourceRollout(): void {
  const target = rolloutPath(largeSourceSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const padding = 'x'.repeat(64 * 1024);
  const rows: unknown[] = [{ type: 'session_meta', payload: { cwd, id: largeSourceSessionId } }];
  for (let index = 0; index < 1_130; index += 1) {
    rows.push({ type: 'event_msg', payload: { type: 'ignored_large_source_fixture', index, padding } });
  }
  rows.push({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'large source remains pageable' }] } });
  fs.writeFileSync(target, `${rows.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  assert(fs.statSync(target).size > 70 * 1024 * 1024, 'large source fixture must exceed the former 70 MiB ceiling');
}

function writeActiveRollout(id: string): void {
  const target = rolloutPath(id);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'active fixture prompt' }] } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'active-turn' } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeWrappedTitleRollout(): void {
  const target = rolloutPath(wrappedTitleSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: wrappedTitleSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>private host context</environment_context>\nTitle after context' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeFragmentedHiddenRollout(): void {
  const target = rolloutPath(fragmentedHiddenSessionId);
  const hidden = `--- CORTEX_RUNTIME_MEMORY_START ---\n${'raw-private-context-😀\n'.repeat(5_000)}--- CORTEX_RUNTIME_MEMORY_END ---`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: fragmentedHiddenSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `${hidden}\n\nvisible request 😀\nAttached files:\n- /tmp/fragmented-visible.png` }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeOversizedHiddenRollout(): void {
  const target = rolloutPath(oversizedHiddenSessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: oversizedHiddenSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `--- CORTEX_RUNTIME_MEMORY_START ---\n${'oversized-private-context\n'.repeat(30_000)}--- CORTEX_RUNTIME_MEMORY_END ---\nvisible request` }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
}

function writeFragmentedAssistantRollout(): string {
  const target = rolloutPath(fragmentedAssistantSessionId);
  const visible = `assistant visible 😀 ${'x'.repeat(80_000)}`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, [
    { type: 'session_meta', payload: { cwd, id: fragmentedAssistantSessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify({ name: 'display_tool', arguments: { message: visible } }) }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  return visible;
}

const originalHome = os.homedir;
const originalStateRoot = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
os.homedir = () => home;

try {
  writeRollout(sessionId, 'answer one');
  writeRollout(giantSessionId, '😀'.repeat(700_000));
  writeMcpRollout();
  writeUsageRollout();
  writeAttachmentRollout();
  writeChangeRollout();
  writeZstdRollout();
  writeRollout(largeInputSessionId, 'x'.repeat(5_200_000));
  writeManyRollout(backwardSessionId, 8);
  writeActiveRollout(activeSessionId);
  writeActiveRollout(staleActiveSessionId);
  writeWrappedTitleRollout();
  writeFragmentedHiddenRollout();
  writeOversizedHiddenRollout();
  const fragmentedAssistantVisible = writeFragmentedAssistantRollout();
  writeLargeSourceRollout();
  writeRollout(capturedAliasSessionId, 'captured alias answer');
  const staleAt = new Date(Date.now() - 31 * 60 * 1000);
  fs.utimesSync(rolloutPath(staleActiveSessionId), staleAt, staleAt);
  const route = await import('../app/api/session/[slug]/[sessionId]/page/route');
  const { ensureCortexSessionMetadata } = await import('../lib/session-metadata/store');
  const { closeSessionTranscriptPageWorkerForTest } = await import('../lib/session-transcripts/page-service');
  const { readCachedUi } = await import('../lib/mcp-ui');
  const { chatMessageUsage } = await import('../lib/message-usage');
  const params = { params: Promise.resolve({ slug, sessionId }) };
  const endpoint = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&limit=1`;
  assert.ok(ensureCortexSessionMetadata({
    provider: 'codex', sessionId: capturedAliasSessionId, slug: capturedAliasSlug,
    cwd: capturedAliasCwd, origin: { kind: 'create' },
  }));

  const capturedAliasResponse = await route.GET(
    new Request(`http://127.0.0.1/api/session/${encodeURIComponent(capturedAliasSlug)}/${capturedAliasSessionId}/page?provider=codex&limit=1`),
    { params: Promise.resolve({ slug: capturedAliasSlug, sessionId: capturedAliasSessionId }) },
  );
  assert.equal(capturedAliasResponse.status, 200, 'an immutable catalog cwd must remain a valid page route after the thread runs from another cwd');
  assert.equal((await capturedAliasResponse.json()).conversation.cwd, cwd, 'the parsed provider cwd remains the Send cwd');

  // Metadata lookup uses bounded descriptor reads. Any legacy full-reader call
  // from the route would synchronously read this rollout and fail the test.
  const originalReadFileSync = fs.readFileSync;
  (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = ((filePath: fs.PathOrFileDescriptor, ...args: any[]) => {
    if (filePath === rolloutPath(sessionId)) throw new Error('legacy full rollout read is forbidden for page route');
    return originalReadFileSync(filePath, ...args);
  }) as typeof fs.readFileSync;
  try {
    const first = await route.GET(new Request(endpoint), params);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const firstBody = await first.json();
    assert.equal(firstBody.schemaVersion, 1);
    assert.equal(firstBody.provider, 'codex');
    assert.equal(firstBody.conversation.cwd, cwd);
    assert.deepEqual(firstBody.conversation.lifecycle, { status: 'inactive', persistedActiveTurn: false });
    assert.deepEqual(firstBody.conversation.title, { status: 'available', value: 'fixture prompt' });
    assert.equal(typeof firstBody.conversation.representationRevision, 'string');
    assert.ok(firstBody.conversation.representationRevision.length > 0);
    assert.equal(typeof firstBody.settings?.permissionMode, 'string');
    assert.equal(firstBody.items.length, 1);
    assert.equal(firstBody.items[0].message.text, 'fixture prompt');
    assert.equal(firstBody.operations.length, 0);
    assert.ok(firstBody.pagination.nextCursor);
    assert.ok(Buffer.byteLength(JSON.stringify(firstBody), 'utf8') <= 2 * 1024 * 1024);

    const cancelledController = new AbortController();
    const cancelledRequest = new Request(endpoint, { signal: cancelledController.signal });
    cancelledController.abort();
    await assert.rejects(
      () => route.GET(cancelledRequest, params),
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
      'an aborted HTTP request must not start or publish a worker page',
    );

    const second = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(firstBody.pagination.nextCursor)}`), params);
    assert.equal(second.status, 200, 'a cursor owns its original page size when the query omits limit');
    const secondBody = await second.json();
    assert.equal(secondBody.items[0].message.text, 'answer one');
    assert.equal(secondBody.pagination.nextCursor, null);

    const newest = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&limit=1&direction=backward`), params);
    assert.equal(newest.status, 200);
    const newestBody = await newest.json();
    assert.equal(newestBody.pagination.direction, 'backward');
    assert.equal(newestBody.items[0].message.text, 'answer one', 'backward initial selection starts from the newest entry');
    assert.ok(newestBody.pagination.nextCursor);
    const previous = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(newestBody.pagination.nextCursor)}`), params);
    assert.equal(previous.status, 200);
    assert.equal((await previous.json()).items[0].message.text, 'fixture prompt');
    const wrongDirection = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(newestBody.pagination.nextCursor)}&direction=forward`), params);
    assert.equal(wrongDirection.status, 409);
    assert.equal((await wrongDirection.json()).code, 'page_cursor_stale');

    const tampered = `${firstBody.pagination.nextCursor.slice(0, -1)}${firstBody.pagination.nextCursor.endsWith('A') ? 'B' : 'A'}`;
    const tamperedResponse = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(tampered)}`), params);
    assert.equal(tamperedResponse.status, 409);
    assert.equal((await tamperedResponse.json()).code, 'page_cursor_stale');

    const changedSize = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(firstBody.pagination.nextCursor)}&limit=2`), params);
    assert.equal(changedSize.status, 409);
    assert.equal((await changedSize.json()).code, 'page_cursor_stale');

    const wrongProvider = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=local`), params);
    assert.equal(wrongProvider.status, 404, 'a qualified provider must not borrow the Codex home');
    const unsupported = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=claude`), params);
    assert.equal(unsupported.status, 422);
    assert.equal((await unsupported.json()).code, 'page_provider_unsupported');

    const replacement = `${rolloutPath(sessionId)}.replacement`;
    writeRollout(sessionId, 'answer two', replacement);
    assert.equal(fs.statSync(replacement).size, fs.statSync(rolloutPath(sessionId)).size, 'replacement fixture must retain byte size');
    fs.renameSync(replacement, rolloutPath(sessionId));
    const stale = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}/page?provider=codex&cursor=${encodeURIComponent(firstBody.pagination.nextCursor)}`), params);
    assert.equal(stale.status, 409, 'a source replacement must invalidate the generation-bound cursor');
    assert.equal((await stale.json()).code, 'page_cursor_stale');

    const giantParams = { params: Promise.resolve({ slug, sessionId: giantSessionId }) };
    const giant = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${giantSessionId}/page?provider=codex&limit=500`), giantParams);
    assert.equal(giant.status, 200);
    const giantBody = await giant.json();
    assert.ok(giantBody.fragments.length > 1);
    assert.ok(giantBody.pagination.nextCursor, 'the giant field must continue through a cursor');
    assert.ok(Buffer.byteLength(JSON.stringify(giantBody), 'utf8') <= 2 * 1024 * 1024);

    const largeInputParams = { params: Promise.resolve({ slug, sessionId: largeInputSessionId }) };
    const largeInput = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${largeInputSessionId}/page?provider=codex&limit=500`), largeInputParams);
    assert.equal(largeInput.status, 200, 'the qualified 70 MiB worker envelope must accept a transcript over the old 4 MiB default');

    const largeSourceParams = { params: Promise.resolve({ slug, sessionId: largeSourceSessionId }) };
    const largeSource = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${largeSourceSessionId}/page?provider=codex&limit=200`), largeSourceParams);
    assert.equal(largeSource.status, 200, 'streamed source paging must accept a transcript over the former 70 MiB source ceiling');
    assert.equal((await largeSource.json()).items.at(-1)?.message?.text, 'large source remains pageable');

    const activeParams = { params: Promise.resolve({ slug, sessionId: activeSessionId }) };
    const active = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${activeSessionId}/page?provider=codex&limit=500`), activeParams);
    assert.equal(active.status, 200);
    assert.deepEqual((await active.json()).conversation.lifecycle, { status: 'active', persistedActiveTurn: true }, 'a fresh persisted turn must remain active; the page path cannot treat unavailable as inactive');

    const staleActiveParams = { params: Promise.resolve({ slug, sessionId: staleActiveSessionId }) };
    const staleActive = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${staleActiveSessionId}/page?provider=codex&limit=500`), staleActiveParams);
    assert.equal(staleActive.status, 200);
    assert.deepEqual((await staleActive.json()).conversation.lifecycle, { status: 'inactive', persistedActiveTurn: false }, 'a lease-expired plain JSONL turn must be recovered and reread rather than published as a stale active page');
    assert.match(fs.readFileSync(rolloutPath(staleActiveSessionId), 'utf8'), /"type":"turn_aborted"/, 'host recovery must append a terminal provider event before publishing the reread generation');

    const wrappedTitleParams = { params: Promise.resolve({ slug, sessionId: wrappedTitleSessionId }) };
    const wrappedTitle = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${wrappedTitleSessionId}/page?provider=codex&limit=500`), wrappedTitleParams);
    assert.equal(wrappedTitle.status, 200);
    assert.deepEqual((await wrappedTitle.json()).conversation.title, { status: 'available', value: 'Title after context' }, 'the page title must run host stripping before truncation and must not expose a hidden context wrapper');

    const fragmentedHiddenParams = { params: Promise.resolve({ slug, sessionId: fragmentedHiddenSessionId }) };
    let fragmentedHiddenUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedHiddenSessionId}/page?provider=codex&limit=1&direction=forward`;
    const fragmentedHiddenBodies: any[] = [];
    let fragmentedHiddenState = EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE;
    for (let safety = 0; safety < 32; safety += 1) {
      const response = await route.GET(new Request(fragmentedHiddenUrl), fragmentedHiddenParams);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.doesNotMatch(JSON.stringify(body), /raw-private-context/, 'renderer-visible page bytes must never contain fragmented hidden context');
      fragmentedHiddenBodies.push(body);
      fragmentedHiddenState = applySessionTranscriptPage(fragmentedHiddenState, body);
      if (!body.pagination.nextCursor) break;
      fragmentedHiddenUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedHiddenSessionId}/page?provider=codex&cursor=${encodeURIComponent(body.pagination.nextCursor)}`;
    }
    assert.ok(fragmentedHiddenBodies.at(-1)?.pagination.nextCursor === null, 'forward traversal must terminate');
    assert.deepEqual(snapshotSessionTranscriptPages(fragmentedHiddenState).messages, [{
      role: 'user', text: 'visible request 😀', images: [{ name: 'fragmented-visible.png', url: '/api/local-file?path=%2Ftmp%2Ffragmented-visible.png' }],
    }], 'all forward fragments must reassemble into the host-policy visible projection');
    let fragmentedHiddenBackwardUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedHiddenSessionId}/page?provider=codex&limit=1&direction=backward`;
    let fragmentedHiddenBackwardState = EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE;
    for (let safety = 0; safety < 32; safety += 1) {
      const response = await route.GET(new Request(fragmentedHiddenBackwardUrl), fragmentedHiddenParams);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.doesNotMatch(JSON.stringify(body), /raw-private-context/);
      fragmentedHiddenBackwardState = applySessionTranscriptPage(fragmentedHiddenBackwardState, body);
      if (!body.pagination.nextCursor) break;
      fragmentedHiddenBackwardUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedHiddenSessionId}/page?provider=codex&cursor=${encodeURIComponent(body.pagination.nextCursor)}`;
    }
    assert.deepEqual(snapshotSessionTranscriptPages(fragmentedHiddenBackwardState).messages, snapshotSessionTranscriptPages(fragmentedHiddenState).messages, 'backward traversal must retain the same host-materialized visible projection');

    const oversizedHiddenParams = { params: Promise.resolve({ slug, sessionId: oversizedHiddenSessionId }) };
    const oversizedHidden = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${oversizedHiddenSessionId}/page?provider=codex&limit=1`), oversizedHiddenParams);
    assert.equal(oversizedHidden.status, 413, 'an oversized user field must fail closed before raw hidden bytes serialize');
    assert.equal((await oversizedHidden.json()).code, 'page_response_too_large');

    const fragmentedAssistantParams = { params: Promise.resolve({ slug, sessionId: fragmentedAssistantSessionId }) };
    let fragmentedAssistantUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedAssistantSessionId}/page?provider=codex&limit=1`;
    let fragmentedAssistantState = EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE;
    for (let safety = 0; safety < 8; safety += 1) {
      const response = await route.GET(new Request(fragmentedAssistantUrl), fragmentedAssistantParams);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.doesNotMatch(JSON.stringify(body), /"display_tool"/, 'fragmented assistant tool JSON must be materialized before serialization');
      fragmentedAssistantState = applySessionTranscriptPage(fragmentedAssistantState, body);
      if (!body.pagination.nextCursor) break;
      fragmentedAssistantUrl = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${fragmentedAssistantSessionId}/page?provider=codex&cursor=${encodeURIComponent(body.pagination.nextCursor)}`;
    }
    assert.deepEqual(snapshotSessionTranscriptPages(fragmentedAssistantState).messages, [{ role: 'assistant', text: fragmentedAssistantVisible }]);

    const backwardParams = { params: Promise.resolve({ slug, sessionId: backwardSessionId }) };
    const backwardBase = `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${backwardSessionId}/page?provider=codex&limit=2&direction=backward`;
    const backwardFirst = await route.GET(new Request(backwardBase), backwardParams);
    assert.equal(backwardFirst.status, 200);
    const backwardFirstBody = await backwardFirst.json();
    const backwardSecond = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${backwardSessionId}/page?provider=codex&cursor=${encodeURIComponent(backwardFirstBody.pagination.nextCursor)}`), backwardParams);
    assert.equal(backwardSecond.status, 200, 'a backward cursor binds its prior inclusive selector entry, not the next page start');

    const mcpParams = { params: Promise.resolve({ slug, sessionId: mcpSessionId }) };
    const mcp = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${mcpSessionId}/page?provider=codex&limit=500`), mcpParams);
    assert.equal(mcp.status, 200);
    const mcpBody = await mcp.json();
    assert.equal(mcpBody.operations.length, 1);
    assert.equal('hostFact' in mcpBody.operations[0], false, 'raw worker facts must not cross the route boundary');
    const mcpUi = mcpBody.operations[0].materialization?.mcpUi;
    assert.equal(mcpUi?.uri, 'ui://fixture/page');
    assert.equal(readCachedUi(mcpUi?.id || ''), '<main>fixture page</main>');

    const usageParams = { params: Promise.resolve({ slug, sessionId: usageSessionId }) };
    const usage = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${usageSessionId}/page?provider=codex&limit=500`), usageParams);
    assert.equal(usage.status, 200);
    const usageBody = await usage.json();
    const priced = usageBody.items.find((item: { message?: { text?: string } }) => item.message?.text === 'priced reply')?.message?.usage;
    assert.deepEqual(priced, JSON.parse(JSON.stringify(chatMessageUsage('gpt-5.2-codex', {
      input: 90,
      output: 30,
      cacheRead: 10,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
    }))));

    const attachmentParams = { params: Promise.resolve({ slug, sessionId: attachmentSessionId }) };
    const attachments = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${attachmentSessionId}/page?provider=codex&limit=500`), attachmentParams);
    assert.equal(attachments.status, 200);
    const attachmentBody = await attachments.json();
    const user = attachmentBody.items.find((item: { message?: { role?: string } }) => item.message?.role === 'user')?.message;
    assert.equal(user?.text, 'visible attachment prompt');
    assert.deepEqual(user?.images, [{ name: 'cortex-page-fixture.png', url: '/api/local-file?path=%2Ftmp%2Fcortex-page-fixture.png' }]);
    const assistant = attachmentBody.items.find((item: { message?: { role?: string } }) => item.message?.role === 'assistant')?.message;
    assert.equal(assistant?.text, 'humanized tool response');

    const changeParams = { params: Promise.resolve({ slug, sessionId: changeSessionId }) };
    const changes = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${changeSessionId}/page?provider=codex&limit=500`), changeParams);
    assert.equal(changes.status, 200);
    const changeBody = await changes.json();
    const summary = changeBody.items.find((item: { message?: { text?: string } }) => item.message?.text === 'change complete')?.message?.changeSummary;
    assert.equal(summary?.scope, 'chat');
    assert.deepEqual(summary?.summary, { files: 1, additions: 2, deletions: 2 });
    assert.deepEqual(summary?.files, [{ path: path.join('src', 'fixture.ts'), status: 'M', additions: 2, deletions: 2, diff: `*** Update File: ${cwd}/src/fixture.ts\n-old\n+new\n*** Update File: ${cwd}/src/fixture.ts\n-old\n+new` }]);

    const zstdParams = { params: Promise.resolve({ slug, sessionId: zstdSessionId }) };
    const zstd = await route.GET(new Request(`http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${zstdSessionId}/page?provider=codex&limit=500`), zstdParams);
    assert.equal(zstd.status, 200, 'a native-zstd runtime must page a compressed rollout without a legacy reader');
    const zstdBody = await zstd.json();
    assert.deepEqual(zstdBody.items.map((item: { message?: { text?: string } }) => item.message?.text), ['compressed prompt', 'compressed answer']);
    assert.equal(zstdBody.metrics.parseMode, 'full', 'compressed pages must stay on the qualified full-worker fallback');
    assert.equal(zstdBody.metrics.fallbackReason, 'compressed');
    assert.equal(zstdBody.metrics.fullFallbackCounts.compressed, 1);
  } finally {
    (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = originalReadFileSync;
    await closeSessionTranscriptPageWorkerForTest();
  }
  console.log('Session transcript page route verification passed.');
} finally {
  os.homedir = originalHome;
  if (originalStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = originalStateRoot;
  fs.rmSync(root, { recursive: true, force: true });
}
