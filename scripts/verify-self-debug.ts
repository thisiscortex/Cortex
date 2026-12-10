import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Bun executes this isolated verifier; the application typecheck uses Node types.
// @ts-expect-error bun:test is provided by the verifier runtime, not Next's types.
import { mock } from 'bun:test';
import { diagnosticFetch, captureDiagnosticIncident, readDiagnosticJson } from '../lib/self-debug/client';
import { DIAGNOSTIC_HEADER, diagnosticTarget, retainDiagnostics, normalizeIncident, type DiagnosticEvent } from '../lib/self-debug/schema';
import { withSessionDiagnostics, recordSessionDiagnostic, serverDiagnosticsForIncident } from '../lib/self-debug/server';
import { readErrorFixStream } from '../lib/self-debug/stream';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-self-debug-'));
const home = path.join(root, 'home');
const originalHome = os.homedir;
const originalFetch = globalThis.fetch;
const originalTimeout = globalThis.setTimeout;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const keys = ['CORTEX_PROJECT_DIR', 'CORTEX_DATA_DIR', 'CORTEX_SESSION_CATALOG_TEST_MODE', 'CORTEX_SESSION_CATALOG_TEST_ROOT'];
const oldEnv = keys.map(key => process.env[key]);
fs.mkdirSync(home, { recursive: true });
os.homedir = () => home;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = root;
Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://127.0.0.1' } } });
const origin = 'http://127.0.0.1';
const sessionId = '00000000-0000-4000-8000-000000000901';
let closeWorker: (() => Promise<void>) | undefined;
let restoreEngine: (() => void) | undefined;

try {
  const { CODEX_SESSIONS_DIR } = await import('../lib/paths');
  const { cwdToSlug } = await import('../lib/sessions');
  const cwd = path.join(home, 'Documents', 'Codex', 'repro');
  fs.mkdirSync(CODEX_SESSIONS_DIR, { recursive: true });
  const file = path.join(CODEX_SESSIONS_DIR, `rollout-2026-10-12-${sessionId}.jsonl`);
  const transcript = [
    { type: 'session_meta', payload: { id: sessionId, cwd } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'PRIVATE_TRANSCRIPT_MUST_NOT_BE_CAPTURED' }] } },
  ].map(value => JSON.stringify(value)).join('\n') + '\n';
  fs.writeFileSync(file, transcript);
  const { GET: pageGet } = await import('../app/api/session/[slug]/[sessionId]/page/route');
  const { GET: catalogGet } = await import('../app/api/session-catalog/route');
  closeWorker = (await import('../lib/session-transcripts/page-service')).closeSessionTranscriptPageWorkerForTest;
  const slug = cwdToSlug(cwd);
  const url = `/api/session/${slug}/${sessionId}/page?provider=codex&token=SECRET_QUERY`;
  const params = { params: Promise.resolve({ slug, sessionId }) };
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const request = new Request(new URL(String(input), origin), init);
    return request.url.includes('/api/session-catalog') ? catalogGet(request) : pageGet(request, params);
  }) as typeof fetch;

  const catalogResponse = await diagnosticFetch('/api/session-catalog?provider=codex&refresh=1');
  assert.equal(catalogResponse.status, 200);
  const response = await diagnosticFetch(url, { headers: { Authorization: 'Bearer PRIVATE_HEADER' } });
  assert.equal(response.status, 404, 'pre-fix Chat project disagreement remains reproducible');
  assert.equal((await response.json()).code, 'page_not_found');
  const incident = captureDiagnosticIncident({ url, provider: 'codex' })!;
  assert.equal(incident.requests.length, 2, 'include the same-provider catalog request preceding the failed open');
  const stages = serverDiagnosticsForIncident(incident);
  assert.equal(stages[1].errorCode, 'page_not_found');
  const decision = stages[1].stages.find(value => value.stage === 'rollout_identity')!;
  assert.equal(decision.facts.requestedSlug, slug);
  assert.notEqual(decision.facts.resolvedSlug, slug);
  assert.equal(decision.facts.sessionIdMatches, true);
  assert.doesNotMatch(JSON.stringify([incident, stages]), /PRIVATE_|SECRET_QUERY|token=|Authorization/);
  assert.equal(serverDiagnosticsForIncident({ ...incident, target: { ...incident.target, provider: 'meta' } }).length, 0);

  // Success/304, streaming and unrelated requests retain their native transport.
  const nativeResponse = new Response('stream-data', { status: 200 });
  let seenInput: unknown, seenInit: RequestInit | undefined;
  globalThis.fetch = (async (input: any, init: any) => { seenInput = input; seenInit = init; return nativeResponse; }) as typeof fetch;
  assert.equal(await diagnosticFetch(url), nativeResponse);
  assert.equal(nativeResponse.bodyUsed, false);
  assert.equal(await nativeResponse.text(), 'stream-data');
  const external = 'https://example.invalid/api/session-catalog?provider=codex';
  const options = { headers: { Authorization: 'unchanged' } };
  await diagnosticFetch(external, options);
  assert.equal(seenInput, external); assert.equal(seenInit, options);
  await diagnosticFetch(url, { method: 'POST' });
  assert.equal(new Headers(seenInit?.headers).has(DIAGNOSTIC_HEADER), false);
  assert.equal(diagnosticTarget('/api/session-catalog?provider=unknown', origin), null);
  assert.equal(diagnosticTarget('/api/session/a/b?provider=codex&filePath=1', origin), null);
  globalThis.fetch = (async (_input: any, init: any) => new Response('invalid json', {
    headers: { [DIAGNOSTIC_HEADER]: crypto.randomUUID() },
  })) as typeof fetch;
  await assert.rejects(readDiagnosticJson(await diagnosticFetch(url)));
  assert.equal(captureDiagnosticIncident({ url })!.requests.at(-1)!.readFailure, 'json_decode');
  globalThis.fetch = (async (_input: any, init: any) => new Response(JSON.stringify({ error: 'PRIVATE_ERROR_BODY', code: 'page_not_found' }), {
    headers: { [DIAGNOSTIC_HEADER]: crypto.randomUUID() },
  })) as typeof fetch;
  await readDiagnosticJson(await diagnosticFetch(url));
  assert.equal(captureDiagnosticIncident({ url })!.requests.at(-1)!.readFailure, 'application_error');
  assert.doesNotMatch(JSON.stringify(captureDiagnosticIncident({ url })), /PRIVATE_ERROR_BODY/);
  globalThis.fetch = (async (_input: any, init: any) => new Response(new ReadableStream({
    pull(controller) { controller.error(new DOMException('cancelled body', 'AbortError')); },
  }), { headers: { [DIAGNOSTIC_HEADER]: crypto.randomUUID() } })) as typeof fetch;
  await assert.rejects(readDiagnosticJson(await diagnosticFetch(url)), { name: 'AbortError' });
  assert.equal(captureDiagnosticIncident({ url })!.requests.at(-1)!.outcome, 'cancelled');
  const { isLikelyLocalFixableError } = await import('../lib/fixable-error');
  assert.equal(isLikelyLocalFixableError({ message: 'Cortex session diagnosis requested.' }), false, 'mixed-version diagnosis fails closed on the old local-repair classifier');

  const frozen = JSON.stringify(incident);
  globalThis.fetch = (async () => { throw new DOMException('cancelled', 'AbortError'); }) as typeof fetch;
  await assert.rejects(diagnosticFetch(url), { name: 'AbortError' });
  assert.equal(captureDiagnosticIncident({ url })!.requests.at(-1)!.outcome, 'cancelled');
  assert.equal(JSON.stringify(incident), frozen);
  const ring: DiagnosticEvent[] = [];
  for (let i = 0; i < 220; i++) retainDiagnostics(ring, { ...incident.requests[0], startedAt: Date.now() });
  assert.equal(ring.length, 200);
  retainDiagnostics(ring, { ...ring[0], startedAt: Date.now() }, Date.now() + 11 * 60_000);
  assert.equal(ring.length, 0);
  const clean = normalizeIncident({ ...incident, password: 'PRIVATE_BODY', requests: [{ ...incident.requests[0], headers: { Cookie: 'PRIVATE_COOKIE' } }] })!;
  assert.doesNotMatch(JSON.stringify(clean), /PRIVATE_/);
  // Per-request async context remains independent across concurrent reads.
  const concurrent = await Promise.all(['first', 'second'].map(async name => {
    const id = crypto.randomUUID();
    await withSessionDiagnostics(new Request(origin + url, { headers: { [DIAGNOSTIC_HEADER]: id } }), async () => {
      await Promise.resolve(); recordSessionDiagnostic('scope_test', { cache: name, token: 'PRIVATE_TOKEN' });
      return new Response(null, { status: 304 });
    });
    return serverDiagnosticsForIncident({ ...incident, requests: [{ ...incident.requests[1], requestId: id }] })[0];
  }));
  assert.deepEqual(concurrent.map(event => event.stages.find(stage => stage.stage === 'scope_test')!.facts), [{ cache: 'first' }, { cache: 'second' }]);

  const terminal = (type: string) => new Response(JSON.stringify({ type, error: 'fixture failure' }) + '\n');
  for (const type of ['error', 'auth_required']) await assert.rejects(readErrorFixStream(terminal(type), event => { throw new Error(event.error); }), /fixture failure/);
  await assert.rejects(readErrorFixStream(new Response('{"type":"delta","text":"partial"}\n'), () => {}), /without a completion/);
  const received: string[] = [];
  await readErrorFixStream(new Response('malformed\n{"type":"done"}\n'), event => received.push(event.type));
  assert.deepEqual(received, ['done']);

  // Only model discovery and the paid provider turn are mocked. Real route,
  // diagnostics, security, prompt construction and interrupt lifecycle execute.
  const models = await import('../lib/agent-models');
  mock.module('../lib/agent-models', () => ({ ...models,
    resolveAgentTurnConfig: async () => ({ model: 'fixture-model', reasoning: 'low' }) }));
  const { getEngine } = await import('../lib/engines');
  const engine = getEngine('codex');
  const oldRun = engine.runTurn;
  restoreEngine = () => { engine.runTurn = oldRun; };
  let calls = 0;
  let release!: () => void;
  let started!: () => void;
  let begun = new Promise<void>(resolve => { started = resolve; });
  engine.runTurn = async input => {
    calls++;
    assert.equal(input.permissionMode, 'plan');
    assert.equal(await input.onApproval!({} as any), 'deny');
    assert.equal(input.cwd, process.cwd());
    assert.match(input.prompt, /rollout_identity/);
    assert.match(input.prompt, /page_not_found/);
    assert.doesNotMatch(input.prompt, /PRIVATE_|SECRET_QUERY/);
    started();
    await new Promise<void>((resolve, reject) => {
      release = resolve;
      input.signal!.addEventListener('abort', () => reject(new Error('fixture aborted')), { once: true });
    });
    return { reply: 'Project identity disagreement identified.', slug: 'fixture-diagnosis', sessionId: 'fixture-diagnosis' };
  };
  const { POST: fixPost } = await import('../app/api/error-fix/route');
  const body = { intent: 'diagnose', provider: 'codex', cwd: '/PRIVATE_UNTRUSTED_CWD', diagnostics: incident,
    errorContext: { message: 'The requested session page was not found.', recentMessages: [{ text: 'PRIVATE_RECENT' }] } };
  const request = (payload = body, extraHeaders: Record<string, string> = {}) => new Request(origin + '/api/error-fix', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cortex-meta-model-api': '1', ...extraHeaders }, body: JSON.stringify(payload) });
  assert.equal((await fixPost(request(body, { Origin: 'https://evil.invalid' }))).status, 403);
  assert.equal((await fixPost(request({ ...body, diagnostics: {} } as any))).status, 422);
  assert.equal((await fixPost(request({ ...body, errorContext: { message: 'PRIVATE_'.repeat(10000) } } as any))).status, 413);
  const attempt = await fixPost(request());
  await begun;
  assert.equal((await fixPost(request())).status, 409);
  release();
  const stream = await attempt.text();
  assert.match(stream, /"diagnosticOnly":true/);
  assert.equal(calls, 1);

  begun = new Promise<void>(resolve => { started = resolve; });
  const stopped = await fixPost(request());
  await begun;
  const reader = stopped.body!.getReader();
  const first = await reader.read();
  const turn = JSON.parse(new TextDecoder().decode(first.value).trim());
  const { POST: interruptPost } = await import('../app/api/error-fix/interrupt/route');
  await interruptPost(new Request(origin + '/api/error-fix/interrupt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turnId: turn.turnId }) }));
  let rest = ''; for (;;) { const value = await reader.read(); if (value.done) break; rest += new TextDecoder().decode(value.value); }
  assert.match(rest, /"type":"stopped"/);
  globalThis.setTimeout = ((handler: any, milliseconds?: number, ...args: any[]) =>
    originalTimeout(handler, milliseconds === 5 * 60_000 ? 1 : milliseconds, ...args)) as typeof setTimeout;
  const timedOut = await fixPost(request());
  const timeoutStream = await timedOut.text();
  assert.match(timeoutStream, /diagnosis_timeout/);
  assert.doesNotMatch(timeoutStream, /"type":"done"/);
  globalThis.setTimeout = originalTimeout;
  assert.equal(fs.readFileSync(file, 'utf8'), transcript, 'diagnosis leaves provider transcript byte-identical');
  console.log('Self-debug passed: pre-fix identity rejection, scoped request/stage correlation, immutable incident, privacy/retention, native Response, failure terminals, read-only prompt, concurrency and real interrupt route. Provider calls mocked.');
} finally {
  globalThis.setTimeout = originalTimeout;
  restoreEngine?.(); await closeWorker?.(); mock.restore(); globalThis.fetch = originalFetch; os.homedir = originalHome;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  keys.forEach((key, index) => { if (oldEnv[index] === undefined) delete process.env[key]; else process.env[key] = oldEnv[index]; });
  fs.rmSync(root, { recursive: true, force: true });
}
