import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-meta-model-api-'));
const priorProjectRoot = process.env.CORTEX_PROJECT_DIR;
const priorFeatureFlag = process.env.CORTEX_META_MODEL_API;
const priorLiveGenerationLimit = process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT;
const priorLiveOutputLimit = process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS;
const previousSecrets = Object.fromEntries(
  ['CORTEX_META_MODEL_API_KEY', 'MODEL_API_KEY', 'META_API_KEY'].map((key) => [key, process.env[key]]),
);
process.env.CORTEX_PROJECT_DIR = stateRoot;
delete process.env.CORTEX_META_MODEL_API_KEY;
delete process.env.MODEL_API_KEY;
delete process.env.META_API_KEY;

try {
  const { META_MODEL_API_CONFIG_FILE } = await import('../lib/paths');
  const {
    deleteStoredMetaApiKey,
    metaModelApiCredentialStatus,
    readMetaApiCredential,
    saveMetaApiKey,
    scrubMetaApiSecrets,
  } = await import('../lib/meta-model-api/config');
  const {
    ensureMetaCredentialProxy,
    META_CREDENTIAL_PROXY_LIMITS,
    MetaCredentialProxyLimiter,
    resetMetaCredentialProxy,
  } = await import('../lib/meta-model-api/proxy');
  const {
    isTrustedMetaModelApiRequest,
    META_MODEL_API_INTENT_HEADER,
    META_MODEL_API_INTENT_VALUE,
    readMetaModelApiConfigBody,
  } = await import('../lib/meta-model-api/request-security');

  const trustedHeaders = {
    [META_MODEL_API_INTENT_HEADER]: META_MODEL_API_INTENT_VALUE,
    host: '127.0.0.1:3000',
    origin: 'http://127.0.0.1:3000',
  };
  assert.equal(isTrustedMetaModelApiRequest(new Request('http://127.0.0.1:3000/api/meta-model-api/test', { headers: trustedHeaders })), true);
  assert.equal(isTrustedMetaModelApiRequest(new Request('http://127.0.0.1:3000/api/meta-model-api/test')), false);
  assert.equal(isTrustedMetaModelApiRequest(new Request('http://127.0.0.1:3000/api/meta-model-api/test', {
    headers: { ...trustedHeaders, origin: 'https://attacker.example' },
  })), false);
  assert.equal(isTrustedMetaModelApiRequest(new Request('http://127.0.0.1:3000/api/meta-model-api/test', {
    headers: { ...trustedHeaders, 'sec-fetch-site': 'cross-site' },
  })), false);
  assert.deepEqual(await readMetaModelApiConfigBody(new Request('http://127.0.0.1:3000/api/meta-model-api/config', {
    method: 'POST',
    headers: { ...trustedHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ apiKey: 'bounded-fixture' }),
  })), { apiKey: 'bounded-fixture' });
  await assert.rejects(
    readMetaModelApiConfigBody(new Request('http://127.0.0.1:3000/api/meta-model-api/config', {
      method: 'POST',
      headers: { ...trustedHeaders, 'content-type': 'text/plain' },
      body: JSON.stringify({ apiKey: 'cross-site-simple-request' }),
    })),
    (error: any) => error?.status === 415,
  );

  const concurrentLimiter = new MetaCredentialProxyLimiter({
    windowMs: 1_000,
    maxConcurrentRequests: 2,
    maxRequestsPerWindow: 10,
    maxBytesPerWindow: 10,
  });
  const concurrentOne = concurrentLimiter.acquire(1);
  const concurrentTwo = concurrentLimiter.acquire(1);
  assert(!('ok' in concurrentOne));
  assert(!('ok' in concurrentTwo));
  const concurrentRejected = concurrentLimiter.acquire(1);
  assert('ok' in concurrentRejected && concurrentRejected.code === 'meta_proxy_concurrency_limited');
  concurrentOne.release();
  concurrentTwo.release();

  const rateLimiter = new MetaCredentialProxyLimiter({
    windowMs: 1_000,
    maxConcurrentRequests: 2,
    maxRequestsPerWindow: 2,
    maxBytesPerWindow: 10,
  });
  for (let index = 0; index < 2; index += 1) {
    const lease = rateLimiter.acquire(1);
    assert(!('ok' in lease));
    lease.release();
  }
  const rateRejected = rateLimiter.acquire(1);
  assert('ok' in rateRejected && rateRejected.code === 'meta_proxy_rate_limited');
  const afterWindow = rateLimiter.acquire(1_001);
  assert(!('ok' in afterWindow));
  afterWindow.release();

  const budgetLimiter = new MetaCredentialProxyLimiter({
    windowMs: 1_000,
    maxConcurrentRequests: 2,
    maxRequestsPerWindow: 10,
    maxBytesPerWindow: 5,
  });
  const budgetLease = budgetLimiter.acquire(1);
  assert(!('ok' in budgetLease));
  assert.equal(budgetLease.chargeBytes(5, 1), null);
  assert.equal(budgetLease.chargeBytes(1, 1)?.code, 'meta_proxy_budget_exceeded');
  budgetLease.release();

  assert.deepEqual(metaModelApiCredentialStatus(), { configured: false, source: 'none' });
  assert.deepEqual(scrubMetaApiSecrets({
    PATH: '/fixture',
    model_api_key: 'mixed-case-secret',
    Meta_Api_Key: 'mixed-case-secret',
    CORTEX_META_MODEL_API_KEY: 'canonical-secret',
  }), { PATH: '/fixture' });
  assert.throws(() => saveMetaApiKey(''), /Paste a Meta API key on one line/);
  assert.throws(() => saveMetaApiKey('first\nsecond'), /Paste a Meta API key on one line/);

  saveMetaApiKey('meta-verifier-key-do-not-log');
  assert.equal(readMetaApiCredential()?.source, 'config');
  assert.equal(readMetaApiCredential()?.apiKey, 'meta-verifier-key-do-not-log');
  assert.equal(fs.existsSync(META_MODEL_API_CONFIG_FILE), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.dirname(META_MODEL_API_CONFIG_FILE)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(META_MODEL_API_CONFIG_FILE).mode & 0o777, 0o600);
  }

  const originalFetch = globalThis.fetch;
  let modelResponse = { data: [{ id: 'muse-spark-1.2', display_name: 'Muse Spark 1.2' }] };
  let modelResponseDelay: Promise<void> | null = null;
  let noteDelayedModelRequest: (() => void) | null = null;
  let responseDelay: Promise<void> | null = null;
  let noteResponseConcurrency: (() => void) | null = null;
  let activeResponseRequests = 0;
  let responseStatus = 200;
  let responseBody = 'event: response.output_text.delta\ndata: {"delta":"ok"}\n\n';
  let noteUpstreamAbort: (() => void) | null = null;
  const upstreamRequests: Array<{ url: string; method: string; authorization: string | null; maxOutputTokens: number | null }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith('https://api.meta.ai/')) return originalFetch(input, init);
    const headers = new Headers(init?.headers);
    let maxOutputTokens: number | null = null;
    if (url.endsWith('/v1/responses') && init?.body) {
      try {
        const text = typeof init.body === 'string'
          ? init.body
          : Buffer.from(init.body as Uint8Array).toString('utf8');
        const parsed = JSON.parse(text);
        maxOutputTokens = typeof parsed?.max_output_tokens === 'number' ? parsed.max_output_tokens : null;
      } catch { /* invalid bodies are tested at the proxy boundary */ }
    }
    upstreamRequests.push({
      url,
      method: init?.method || 'GET',
      authorization: headers.get('authorization'),
      maxOutputTokens,
    });
    if (url.endsWith('/v1/models')) {
      const responseBody = modelResponse;
      noteDelayedModelRequest?.();
      if (modelResponseDelay) await modelResponseDelay;
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    activeResponseRequests += 1;
    if (activeResponseRequests === META_CREDENTIAL_PROXY_LIMITS.maxConcurrentRequests) noteResponseConcurrency?.();
    try {
      if (responseDelay) {
        await Promise.race([
          responseDelay,
          new Promise<void>((resolve) => {
            const signal = init?.signal;
            if (!signal) return;
            if (signal.aborted) {
              noteUpstreamAbort?.();
              resolve();
              return;
            }
            signal.addEventListener('abort', () => {
              noteUpstreamAbort?.();
              resolve();
            }, { once: true });
          }),
        ]);
        if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      return new Response(responseBody, {
        status: responseStatus,
        headers: {
          'content-type': responseStatus === 200 ? 'text/event-stream' : 'application/json',
          ...(responseStatus === 429 ? { 'retry-after': '9999' } : {}),
        },
      });
    } finally {
      activeResponseRequests -= 1;
    }
  }) as typeof fetch;

  try {
    delete process.env.CORTEX_META_MODEL_API;
    const { invalidateAgentModelCatalog, getAgentModelCatalog } = await import('../lib/agent-models');
    const { POST: testMetaConnection } = await import('../app/api/meta-model-api/test/route');
    const { GET: getMetaModels } = await import('../app/api/meta-model-api/models/route');
    const { GET: getAgentModels } = await import('../app/api/agent-models/route');
    const { GET: getCouncilModels } = await import('../app/api/council/models/route');
    const { GET: getCouncilPreview, POST: runCouncil } = await import('../app/api/council/route');
    const routeHeaders = { ...trustedHeaders };
    const disabledTest = await testMetaConnection(new Request('http://127.0.0.1:3000/api/meta-model-api/test', {
      method: 'POST',
      headers: routeHeaders,
    }));
    assert.equal(disabledTest.status, 409);
    const disabledModels = await getMetaModels(new Request('http://127.0.0.1:3000/api/meta-model-api/models', {
      headers: routeHeaders,
    }));
    assert.equal(disabledModels.status, 409);
    invalidateAgentModelCatalog('meta');
    const disabledCatalog = await getAgentModelCatalog('meta');
    assert.equal(disabledCatalog.source, 'fallback');
    assert.match(disabledCatalog.error || '', /not been turned on/i);
    assert.equal(upstreamRequests.length, 0, 'feature-disabled routes/catalog must not spend Meta quota');
    process.env.CORTEX_META_MODEL_API = '1';
    invalidateAgentModelCatalog('meta');
    const trustedAgentCatalog = await getAgentModels(new Request(
      'http://127.0.0.1:3000/api/agent-models?provider=meta',
      { headers: routeHeaders },
    ));
    assert.equal(trustedAgentCatalog.status, 200);
    const trustedAgentPayload = await trustedAgentCatalog.json() as any;
    assert.deepEqual(
      trustedAgentPayload.models.map((model: any) => model.value),
      ['muse-spark-1.2'],
      JSON.stringify(trustedAgentPayload),
    );
    // Keep the proxy listener alive while the route-level rejection tests run,
    // so any accidental catalog access is observable on this same generation.
    const proxy = await ensureMetaCredentialProxy();
    const { POST: startNewSession } = await import('../app/api/session/new/route');
    const { POST: continueSession } = await import('../app/api/session/[slug]/[sessionId]/route');
    const { POST: compactSessionContext } = await import('../app/api/session/[slug]/[sessionId]/context/route');
    const { POST: runErrorFix } = await import('../app/api/error-fix/route');
    const { POST: prewarmRealtimeVoice } = await import('../app/api/voice/realtime/prewarm/route');
    const { POST: startRealtimeVoice } = await import('../app/api/voice/realtime/start/route');
    const { loadSettings, saveSettings } = await import('../lib/settings');

    const requestsBeforeForbiddenCatalog = upstreamRequests.length;
    const forbiddenAgentCatalog = await getAgentModels(new Request(
      'http://127.0.0.1:3000/api/agent-models?provider=meta',
    ));
    assert.equal(forbiddenAgentCatalog.status, 403);
    assert.equal((await forbiddenAgentCatalog.json() as any).code, 'meta_request_forbidden');
    assert.equal(upstreamRequests.length, requestsBeforeForbiddenCatalog, 'untrusted generic Meta catalog request spent quota');
    const forbiddenCouncilModels = await getCouncilModels(new Request(
      'http://127.0.0.1:3000/api/council/models',
    ));
    assert.equal(forbiddenCouncilModels.status, 403);
    assert.equal((await forbiddenCouncilModels.json() as any).code, 'council_request_forbidden');
    const forbiddenCouncilPreview = await getCouncilPreview(new Request(
      'http://127.0.0.1:3000/api/council',
    ));
    assert.equal(forbiddenCouncilPreview.status, 403);
    assert.equal((await forbiddenCouncilPreview.json() as any).code, 'council_request_forbidden');
    const forbiddenCouncilRun = await runCouncil(new Request(
      'http://127.0.0.1:3000/api/council',
      { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ query: 'spend quota' }) },
    ));
    assert.equal(forbiddenCouncilRun.status, 403);
    assert.equal((await forbiddenCouncilRun.json() as any).code, 'council_request_forbidden');
    const wrongCouncilContentType = await runCouncil(new Request(
      'http://127.0.0.1:3000/api/council',
      { method: 'POST', headers: routeHeaders, body: JSON.stringify({ query: 'spend quota' }) },
    ));
    assert.equal(wrongCouncilContentType.status, 415);
    assert.equal((await wrongCouncilContentType.json() as any).code, 'council_content_type_invalid');

    const newSessionForm = new FormData();
    newSessionForm.set('provider', 'meta');
    newSessionForm.set('message', 'untrusted new Meta chat');
    const forbiddenNewSession = await startNewSession(new Request(
      'http://127.0.0.1:3000/api/session/new',
      { method: 'POST', body: newSessionForm },
    ));
    assert.equal(forbiddenNewSession.status, 403);
    assert.equal((await forbiddenNewSession.json() as any).code, 'meta_request_forbidden');

    const forbiddenContinuation = await continueSession(new Request(
      'http://127.0.0.1:3000/api/session/fixture/fixture?provider=meta',
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ message: 'untrusted continued Meta chat' }),
      },
    ), { params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture' }) });
    assert.equal(forbiddenContinuation.status, 403);
    assert.equal((await forbiddenContinuation.json() as any).code, 'meta_request_forbidden');

    const forbiddenCompaction = await compactSessionContext(new Request(
      'http://127.0.0.1:3000/api/session/fixture/fixture/context?provider=meta',
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ focus: 'untrusted Meta compaction' }),
      },
    ), { params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture' }) });
    assert.equal(forbiddenCompaction.status, 403);
    assert.equal((await forbiddenCompaction.json() as any).code, 'meta_request_forbidden');

    const priorSettings = loadSettings();
    saveSettings({ ...priorSettings, defaultProvider: 'meta' });
    try {
      const forbiddenDefaultNewSession = await startNewSession(new Request(
        'http://127.0.0.1:3000/api/session/new',
        {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({ message: 'untrusted default-provider Meta chat' }),
        },
      ));
      assert.equal(forbiddenDefaultNewSession.status, 403);
      assert.equal((await forbiddenDefaultNewSession.json() as any).code, 'meta_request_forbidden');

      const forbiddenDefaultContinuation = await continueSession(new Request(
        'http://127.0.0.1:3000/api/session/fixture/fixture',
        {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({ message: 'untrusted default-provider Meta continuation' }),
        },
      ), { params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture' }) });
      assert.equal(forbiddenDefaultContinuation.status, 403);
      assert.equal((await forbiddenDefaultContinuation.json() as any).code, 'meta_request_forbidden');

      const forbiddenDefaultCompaction = await compactSessionContext(new Request(
        'http://127.0.0.1:3000/api/session/fixture/fixture/context',
        {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({ focus: 'untrusted default-provider Meta compaction' }),
        },
      ), { params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture' }) });
      assert.equal(forbiddenDefaultCompaction.status, 403);
      assert.equal((await forbiddenDefaultCompaction.json() as any).code, 'meta_request_forbidden');

      const forbiddenErrorFix = await runErrorFix(new Request(
        'http://127.0.0.1:3000/api/error-fix',
        {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({
            errorContext: { code: 'ENOENT', message: 'ENOENT: fixture file was not found', cwd: stateRoot },
          }),
        },
      ));
      assert.equal(forbiddenErrorFix.status, 403);
      assert.equal((await forbiddenErrorFix.json() as any).code, 'meta_request_forbidden');
    } finally {
      saveSettings(priorSettings);
    }

    const forbiddenVoicePrewarm = await prewarmRealtimeVoice(new Request(
      'http://127.0.0.1:3000/api/voice/realtime/prewarm',
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ provider: 'meta', cwd: stateRoot }),
      },
    ));
    assert.equal(forbiddenVoicePrewarm.status, 403);
    assert.equal((await forbiddenVoicePrewarm.json() as any).code, 'meta_request_forbidden');

    const forbiddenVoiceStart = await startRealtimeVoice(new Request(
      'http://127.0.0.1:3000/api/voice/realtime/start',
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ provider: 'meta', sessionId: 'fixture', cwd: stateRoot, sdp: 'v=0' }),
      },
    ));
    assert.equal(forbiddenVoiceStart.status, 403);
    assert.equal((await forbiddenVoiceStart.json() as any).code, 'meta_request_forbidden');
    assert.equal(
      upstreamRequests.length,
      requestsBeforeForbiddenCatalog,
      'untrusted Meta catalog, Council, session, repair, or voice request reached Meta',
    );
    const unauthorized = await originalFetch(`${proxy.origin}/v1/models`);
    assert.equal(unauthorized.status, 401);

    const unsupported = await originalFetch(`${proxy.origin}/v1/chat/completions`, {
      headers: { authorization: `Bearer ${proxy.capability}` },
    });
    assert.equal(unsupported.status, 404);

    const traversal = await originalFetch(`${proxy.origin}/v1/%2e%2e/models`, {
      headers: { authorization: `Bearer ${proxy.capability}` },
    });
    assert.equal(traversal.status, 404);

    const models = await originalFetch(`${proxy.origin}/v1/models`, {
      headers: { authorization: `Bearer ${proxy.capability}`, accept: 'application/json' },
    });
    assert.equal(models.status, 200);
    assert.deepEqual(await models.json(), { data: [{ id: 'muse-spark-1.2', display_name: 'Muse Spark 1.2' }] });

    const response = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'test' }),
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /response\.output_text\.delta/);

    responseStatus = 429;
    responseBody = JSON.stringify({
      error: 'hostile-upstream-error-canary',
      request: 'request-content-canary',
      authorization: 'meta-verifier-key-do-not-log',
    });
    const sanitizedUpstreamError = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'test' }),
    });
    assert.equal(sanitizedUpstreamError.status, 429);
    assert.equal(sanitizedUpstreamError.headers.get('retry-after'), '300');
    const sanitizedUpstreamBody = await sanitizedUpstreamError.text();
    assert.match(sanitizedUpstreamBody, /meta_rate_limited/);
    assert.doesNotMatch(sanitizedUpstreamBody, /hostile-upstream-error-canary|request-content-canary|meta-verifier-key/);
    responseStatus = 200;
    responseBody = 'event: response.output_text.delta\ndata: {"delta":"ok"}\n\n';

    const requestsBeforePolicyRejections = upstreamRequests.length;
    const invalidContentType = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'text/plain' },
      body: 'not-json',
    });
    assert.equal(invalidContentType.status, 415);
    assert.equal((await invalidContentType.json() as any).code, 'meta_proxy_content_type_invalid');
    const invalidJson = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: '',
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await invalidJson.json() as any).code, 'meta_proxy_json_invalid');
    const unsupportedModel = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'unreviewed-arbitrary-model', input: 'test' }),
    });
    assert.equal(unsupportedModel.status, 400);
    assert.equal((await unsupportedModel.json() as any).code, 'meta_model_unavailable');
    const invalidHost = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${proxy.capability}`,
        host: 'attacker.invalid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'test' }),
    });
    assert.equal(invalidHost.status, 400);
    assert.equal((await invalidHost.json() as any).code, 'meta_proxy_host_invalid');
    assert.equal(upstreamRequests.length, requestsBeforePolicyRejections, 'rejected proxy requests reached Meta');

    let releaseResponses!: () => void;
    responseDelay = new Promise<void>((resolve) => { releaseResponses = resolve; });
    const concurrentResponsesStarted = new Promise<void>((resolve) => { noteResponseConcurrency = resolve; });
    const heldResponses = Array.from({ length: META_CREDENTIAL_PROXY_LIMITS.maxConcurrentRequests }, (_, index) => (
      originalFetch(`${proxy.origin}/v1/responses`, {
        method: 'POST',
        headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'muse-spark-1.2', input: `held-${index}` }),
      })
    ));
    await concurrentResponsesStarted;
    const overConcurrency = await originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'over-limit' }),
    });
    assert.equal(overConcurrency.status, 429);
    assert.equal((await overConcurrency.json() as any).code, 'meta_proxy_concurrency_limited');
    assert.equal(overConcurrency.headers.get('retry-after'), '1');
    releaseResponses();
    assert((await Promise.all(heldResponses)).every((held) => held.status === 200));
    responseDelay = null;
    noteResponseConcurrency = null;

    // Rotating/deleting the key must abort existing upstream work and close
    // the old listener rather than waiting for a long Meta response timeout.
    let releaseRotatedResponse!: () => void;
    responseDelay = new Promise<void>((resolve) => { releaseRotatedResponse = resolve; });
    const upstreamAborted = new Promise<void>((resolve) => { noteUpstreamAbort = resolve; });
    // Only one response is needed here, so resolve the generic start signal on
    // the next request rather than waiting for max concurrency.
    noteResponseConcurrency = null;
    const requestsBeforeRotation = activeResponseRequests;
    const rotatingRequest = originalFetch(`${proxy.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${proxy.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'rotate-during-request' }),
    });
    while (activeResponseRequests === requestsBeforeRotation) await new Promise((resolve) => setTimeout(resolve, 1));
    const resetWhileActive = resetMetaCredentialProxy();
    await upstreamAborted;
    await resetWhileActive;
    const rotatedResponse = await rotatingRequest;
    assert.equal(rotatedResponse.status, 502);
    releaseRotatedResponse();
    responseDelay = null;
    noteUpstreamAbort = null;
    const afterActiveReset = await ensureMetaCredentialProxy();
    assert.notEqual(afterActiveReset.capability, proxy.capability);

    const { probeMetaModelApi } = await import('../lib/meta-model-api/client');
    modelResponse = {
      data: [
        { id: 'future-unknown-model', display_name: 'Unknown' },
        { id: 'muse-spark-1.2', display_name: 'Muse Spark 1.2' },
      ],
    };
    assert.deepEqual((await probeMetaModelApi()).models.map((model) => model.id), ['muse-spark-1.2']);
    modelResponse = { data: [{ id: 'future-unknown-model', display_name: 'Unknown' }] };
    await assert.rejects(probeMetaModelApi(), (error: any) => error?.code === 'meta_no_models');

    // Rotating an account while an old catalog request is in flight must not
    // let that late response become the next caller's cache entry.
    invalidateAgentModelCatalog('meta');
    modelResponse = { data: [{ id: 'muse-spark-1.1', display_name: 'Muse Spark 1.1' }] };
    let releaseOldCatalog!: () => void;
    modelResponseDelay = new Promise<void>((resolve) => { releaseOldCatalog = resolve; });
    const oldRequestStarted = new Promise<void>((resolve) => { noteDelayedModelRequest = resolve; });
    const oldCatalogRequest = getAgentModelCatalog('meta');
    await oldRequestStarted;
    invalidateAgentModelCatalog('meta');
    noteDelayedModelRequest = null;
    modelResponseDelay = null;
    modelResponse = { data: [{ id: 'muse-spark-1.2-contributor', display_name: 'Muse Spark 1.2 Contributor' }] };
    const rotatedCatalog = await getAgentModelCatalog('meta');
    assert.deepEqual(rotatedCatalog.models.map((model) => model.value), ['muse-spark-1.2-contributor']);
    releaseOldCatalog();
    await oldCatalogRequest;
    const requestsBeforeCachedRead = upstreamRequests.length;
    assert.deepEqual((await getAgentModelCatalog('meta')).models.map((model) => model.value), ['muse-spark-1.2-contributor']);
    assert.equal(upstreamRequests.length, requestsBeforeCachedRead, 'late old-account catalog repopulated the cache');

    assert(upstreamRequests.some((request) => request.url === 'https://api.meta.ai/v1/models' && request.method === 'GET'));
    assert(upstreamRequests.some((request) => request.url === 'https://api.meta.ai/v1/responses' && request.method === 'POST'));
    assert(upstreamRequests.filter((request) => request.url.endsWith('/v1/models')).length >= 5);
    assert(upstreamRequests.every((request) => request.authorization === 'Bearer meta-verifier-key-do-not-log'));
    assert.doesNotMatch(JSON.stringify(upstreamRequests), /CORTEX_META_PROXY_TOKEN/);

    await resetMetaCredentialProxy();
    const racedStart = ensureMetaCredentialProxy();
    const resetDuringStart = resetMetaCredentialProxy();
    await resetDuringStart;
    await assert.rejects(racedStart, (error: any) => error?.code === 'meta_proxy_reset');
    const replacement = await ensureMetaCredentialProxy();
    assert.notEqual(replacement.capability, proxy.capability, 'proxy reset must rotate the capability');

    await resetMetaCredentialProxy();
    process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT = '2';
    process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS = '64';
    const budgeted = await ensureMetaCredentialProxy();
    assert.deepEqual(budgeted.liveTestBudget(), { generationLimit: 2, maxOutputTokens: 64, generationCount: 0 });
    const beforeBudgetedRequests = upstreamRequests.length;
    for (let index = 0; index < 2; index += 1) {
      const response = await originalFetch(`${budgeted.origin}/v1/responses`, {
        method: 'POST',
        headers: { authorization: `Bearer ${budgeted.capability}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'muse-spark-1.2', input: `budgeted-${index}`, max_output_tokens: 999 }),
      });
      assert.equal(response.status, 200);
    }
    const exhausted = await originalFetch(`${budgeted.origin}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${budgeted.capability}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'muse-spark-1.2', input: 'must-not-reach-upstream' }),
    });
    assert.equal(exhausted.status, 429);
    assert.equal((await exhausted.json() as any).code, 'meta_live_test_generation_budget_exceeded');
    assert.deepEqual(budgeted.liveTestBudget(), { generationLimit: 2, maxOutputTokens: 64, generationCount: 2 });
    const budgetedUpstream = upstreamRequests.slice(beforeBudgetedRequests);
    assert.equal(budgetedUpstream.length, 2, 'exhausted Meta live-test budget reached upstream');
    assert(budgetedUpstream.every((request) => request.maxOutputTokens === 64), 'Meta live-test output ceiling was not injected');
    await resetMetaCredentialProxy();
    delete process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT;
    delete process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS;
  } finally {
    globalThis.fetch = originalFetch;
    await resetMetaCredentialProxy();
  }

  deleteStoredMetaApiKey();
  assert.deepEqual(metaModelApiCredentialStatus(), { configured: false, source: 'none' });
  assert.equal(fs.existsSync(META_MODEL_API_CONFIG_FILE), false);
  console.log('Meta Model API credential proxy verification passed.');
} finally {
  if (priorProjectRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = priorProjectRoot;
  if (priorFeatureFlag === undefined) delete process.env.CORTEX_META_MODEL_API;
  else process.env.CORTEX_META_MODEL_API = priorFeatureFlag;
  if (priorLiveGenerationLimit === undefined) delete process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT;
  else process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT = priorLiveGenerationLimit;
  if (priorLiveOutputLimit === undefined) delete process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS;
  else process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS = priorLiveOutputLimit;
  for (const [key, value] of Object.entries(previousSecrets)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
