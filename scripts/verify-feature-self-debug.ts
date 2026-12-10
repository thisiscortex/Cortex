import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-feature-debug-'));
const oldData = process.env.CORTEX_DATA_DIR, oldProject = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
const originalFetch = globalThis.fetch;
let restoreEngine: (() => void) | undefined;
try {
  const { startOperation, getOperation } = await import('../lib/appstore/engine/operations');
  const { withAppInstallDiagnostics, appInstallReadback } = await import('../lib/self-debug/app-install');
  const { beginFeatureRecord, currentAppRecord, finishFeatureRecord, readFeatureRecord, featureStage } = await import('../lib/self-debug/feature-store');
  const { captureExistingFeature, capturedFeatureEvidence } = await import('../lib/self-debug/feature-adapters');
  const { FEATURE_DIAGNOSTIC_HEADER, FEATURE_TARGET_HEADER, normalizeFeatureIncident } = await import('../lib/self-debug/features');
  const { featureFetch, featureReference } = await import('../lib/self-debug/feature-client');
  const { buildDiagnosisPrompt } = await import('../lib/self-debug/diagnosis');
  const { recoverSessionOpen } = await import('../components/session-workspace/recoverSessionOpen');
  const { GET: capture } = await import('../app/api/error-fix/incident/route');
  const origin = 'http://127.0.0.1';
  const recoveryCalls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    recoveryCalls.push(String(input)); return Response.json(String(input).includes('session-catalog') ? { rows: [] } : { messages: [] });
  }) as typeof fetch;
  await recoverSessionOpen('codex', '/api/session/fixture-project/fixture-session?provider=codex');
  assert.deepEqual(recoveryCalls.map(value => new URL(value, origin).pathname), ['/api/session-catalog', '/api/session/fixture-project/fixture-session']);
  globalThis.fetch = originalFetch;
  const appId = 'fixture-install';
  const sessionRecord = beginFeatureRecord({ feature: 'session-operation', operationId: crypto.randomUUID(),
    provider: 'codex', slug: 'fixture-project', sessionId: 'fixture-session' }, 'session-open');
  featureStage(sessionRecord, 'native_open_requested', { provider: 'codex', surface: 'popup' });
  finishFeatureRecord(sessionRecord, 'failed', { code: 'session_open_failed', status: 503 });
  const sessionIncident = captureExistingFeature(sessionRecord);
  const sessionPrompt = buildDiagnosisPrompt('PRIVATE_SESSION_ERROR', sessionIncident);
  assert.match(sessionPrompt, /Cortex session operation/); assert.match(sessionPrompt, /session_open_failed/);
  assert.doesNotMatch(sessionPrompt, /PRIVATE_SESSION_ERROR/);
  const post = new Request(origin + '/api/appstore/install', { method: 'POST', body: JSON.stringify({ productId: appId, action: 'install' }) });
  let rejectWork!: (error: unknown) => void;
  const response = await withAppInstallDiagnostics(post, async () => {
    const result = startOperation(appId, 'install', async report => {
      for (let i = 0; i < 50; i++) report({ progress: i, phase: 'download PRIVATE_SECRET', detail: 'Bearer PRIVATE_TOKEN' });
      await new Promise((_resolve, reject) => { rejectWork = reject; });
    });
    assert.equal(startOperation(appId, 'install', async () => {}).started, false);
    return Response.json(result.status);
  });
  for (let index = 0; index < 80; index++) {
    await withAppInstallDiagnostics(new Request(origin + '/api/appstore/install?productId=' + appId), async () => Response.json({ state: 'running', progress: index, phase: index > 60 ? 'health probe' : 'download' }));
  }
  assert.ok(currentAppRecord(appId)!.timeline.some(item => item.stage === 'health'), 'polling cannot fill the stage budget before late install phases');
  assert.ok(currentAppRecord(appId)!.timeline.length <= 32);
  const live = currentAppRecord(appId)!;
  live.capturedAt = Date.now() - 11 * 60_000;
  featureStage(live, 'health', { progress: 81 });
  assert.equal(currentAppRecord(appId)?.incidentId, live.incidentId, 'an observed long-running job retains its recent evidence');
  const id = response.headers.get(FEATURE_DIAGNOSTIC_HEADER)!;
  assert.equal(currentAppRecord(appId)?.state, 'running', 'HTTP acceptance cannot mean success');
  assert.equal((await response.json()).state, 'running');
  rejectWork(Object.assign(new Error('PRIVATE_STDERR'), { code: 'download_failed' }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(currentAppRecord(appId)?.state, 'failed');
  assert.equal(currentAppRecord(appId)?.timeline.at(-1)?.facts.code, 'download_failed');
  const ref = { version: 2 as const, incidentId: id, target: { feature: 'app-install' as const, appId }, capturedAt: Date.now() };
  const frozen = captureExistingFeature(ref);
  const evidence = JSON.stringify(capturedFeatureEvidence(frozen));
  assert.doesNotMatch(evidence, /PRIVATE_|Bearer/);
  startOperation(appId, 'install', async () => {});
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(getOperation(appId).state, 'success');
  assert.equal(JSON.stringify(capturedFeatureEvidence(frozen)), evidence, 'retry cannot alter an older incident');
  assert.throws(() => capturedFeatureEvidence({ ...frozen, target: { feature: 'app-install', appId: 'another-app' } }), /another target/);
  assert.deepEqual(appInstallReadback('native-without-manifest'), { source: 'manifest_receipt_unavailable' });
  for (const [error, expected] of [['Docker is not installed PRIVATE_SECRET', 'dependency_missing'], ['SHA256 mismatch PRIVATE_SECRET', 'integrity_rejected'], ['Docker is installed but not running', 'dependency_stopped']]) {
    const failed = await withAppInstallDiagnostics(post.clone(), async () => Response.json({ error }, { status: 500 }));
    const record = readFeatureRecord({ ...ref, incidentId: failed.headers.get(FEATURE_DIAGNOSTIC_HEADER)! })!;
    assert.equal(record.timeline.at(-1)?.facts.code, expected);
    assert.doesNotMatch(JSON.stringify(record), /PRIVATE_/);
  }
  const busy = await withAppInstallDiagnostics(post.clone(), async () => Response.json({ error: 'PRIVATE_ERROR', code: 'service_busy' }, { status: 409 }));
  assert.notEqual(busy.headers.get(FEATURE_DIAGNOSTIC_HEADER), currentAppRecord(appId)?.incidentId, 'rejection cannot replace another operation');
  globalThis.fetch = (async () => busy) as typeof fetch;
  assert.equal(await featureFetch('app-install', appId, '/api/appstore/install'), busy);
  assert.deepEqual(featureReference('app-install', appId)?.target, ref.target);
  const query = new URLSearchParams({ feature: 'app-install', appId, incidentId: id });
  const request = (suffix: string, headers = { 'x-cortex-meta-model-api': '1' }) => new Request(origin + '/api/error-fix/incident?' + suffix, { headers });
  assert.equal((await capture(request(query.toString(), {} as any))).status, 403);
  assert.equal((await capture(request(query.toString(), { 'x-cortex-meta-model-api': '1', Origin: 'https://evil.invalid' } as any))).status, 403);
  const captured = normalizeFeatureIncident((await (await capture(request(query.toString()))).json()).incident)!;
  assert.ok(captured);
  assert.equal((await capture(request(new URLSearchParams({ feature: 'app-install', appId: 'another-app', incidentId: id }).toString()))).status, 409);
  const prompt = buildDiagnosisPrompt('PRIVATE_STDERR', captured);
  assert.match(prompt, /Cortex app installation/); assert.match(prompt, /download_failed/);
  assert.doesNotMatch(prompt, /PRIVATE_/);
  featureStage(currentAppRecord(appId)!, 'injected', { code: 'PRIVATE_LATE' });
  assert.equal(JSON.stringify(capturedFeatureEvidence(frozen)), evidence);

  // Real v2 capture/diagnosis routes, mock only model discovery and paid provider.
  const models = await import('../lib/agent-models');
  mock.module('../lib/agent-models', () => ({ ...models, resolveAgentTurnConfig: async () => ({ model: 'fixture-model', reasoning: 'low' }) }));
  const { getEngine } = await import('../lib/engines');
  const engine = getEngine('codex'), oldRun = engine.runTurn;
  restoreEngine = () => { engine.runTurn = oldRun; };
  engine.runTurn = async input => {
    assert.equal(input.permissionMode, 'plan');
    assert.equal(await input.onApproval!({} as any), 'deny');
    assert.match(input.prompt, /download_failed/);
    assert.doesNotMatch(input.prompt, /FORGED_|PRIVATE_/);
    return { reply: 'The download job failed.', slug: 'fixture', sessionId: 'fixture' };
  };
  const { POST: diagnose } = await import('../app/api/error-fix/route');
  const diagnosisRequest = (incident: unknown) => new Request(origin + '/api/error-fix', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-meta-model-api': '1' },
    body: JSON.stringify({ intent: 'diagnose', provider: 'codex', diagnostics: incident, diagnosticMessage: 'PRIVATE_ERROR', errorContext: { message: 'Cortex session diagnosis requested.' } }) });
  const result = await diagnose(diagnosisRequest({ ...captured, timeline: [{ stage: 'FORGED_SUCCESS' }] }));
  assert.equal(result.status, 200); assert.match(await result.text(), /"diagnosticOnly":true/);
  assert.equal((await diagnose(diagnosisRequest({ ...captured, target: { feature: 'app-install', appId: 'another-app' } }))).status, 409);
  const { createLifecycleJob, updateLifecycleJob, failLifecycleJob, readLifecycleJob } = await import('../lib/appstore/lifecycle-jobs');
  const job = createLifecycleJob('fixture-mcp-app', 'install');
  updateLifecycleJob(job, { state: 'running', progress: 40 });
  failLifecycleJob(job, Object.assign(new Error('PRIVATE_INSTALLER_STDERR'), { code: 'install_readback_failed' }));
  const mcpEvidence = readLifecycleJob(job.appId, job.id)!.diagnosticContext!;
  assert.equal(mcpEvidence.state, 'failed');
  assert.equal(mcpEvidence.timeline.at(-1)!.facts.code, 'install_readback_failed');
  assert.doesNotMatch(JSON.stringify(mcpEvidence), /PRIVATE_/);

  // Real Browser Use route against an isolated native bridge fixture.
  const http = await import('node:http');
  const { POST: browserPost } = await import('../app/api/internal-browser/route');
  const { withBrowserUseDiagnostics } = await import('../lib/self-debug/browser-use');
  let epoch = 7, activeTab = 'fixture-tab', mode = 'fail', bridgeCalls = 0, actions = 0, logTime = Date.now();
  const snapshot = () => ({ running: true, engine: 'electron-webview', activePageId: activeTab,
    url: 'https://example.com/PRIVATE_PAGE?credential=PRIVATE_QUERY', screenshot: 'PRIVATE_SCREENSHOT',
    pages: [{ id: 'fixture-tab', epoch, title: 'PRIVATE_TITLE', active: true }] });
  const bridge = http.createServer(async (req, res) => {
    bridgeCalls++;
    const json = (value: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method === 'GET') return json(snapshot());
    let text = ''; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    if (body.action === 'diagnostics-summary') return json({
      network: { entries: [
        { pageId: 'fixture-tab', timestamp: new Date(logTime).toISOString(), requestId: 'req-1', method: 'POST', status: 503, resourceType: 'fetch', type: 'response', url: 'https://example.com/PRIVATE_PATH?token=PRIVATE_QUERY', postDataPreview: 'PRIVATE_BODY', requestHeaders: { Authorization: 'PRIVATE_AUTH' } },
        { pageId: 'other-tab', timestamp: new Date(logTime).toISOString(), requestId: 'PRIVATE_OTHER_TAB' },
        { pageId: 'fixture-tab', timestamp: new Date(logTime - 100000).toISOString(), requestId: 'PRIVATE_OLD' },
      ] }, console: { entries: [{ pageId: 'fixture-tab', timestamp: new Date(logTime).toISOString(), type: 'error', text: 'PRIVATE_CONSOLE', stack: 'PRIVATE_STACK' }] }, text: 'PRIVATE_SUMMARY',
    });
    actions++; logTime = Date.now();
    if (mode === 'navigate') epoch++;
    if (mode === 'switch') activeTab = 'other-tab';
    return json({ error: mode === 'navigate' ? 'Target closed on navigation' : 'Action timed out: PRIVATE_SELECTOR' }, 504);
  });
  await new Promise<void>(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const oldBridge = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  process.env.ELECTRON_INTERNAL_BROWSER_URL = `http://127.0.0.1:${(bridge.address() as any).port}/api/internal-browser`;
  globalThis.fetch = originalFetch;
  try {
    const browserRequest = (headers: Record<string, string> = {}) => new Request(origin + '/api/internal-browser', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ action: 'click', pageId: 'fixture-tab', ref: 'e7-1' }) });
    const unauthorized = await browserPost(browserRequest({ 'x-cortex-browser-capability': 'invalid' }));
    assert.equal(unauthorized.status, 403); assert.equal(bridgeCalls, 0, 'invalid authority cannot trigger diagnostic reads');
    const failed = await browserPost(browserRequest());
    assert.equal(failed.status, 504); assert.equal(actions, 1, 'a failed click is never replayed');
    const { browserResponseError } = await import('../lib/self-debug/browser-error');
    const firstError = browserResponseError(failed, 'first response');
    const another = Response.json({}, { status: 500, headers: {
      [FEATURE_DIAGNOSTIC_HEADER]: crypto.randomUUID(), [FEATURE_TARGET_HEADER]: JSON.stringify({ feature: 'browser-use', pageId: 'another-tab', epoch: 9 }),
    } });
    globalThis.fetch = (async () => another) as typeof fetch;
    await featureFetch('browser-use', 'browser', '/api/internal-browser', { method: 'POST' });
    assert.equal(featureReference('browser-use', 'browser')!.target.feature, 'browser-use');
    assert.deepEqual(firstError.reference!.target, { feature: 'browser-use', pageId: 'fixture-tab', epoch: 7 }, 'an error keeps its own response scope after another tab fails');
    globalThis.fetch = (async () => { throw new Error('transport offline'); }) as typeof fetch;
    await assert.rejects(featureFetch('browser-use', 'browser', '/api/internal-browser', { method: 'POST' }));
    assert.equal(featureReference('browser-use', 'browser'), undefined, 'transport failure cannot inherit an old tab incident');
    globalThis.fetch = originalFetch;
    const browserEvidence = (await failed.json()).diagnosticContext;
    assert.deepEqual(browserEvidence.target, { feature: 'browser-use', pageId: 'fixture-tab', epoch: 7 });
    assert.equal(browserEvidence.timeline.at(-1).facts.code, 'action_timeout');
    assert.equal(browserEvidence.timeline.find((item: any) => item.stage === 'network').facts.status, 503);
    assert.equal(browserEvidence.timeline.find((item: any) => item.stage === 'network').facts.origin, 'https://example.com');
    assert.equal(browserEvidence.timeline.find((item: any) => item.stage === 'diagnostics').facts.consoleCount, 1);
    assert.doesNotMatch(JSON.stringify(browserEvidence), /PRIVATE_|credential|Authorization/);
    const browserFrozen = captureExistingFeature(browserEvidence);
    assert.throws(() => capturedFeatureEvidence({ ...browserFrozen, target: { feature: 'browser-use', pageId: 'other-tab', epoch: 7 } }), /another target/);
    mode = 'navigate';
    const navigated = (await (await browserPost(browserRequest())).json()).diagnosticContext;
    assert.equal(navigated.timeline.find((item: any) => item.stage === 'page_after').facts.navigationChanged, true);
    assert.equal(navigated.timeline.filter((item: any) => item.stage === 'network').length, 0, 'navigation invalidates action log scope');
    assert.equal(actions, 2);
    mode = 'switch'; epoch = 7;
    const switched = (await (await browserPost(new Request(origin + '/api/internal-browser', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'click', ref: 'e7-1' }) }))).json()).diagnosticContext;
    assert.equal(switched.target.pageId, 'fixture-tab');
    assert.equal(switched.timeline.find((item: any) => item.stage === 'page_after').facts.scopeChanged, true);
    assert.equal(switched.timeline.filter((item: any) => item.stage === 'network').length, 0, 'an implicit-page action cannot attach logs after another tab became active');
    activeTab = 'fixture-tab';
    const unknown = await withBrowserUseDiagnostics({ action: 'click', selector: 'PRIVATE_SELECTOR' }, async () => Response.json({ error: 'bridge unavailable' }, { status: 502 }), {
      snapshot: async () => Response.json({ error: 'offline' }, { status: 503 }), diagnostics: async () => { throw new Error('unexpected log read'); },
    });
    const missing = (await unknown.json()).diagnosticContext;
    assert.equal(missing.target.epoch, null);
    assert.equal(missing.timeline.at(-1).facts.code, 'bridge_unavailable');
    const native = new Response('unchanged');
    assert.equal(await withBrowserUseDiagnostics({ action: 'diagnostics-summary' }, async () => native, { snapshot: async () => { throw new Error('recursive read'); }, diagnostics: async () => native }), native);
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
    const host = http.createServer(async (req, res) => {
      let body = ''; for await (const chunk of req) body += chunk;
      const response = await browserPost(new Request(`http://${req.headers.host}${req.url}`, {
        method: 'POST', headers: req.headers as Record<string, string>, body,
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text());
    });
    await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
    const hostOrigin = `http://127.0.0.1:${(host.address() as any).port}`;
    const client = new Client({ name: 'feature-debug-fixture', version: '1.0.0' });
    try {
      epoch = 7; mode = 'fail'; const beforeActions = actions;
      await client.connect(new StdioClientTransport({ command: process.execPath, args: ['scripts/cortex-mcp/server.mjs'],
        env: { CORTEX_CAPABILITY_ORIGIN: hostOrigin, CORTEX_BROWSER_CAPABILITY: mintInternalBrowserCapability('fixture-agent', hostOrigin),
          CORTEX_BROWSER_AGENT_ACTIONS: '["click"]', CORTEX_LOCAL_LLM_AGENT_ENABLED: '0' }, stderr: 'pipe' }));
      await assert.rejects(client.callTool({ name: 'browser_act', arguments: { action: 'click', pageId: 'fixture-tab', ref: 'e7-1' } }), (error: any) => {
        assert.match(error.message, /Cortex action evidence/);
        assert.match(error.message, /action_timeout/);
        assert.match(error.message, /503/);
        assert.doesNotMatch(error.message.split('Cortex action evidence')[1], /PRIVATE_/);
        return true;
      });
      assert.equal(actions, beforeActions + 1, 'real stdio MCP performs a failed mutation exactly once');
    } finally { await client.close(); await new Promise<void>(resolve => host.close(() => resolve())); }
    const browserPrompt = buildDiagnosisPrompt('PRIVATE_PAGE_ERROR', browserFrozen);
    assert.match(browserPrompt, /Cortex Browser Use/); assert.match(browserPrompt, /action_timeout/); assert.match(browserPrompt, /do not replay it/);
    assert.doesNotMatch(browserPrompt, /PRIVATE_/);
  } finally {
    if (oldBridge === undefined) delete process.env.ELECTRON_INTERNAL_BROWSER_URL; else process.env.ELECTRON_INTERNAL_BROWSER_URL = oldBridge;
    await new Promise<void>(resolve => bridge.close(() => resolve()));
  }
  const expired = globalThis.__cortexFeatureDiagnostics!.records.get(frozen.incidentId)!;
  expired.capturedAt = Date.now() - 11 * 60_000;
  assert.throws(() => capturedFeatureEvidence(frozen), /expired/);
  assert.equal((await capture(request(new URLSearchParams({ feature: 'app-install', appId, incidentId: frozen.incidentId }).toString()))).status, 409);
  console.log('Browser Use self-debug passed: real route/native bridge fixture, tab/epoch/action scope, filtered network/console, authority-before-reads, no mutation replay, navigation discard and bridge-unknown fallback.');
  console.log('App Install self-debug passed: async failure/progress, busy isolation, frozen retry evidence, metadata privacy, receipt unknown, trusted capture and real Plan-only diagnosis. Provider calls mocked.');
} finally {
  restoreEngine?.(); mock.restore(); globalThis.fetch = originalFetch;
  if (oldData === undefined) delete process.env.CORTEX_DATA_DIR; else process.env.CORTEX_DATA_DIR = oldData;
  if (oldProject === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = oldProject;
  fs.rmSync(root, { recursive: true, force: true });
}
