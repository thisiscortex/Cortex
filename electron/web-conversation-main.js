const { randomBytes, randomUUID, timingSafeEqual } = require('crypto');

const GEMINI_ORIGIN = 'https://gemini.google.com';
const GEMINI_BOOTSTRAP_URL = `${GEMINI_ORIGIN}/app`;
const GEMINI_BATCH_URL = `${GEMINI_ORIGIN}/_/BardChatUi/data/batchexecute`;
const GEMINI_SEND_PATH = '/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate';
// Gemini's web client currently selects the default Flash model with this
// stable id. Keep it as a fallback; the account's bootstrap may provide a
// newer model id in the future.
const GROK_ORIGIN = 'https://grok.com';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_GROK_RESPONSE_IDS = 5_000;
const MAX_PARSED_NODES = 20_000;
const MAX_LIST_ITEMS = 5_000;
const MAX_GEMINI_TURNS = 10_000;
const GROK_LOAD_BATCH_SIZE = 50;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_GEMINI_SEND_BODY_BYTES = 512 * 1024;
const SEND_REQUEST_TIMEOUT_MS = 120_000;
const GROK_SESSION_COOKIE_NAMES = new Set(['sso', 'sso-rw']);
// Current Gemini's default web model (the value seen in the live Cortex page
// and used when no model selector is supplied by the bootstrap response).
const DEFAULT_GEMINI_MODEL_ID = 'fbb127bbb056c959';

function createWebConversationController({ electronSession, browserFetch, partition, grokTransport = null }) {
  if (!electronSession || typeof electronSession.fromPartition !== 'function') {
    throw new Error('Electron session API is required for web conversation history.');
  }

  let geminiRequestId = 100_000 + Math.floor(Math.random() * 900_000);
  // This UUID is stable for the lifetime of the desktop bridge. Gemini sends
  // it in slot 16 of the model-selector header, separately from the
  // per-request UUID carried by the StreamGenerate payload.
  const geminiSessionUuid = randomUUID().toUpperCase();
  const activeSends = new Set();

  function browserSession() {
    return electronSession.fromPartition(partition);
  }

  async function grokSessionPresent() {
    const ses = browserSession();
    if (!ses?.cookies?.get) return null;
    try {
      const cookies = await ses.cookies.get({ domain: '.grok.com' });
      return cookies.some((cookie) => GROK_SESSION_COOKIE_NAMES.has(String(cookie?.name || '')));
    } catch {
      return null;
    }
  }

  async function handle(input) {
    const source = String(input?.source || '');
    const operation = String(input?.operation || '');
    const params = input?.params && typeof input.params === 'object' ? input.params : {};

    if (source !== 'gemini' && source !== 'grok-web') {
      throw webError('Unsupported web conversation source.', 400, 'WEB_HISTORY_INVALID_REQUEST');
    }
    if (
      source === 'gemini'
      && operation !== 'list'
      && operation !== 'read'
      && operation !== 'send'
    ) {
      throw webError('Unsupported web conversation operation.', 400, 'WEB_HISTORY_INVALID_REQUEST');
    }
    if (
      source === 'grok-web'
      && operation !== 'list'
      && operation !== 'read'
      && operation !== 'send'
      && operation !== 'auth-status'
      && operation !== 'warm'
      && operation !== 'reconnect'
    ) {
      throw webError('Unsupported web conversation operation.', 400, 'WEB_HISTORY_INVALID_REQUEST');
    }

    if (source === 'gemini') {
      if (operation === 'list') return listGemini(params);
      if (operation === 'read') return readGemini(params);
      return withSendLock(source, params, () => sendGemini(params));
    }
    if (operation === 'auth-status') return grokSessionPresent();
    if (operation === 'warm') {
      await grokTransport?.warm?.();
      return { ok: true };
    }
    if (operation === 'reconnect') {
      await grokTransport?.reconnect?.();
      return { ok: true };
    }
    if (operation === 'list') return listGrok(params);
    if (operation === 'read') return readGrok(params);
    return withSendLock(source, params, () => sendGrok(params));
  }

  async function withSendLock(source, params, send) {
    const id = conversationId(params.id);
    const key = `${source}:${id}`;
    if (activeSends.has(key)) {
      throw webError(
        'A message is already being sent to this conversation.',
        409,
        'WEB_CONVERSATION_SEND_IN_PROGRESS',
      );
    }
    activeSends.add(key);
    try {
      return await send();
    } finally {
      activeSends.delete(key);
    }
  }

  async function listGemini(params) {
    const limit = boundedInteger(params.limit, 50, 1, 100);
    const bootstrap = await geminiBootstrap();
    const [pinned, recent] = await Promise.all([
      geminiBatch(bootstrap, 'MaZiqc', [limit, null, [1, null, 1]]),
      geminiBatch(bootstrap, 'MaZiqc', [limit, null, [0, null, 1]]),
    ]);
    return {
      transport: 'gemini-normalized-v1',
      conversations: extractGeminiConversations([pinned, recent]),
    };
  }

  async function readGemini(params) {
    const id = conversationId(params.id);
    const limit = boundedInteger(params.limit, 100, 1, 500);
    const bootstrap = await geminiBootstrap();
    return {
      transport: 'gemini-normalized-v1',
      turns: extractGeminiTurns(
        await geminiBatch(bootstrap, 'hNvQHb', [id, limit, null, 1, [1], [4], null, 1]),
      ),
    };
  }

  async function sendGemini(params) {
    const id = conversationId(params.id);
    const message = messageText(params.message);
    const before = await readGemini({ id, limit: 500 });
    const parent = before.turns[0] || {};
    const bootstrap = await geminiBootstrap();
    const request = buildGeminiSendRequest({
      bootstrap,
      conversationId: id,
      parentTurnId: parent.turnId,
      parentChoiceId: parent.responseId,
      message,
      requestId: nextGeminiRequestId(),
      sessionUuid: geminiSessionUuid,
    });
    await sendGeminiRequest(request);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (attempt) await delay(attempt * 300);
      const latest = await readGemini({ id, limit: 500 });
      const newest = latest.turns[0];
      const hasNewTurn = latest.turns.length > before.turns.length
        || (!!newest?.responseId && newest.responseId !== before.turns[0]?.responseId);
      if (
        hasNewTurn
        && newest?.userText?.trim() === sanitizeProviderText(message).trim()
        && (!!newest?.assistantText?.trim() || !!newest?.thinking?.trim())
      ) return latest;
    }

    throw webError(
      'Gemini finished the request, but Cortex could not confirm the new assistant reply. Refresh before retrying to avoid a duplicate message.',
      502,
      'WEB_CONVERSATION_SEND_NOT_CONFIRMED',
    );
  }

  async function sendGeminiRequest(request) {
    const response = await fetchText(browserSession(), request.url, {
      method: 'POST',
      timeoutMs: SEND_REQUEST_TIMEOUT_MS,
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Origin: GEMINI_ORIGIN,
        Referer: `${GEMINI_ORIGIN}/`,
        'X-Same-Domain': '1',
        'x-goog-ext-525001261-jspb': '[1,null,null,null,null,null,null,0,[4,5,6,8]]',
        'x-goog-ext-73010989-jspb': '[0]',
        // StreamGenerate validates a per-request UUID in both this header and
        // the sparse f.req payload.  buildGeminiSendRequest supplies the
        // generated header values while retaining the static defaults above
        // for callers/tests that construct an older request object.
        ...(request.headers || {}),
      },
      body: request.body,
    });
    if (response.status === 429) throw rateLimitError('Gemini', response);
    if (response.status === 401 || response.status === 403) {
      throw webError(
        'Gemini login expired. Open gemini.google.com in Cortex Browser, sign in, then retry.',
        401,
        'GEMINI_WEB_LOGIN_REQUIRED',
        'https://gemini.google.com/app',
      );
    }
    if (response.status >= 500) throw upstreamError('Gemini', response.status);
    if (!response.ok) {
      const detail = geminiErrorDetail(response.body);
      throw webError(
        `Gemini conversation request failed (${response.status})${detail ? `: ${detail}` : '.'}`,
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }
    // Some Gemini edge responses carry an application error in a successful
    // HTTP envelope. Treat the known invalid-body response as a protocol error
    // instead of polling history and reporting a misleading confirmation
    // timeout.
    const detail = geminiErrorDetail(response.body);
    if (detail) {
      throw webError(`Gemini conversation request failed: ${detail}`, 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
    }
  }

  async function geminiBootstrap() {
    const response = await fetchText(browserSession(), GEMINI_BOOTSTRAP_URL, {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        Referer: `${GEMINI_ORIGIN}/`,
      },
    });
    const body = response.body;

    if (response.status === 429) throw rateLimitError('Gemini', response);
    if (isGeminiHistoryUnavailable(body) && (response.status === 403 || !bootstrapValue(body, 'SNlM0e'))) {
      throw webError(
        geminiHistoryUnavailableMessage(body),
        403,
        'GEMINI_WEB_HISTORY_UNAVAILABLE',
      );
    }
    const loginRedirect = response.headers.location || '';
    if (
      response.status === 401
      || response.status === 403
      || response.finalUrl.includes('accounts.google.com')
      || /accounts\.google\.com|\/signin|\/login/i.test(loginRedirect)
    ) {
      throw webError(
        'Gemini is not logged in. Open gemini.google.com in Cortex Browser, sign in, then retry.',
        401,
        'GEMINI_WEB_LOGIN_REQUIRED',
        'https://gemini.google.com/app',
      );
    }
    if (response.status >= 500) throw upstreamError('Gemini', response.status);
    if (!response.ok) {
      throw webError(
        `Gemini history bootstrap failed (${response.status}).`,
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }

    const accessToken = bootstrapValue(body, 'SNlM0e');
    if (!accessToken) {
      throw webError(
        'Gemini is not logged in. Open gemini.google.com in Cortex Browser, sign in, then retry.',
        401,
        'GEMINI_WEB_LOGIN_REQUIRED',
        'https://gemini.google.com/app',
      );
    }

    return {
      accessToken,
      buildLabel: bootstrapValue(body, 'cfb2h'),
      sessionId: bootstrapValue(body, 'FdrFJe'),
      language: bootstrapValue(body, 'TuX5cc') || 'en',
    };
  }

  async function geminiBatch(bootstrap, rpcId, payload) {
    const url = new URL(GEMINI_BATCH_URL);
    url.searchParams.set('rpcids', rpcId);
    url.searchParams.set('hl', bootstrap.language);
    url.searchParams.set('_reqid', String(nextGeminiRequestId()));
    url.searchParams.set('rt', 'c');
    url.searchParams.set('source-path', '/app');
    if (bootstrap.buildLabel) url.searchParams.set('bl', bootstrap.buildLabel);
    if (bootstrap.sessionId) url.searchParams.set('f.sid', bootstrap.sessionId);
    const form = new URLSearchParams();
    form.set('at', bootstrap.accessToken);
    form.set('f.req', JSON.stringify([[[rpcId, JSON.stringify(payload), null, 'generic']]]));
    const response = await fetchText(browserSession(), url.toString(), {
      method: 'POST',
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Origin: GEMINI_ORIGIN,
        Referer: `${GEMINI_ORIGIN}/app`,
        'X-Same-Domain': '1',
        'x-goog-ext-525001261-jspb': '[1,null,null,null,null,null,null,null,[4]]',
        'x-goog-ext-73010989-jspb': '[0]',
      },
      body: form.toString(),
    });
    if (response.status === 429) throw rateLimitError('Gemini', response);
    if (response.status === 403 && isGeminiHistoryUnavailable(response.body)) {
      throw webError(
        geminiHistoryUnavailableMessage(response.body),
        403,
        'GEMINI_WEB_HISTORY_UNAVAILABLE',
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw webError(
        'Gemini login expired. Open gemini.google.com in Cortex Browser, sign in, then retry.',
        401,
        'GEMINI_WEB_LOGIN_REQUIRED',
        'https://gemini.google.com/app',
      );
    }
    if (response.status >= 500) throw upstreamError('Gemini', response.status);
    if (!response.ok) {
      throw webError(
        `Gemini history request failed (${response.status}).`,
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }
    return response.body;
  }

  function nextGeminiRequestId() {
    const requestId = geminiRequestId;
    geminiRequestId += 100_000;
    return requestId;
  }

  async function listGrok(params) {
    const limit = boundedInteger(params.limit, 50, 1, 100);
    const response = await grokJson(`/rest/app-chat/conversations?limit=${limit}`);
    if (!Array.isArray(response?.conversations)) {
      throw webError('Grok conversation-list response changed shape.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
    }
    if (response.conversations.length > MAX_LIST_ITEMS) {
      throw webError('Grok conversation history response is too large.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
    }
    return {
      transport: 'grok-normalized-v1',
      conversations: response.conversations
        .filter((conversation) => typeof conversation?.conversationId === 'string' && conversation.conversationId)
        .map((conversation) => ({
          id: conversation.conversationId,
          name: typeof conversation.title === 'string' ? sanitizeProviderText(conversation.title) : '',
          createTime: scalarTime(conversation.createTime),
          modifyTime: scalarTime(conversation.modifyTime),
        })),
    };
  }

  async function readGrok(params) {
    const id = conversationId(params.id);
    const nodes = await grokJson(
      `/rest/app-chat/conversations/${encodeURIComponent(id)}/response-node?includeThreads=true`,
    );
    const graph = grokResponseGraph(nodes);
    const ids = graph.allIds;
    const responses = [];
    for (let offset = 0; offset < ids.length; offset += GROK_LOAD_BATCH_SIZE) {
      const batch = await grokJson(
        `/rest/app-chat/conversations/${encodeURIComponent(id)}/load-responses`,
        {
          method: 'POST',
          body: JSON.stringify({ responseIds: ids.slice(offset, offset + GROK_LOAD_BATCH_SIZE) }),
        },
      );
      if (!Array.isArray(batch?.responses)) {
        throw webError('Grok conversation response changed shape.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
      }
      for (const response of batch.responses) {
        if (!response || typeof response !== 'object') continue;
        const visible = sanitizeGrokMarkup(grokVisibleText(response.message));
        const text = sanitizeProviderText(visible.text);
        responses.push({
          responseId: typeof response.responseId === 'string' ? response.responseId : '',
          sender: response.sender === 'human' || response.sender === 'user'
            ? 'human'
            : response.sender === 'assistant' || response.sender === 'grok'
              ? 'assistant'
              : 'unknown',
          text,
          createTime: scalarTime(response.createTime),
          unsupported: response.partial === true
            || visible.unsupported
            || grokHasUnsupportedContent(response)
            || (!text && response.message != null),
        });
      }
    }
    const selection = selectGrokActivePath(graph, responses);
    const activeIds = new Set(selection.responseIds);
    return {
      transport: 'grok-normalized-v1',
      responseIds: selection.responseIds,
      responses: responses.filter((response) => activeIds.has(response.responseId)),
      alternateBranches: selection.alternateBranches,
    };
  }

  async function sendGrok(params) {
    const id = conversationId(params.id);
    const message = messageText(params.message);
    const before = await readGrok({ id });
    const parentResponseId = before.responseIds[before.responseIds.length - 1];
    if (!parentResponseId) {
      throw webError(
        'Grok could not identify the active end of this conversation.',
        409,
        'WEB_CONVERSATION_SEND_NOT_CONFIRMED',
      );
    }

    await grokRequest(
      `/rest/app-chat/conversations/${encodeURIComponent(id)}/responses`,
      {
        method: 'POST',
        timeoutMs: SEND_REQUEST_TIMEOUT_MS,
        body: JSON.stringify({
          message,
          parentResponseId,
          modelName: '',
          modeId: 'fast',
          parentQuotedText: null,
          systemPromptName: '',
          disableSearch: false,
          imageAttachments: [],
          fileAttachments: [],
          returnImageBytes: false,
          returnRawGrokInXaiRequest: false,
          enableImageGeneration: true,
          // The write endpoint rejects the read-only defaults as an anti-bot
          // request. Match Grok Web's text composer options.
          enableImageStreaming: true,
          imageGenerationCount: 1,
          forceConcise: false,
          enableSideBySide: true,
          forceSideBySide: false,
          sendFinalMetadata: true,
          deepsearchPreset: '',
          isReasoning: false,
          disableTextFollowUps: false,
          followUpType: '',
          disableMemory: false,
          skipResponseCache: false,
          skipCancelCurrentInflightRequests: false,
          isAsyncChat: false,
          isRegenRequest: false,
          disablePersonalization: false,
          collectionIds: [],
          connectorIds: [],
          disabledConnectorIds: [],
          metadata: {},
          deviceEnvInfo: {},
        }),
      },
    );

    const beforeIds = new Set(before.responseIds);
    let latest = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (attempt) await delay(attempt * 250);
      latest = await readGrok({ id });
      const appended = latest.responses.filter((response) => !beforeIds.has(response.responseId));
      const userIndex = appended.findIndex((response) =>
        response.sender === 'human' && response.text.trim() === sanitizeProviderText(message).trim(),
      );
      const hasAssistant = userIndex >= 0 && appended.slice(userIndex + 1).some((response) =>
        response.sender === 'assistant' && !!response.text.trim(),
      );
      if (hasAssistant) return latest;
    }

    throw webError(
      'Grok finished the request, but Cortex could not confirm the new assistant reply. Refresh before retrying to avoid a duplicate message.',
      502,
      'WEB_CONVERSATION_SEND_NOT_CONFIRMED',
    );
  }

  async function grokJson(apiPath, init = {}) {
    const response = await grokRequest(apiPath, init);
    try {
      return JSON.parse(response.body);
    } catch {
      throw webError('Grok returned an unexpected conversation response.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
    }
  }

  async function grokRequest(apiPath, init = {}) {
    const session = browserSession();
    const url = `${GROK_ORIGIN}${apiPath}`;
    const request = {
      method: init.method || 'GET',
      headers: {
        Accept: 'application/json',
        Origin: GROK_ORIGIN,
        Referer: `${GROK_ORIGIN}/`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body,
      timeoutMs: init.timeoutMs,
    };
    const response = typeof browserFetch === 'function'
      ? await browserFetch(url, request)
      : await fetchText(session, url, request);
    const contentType = response.headers['content-type'] || '';
    const redirectLocation = response.headers.location || '';
    const providerBody = typeof response.body === 'string' ? response.body : '';
    if (response.status === 429) throw rateLimitError('Grok.com', response);
    if (isGrokAntibotResponse(response)) {
      throw webError(
        'Grok temporarily rejected the private chat request with anti-bot protection. Refresh Grok in Cortex Browser and retry later.',
        503,
        'GROK_WEB_ANTIBOT',
        'https://grok.com/',
      );
    }
    const signedOut = response.status === 401
      || response.finalUrl.includes('/sign-in')
      || /\/sign-in|\/login/i.test(redirectLocation)
      || isGrokLoginBody(providerBody, contentType)
      || (response.status === 403 && (await grokSessionPresent()) === false);
    if (signedOut) {
      throw webError(
        'Your Grok session has expired. Sign in to grok.com in Cortex Browser, then retry.',
        401,
        'GROK_WEB_LOGIN_REQUIRED',
        'https://grok.com/',
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw webError(
        'Cortex could not reach your Grok session. Retrying usually resolves it.',
        503,
        'GROK_WEB_NOT_READY',
      );
    }
    if (response.status >= 500) throw upstreamError('Grok.com', response.status);
    if (!response.ok) {
      throw webError(
        `Grok conversation request failed (${response.status}).`,
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }
    return response;
  }

  return { handle };
}

async function fetchText(session, url, init) {
  const controller = new AbortController();
  const timeoutMs = Number.isFinite(init?.timeoutMs)
    ? Math.max(1_000, Math.min(SEND_REQUEST_TIMEOUT_MS, Math.round(init.timeoutMs)))
    : REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await session.fetch(url, {
      ...init,
      credentials: 'include',
      // Private-history reads never need a cross-origin redirect. Handling it
      // as an auth/protocol response keeps bootstrap/query material on the
      // fixed provider request instead of following an arbitrary Location.
      redirect: 'manual',
      signal: controller.signal,
    });
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
      throw webError('Web conversation history response is too large.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
    }
    const bytes = await readBoundedResponse(response);
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || url,
      headers: Object.fromEntries(response.headers.entries()),
      body: bytes.toString('utf8'),
    };
  } catch (error) {
    if (error?.code) throw error;
    if (error?.name === 'AbortError') {
      throw webError(
        timeoutMs > REQUEST_TIMEOUT_MS
          ? 'Web conversation send timed out. Refresh before retrying; the provider may still have accepted it.'
          : 'Web conversation history request timed out.',
        504,
        timeoutMs > REQUEST_TIMEOUT_MS ? 'WEB_CONVERSATION_SEND_TIMEOUT' : 'WEB_HISTORY_TIMEOUT',
      );
    }
    throw webError('Could not reach the web conversation service.', 502, 'WEB_HISTORY_NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedResponse(response) {
  if (!response.body || typeof response.body.getReader !== 'function') return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw webError('Web conversation history response is too large.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function collectResponseIds(value) {
  const found = [];
  const seenObjects = new Set();
  const seenIds = new Set();
  let parsedNodes = 0;
  const visit = (node, depth) => {
    if (!node || depth > 12) return;
    if (typeof node !== 'object') return;
    if (seenObjects.has(node)) return;
    seenObjects.add(node);
    parsedNodes += 1;
    if (parsedNodes > MAX_PARSED_NODES) {
      throw webError('Grok conversation history response is too complex.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
    }
    const id = node.responseId;
    if (typeof id === 'string' && id && !seenIds.has(id)) {
      if (found.length >= MAX_GROK_RESPONSE_IDS) {
        throw webError('Grok conversation has too many responses.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
      }
      seenIds.add(id);
      found.push(id);
    }
    for (const child of Array.isArray(node) ? node : Object.values(node)) visit(child, depth + 1);
  };
  visit(value, 0);
  return found;
}

function grokResponseGraph(value) {
  const rawNodes = value?.responseNodes;
  if (!Array.isArray(rawNodes)) {
    throw webError('Grok response-node payload changed shape.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }
  if (rawNodes.length > MAX_PARSED_NODES) {
    throw webError('Grok conversation history response is too complex.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
  }

  const nodes = [];
  const byId = new Map();
  let hasEdges = false;
  for (const raw of rawNodes) {
    if (!raw || typeof raw !== 'object') continue;
    const responseId = typeof raw.responseId === 'string' ? raw.responseId : '';
    if (!responseId || byId.has(responseId)) continue;
    if (nodes.length >= MAX_GROK_RESPONSE_IDS) {
      throw webError('Grok conversation has too many responses.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
    }
    const parentResponseId = typeof raw.parentResponseId === 'string' ? raw.parentResponseId : '';
    const childResponseIds = Array.isArray(raw.childResponseIds)
      ? raw.childResponseIds.filter((id) => typeof id === 'string' && id)
      : [];
    const active = raw.active === true
      || raw.isActive === true
      || raw.selected === true
      || raw.isSelected === true
      || raw.current === true
      || raw.isCurrent === true;
    const node = { responseId, parentResponseId, childResponseIds, active, index: nodes.length };
    nodes.push(node);
    byId.set(responseId, node);
    hasEdges ||= !!parentResponseId || childResponseIds.length > 0;
  }
  if (rawNodes.length && !nodes.length) {
    throw webError('Grok response-node payload contained no valid response IDs.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }

  // Some payloads provide only child links. Reconstruct a parent link when it
  // is unambiguous so branch selection never has to flatten sibling answers.
  for (const node of nodes) {
    for (const childId of node.childResponseIds) {
      const child = byId.get(childId);
      if (child && !child.parentResponseId) child.parentResponseId = node.responseId;
    }
  }
  const explicitResponseId = [
    value?.currentResponseId,
    value?.activeResponseId,
    value?.selectedResponseId,
    value?.latestResponseId,
  ].find((id) => typeof id === 'string' && byId.has(id)) || '';
  return {
    nodes,
    byId,
    allIds: nodes.map((node) => node.responseId),
    explicitResponseId,
    hasEdges,
  };
}

function selectGrokActivePath(graph, responses) {
  if (!graph.nodes.length) return { responseIds: [], alternateBranches: false };
  if (!graph.hasEdges) {
    return { responseIds: graph.allIds, alternateBranches: false };
  }

  const children = new Map(graph.nodes.map((node) => [node.responseId, []]));
  for (const node of graph.nodes) {
    if (node.parentResponseId && children.has(node.parentResponseId)) {
      children.get(node.parentResponseId).push(node.responseId);
    }
    for (const childId of node.childResponseIds) {
      if (graph.byId.has(childId) && !children.get(node.responseId).includes(childId)) {
        children.get(node.responseId).push(childId);
      }
    }
  }
  const leaves = graph.nodes.filter((node) => (children.get(node.responseId) || []).length === 0);
  const flagged = graph.nodes.filter((node) => node.active);
  const timeById = new Map(responses.map((response) => [
    response.responseId,
    Date.parse(String(response.createTime || '')),
  ]));
  const byNewest = (left, right) => {
    const leftTime = timeById.get(left.responseId);
    const rightTime = timeById.get(right.responseId);
    if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
      return leftTime - rightTime;
    }
    return left.index - right.index;
  };
  const activeLeaf = graph.byId.get(graph.explicitResponseId)
    || flagged.sort(byNewest).at(-1)
    || leaves.sort(byNewest).at(-1);
  if (!activeLeaf) {
    throw webError('Grok response tree has no active branch.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }

  const responseIds = [];
  const seen = new Set();
  let current = activeLeaf;
  while (current) {
    if (seen.has(current.responseId)) {
      throw webError('Grok response tree contains a cycle.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
    }
    seen.add(current.responseId);
    responseIds.push(current.responseId);
    current = current.parentResponseId ? graph.byId.get(current.parentResponseId) : null;
  }
  responseIds.reverse();
  const loaded = new Set(responses.map((response) => response.responseId));
  if (responseIds.some((id) => !loaded.has(id))) {
    throw webError('Grok active response branch was incomplete.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }
  return { responseIds, alternateBranches: leaves.length > 1 };
}

function extractGeminiConversations(bodies) {
  const conversations = [];
  const seen = new Set();
  let recognized = false;
  for (const text of bodies) {
    for (const envelope of parseGoogleResponse(text)) {
      const body = parseEmbeddedGoogleBody(envelope);
      const chats = nestedArray(body, [2]);
      if (!Array.isArray(chats)) continue;
      if (chats.length > MAX_LIST_ITEMS) {
        throw webError('Gemini conversation history response is too large.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
      }
      recognized = true;
      for (const chat of chats) {
        if (!Array.isArray(chat)) continue;
        const id = nestedString(chat, [0]);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const timestamp = nestedArray(chat, [5]);
        conversations.push({
          id,
          name: sanitizeProviderText(nestedString(chat, [1])),
          pinned: Boolean(nestedArray(chat, [2])),
          timestamp: Array.isArray(timestamp)
            ? [finiteNumber(timestamp[0]), finiteNumber(timestamp[1])]
            : null,
        });
      }
    }
  }
  if (!recognized) {
    throw webError('Gemini conversation-list response changed shape.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }
  return conversations;
}

function extractGeminiTurns(text) {
  for (const envelope of parseGoogleResponse(text)) {
    const body = parseEmbeddedGoogleBody(envelope);
    const turns = nestedArray(body, [0]);
    if (!Array.isArray(turns)) continue;
    if (turns.length > MAX_GEMINI_TURNS) {
      throw webError('Gemini conversation has too many turns.', 413, 'WEB_HISTORY_RESPONSE_TOO_LARGE');
    }
    return turns.filter(Array.isArray).map((turn) => {
      const candidates = nestedArray(turn, [3, 0]);
      const candidate = Array.isArray(candidates)
        ? candidates.find((entry) => Array.isArray(entry) && nestedString(entry, [0]))
        : null;
      const primaryText = Array.isArray(candidate) ? nestedString(candidate, [1, 0]) : '';
      const assistantText = /^http:\/\/googleusercontent\.com\/card_content\/\d+/.test(primaryText)
        ? nestedString(candidate, [22, 0]) || primaryText
        : primaryText;
      const thinking = Array.isArray(candidate) ? nestedString(candidate, [37, 0, 0]) : '';
      return {
        turnId: sanitizeSafeIdentifier(nestedString(turn, [0, 1])),
        responseId: Array.isArray(candidate) ? sanitizeSafeIdentifier(nestedString(candidate, [0])) : '',
        userText: sanitizeProviderText(nestedString(turn, [2, 0, 0])),
        assistantText: sanitizeProviderText(
          assistantText.replace(/http:\/\/googleusercontent\.com\/\w+\/\d+\n*/g, ''),
        ),
        thinking: sanitizeProviderText(thinking),
        unsupported: Array.isArray(candidate)
          && (
            containsPotentialAsset(candidate)
            || (!assistantText && !thinking && candidate.some((entry) => entry != null))
          ),
      };
    });
  }
  throw webError('Gemini conversation response changed shape.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
}

function parseGoogleResponse(text) {
  if (typeof text !== 'string') {
    throw webError('Gemini returned a non-text response.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
  }
  let content = text.startsWith(")]}'") ? text.slice(4) : text;
  content = content.trimStart();
  const framed = [];
  let offset = 0;
  while (offset < content.length) {
    while (/\s/.test(content[offset] || '')) offset += 1;
    const marker = /^(\d+)\n/.exec(content.slice(offset));
    if (!marker) break;
    const length = Number(marker[1]);
    const start = offset + marker[1].length;
    if (start + length > content.length) break;
    const chunk = content.slice(start, start + length).trim();
    offset = start + length;
    if (!chunk) continue;
    try {
      const parsed = JSON.parse(chunk);
      if (Array.isArray(parsed)) framed.push(...parsed);
      else framed.push(parsed);
    } catch {
      framed.length = 0;
      break;
    }
  }
  if (framed.length) return framed;
  const stripped = content.trim();
  try {
    const parsed = JSON.parse(stripped);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const lines = [];
    for (const line of stripped.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (Array.isArray(parsed)) lines.push(...parsed);
        else lines.push(parsed);
      } catch {}
    }
    if (lines.length) return lines;
  }
  throw webError('Gemini response framing changed.', 502, 'WEB_HISTORY_PROTOCOL_CHANGED');
}

function parseEmbeddedGoogleBody(envelope) {
  const encoded = nestedArray(envelope, [2]);
  if (typeof encoded !== 'string') return null;
  try {
    const parsed = JSON.parse(encoded);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function nestedArray(value, path) {
  let current = value;
  for (const index of path) {
    if (!Array.isArray(current) || index < 0 || index >= current.length) return undefined;
    current = current[index];
  }
  return current;
}

function nestedString(value, path) {
  const found = nestedArray(value, path);
  return typeof found === 'string' ? found : '';
}

function grokVisibleText(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(grokVisibleText).filter(Boolean).join('\n').trim();
  if (!value || typeof value !== 'object') return '';
  for (const key of ['text', 'content', 'message']) {
    const text = grokVisibleText(value[key]);
    if (text) return text;
  }
  return '';
}

function sanitizeGrokMarkup(value) {
  const text = typeof value === 'string' ? value : '';
  let unsupported = /<grok:[a-z0-9_-]+\b/i.test(text);
  if (!unsupported) return { text, unsupported: false };
  const sanitized = text
    .replace(/<grok:render\b[^>]*>[\s\S]*?<\/grok:render>/gi, '[Grok card omitted]')
    .replace(/<grok:[a-z0-9_-]+\b[^>]*\/>/gi, '[Grok content omitted]')
    .replace(/<\/?grok:[a-z0-9_-]+\b[^>]*>/gi, '');
  return { text: sanitized.trim(), unsupported };
}

function grokHasUnsupportedContent(value, seen = new Set(), depth = 0) {
  if (!value || typeof value !== 'object' || depth > 10 || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) => grokHasUnsupportedContent(entry, seen, depth + 1));
  }
  for (const [key, child] of Object.entries(value)) {
    if (
      child != null
      && child !== ''
      && /(attachment|image|media|video|audio|file|citation|source|search|result|tool|card|artifact|generated|reason|thinking)/i.test(key)
    ) return true;
    if (grokHasUnsupportedContent(child, seen, depth + 1)) return true;
  }
  return false;
}

function containsPotentialAsset(value, seen = new Set(), depth = 0) {
  if (depth > 12) return false;
  if (typeof value === 'string') return /^https?:\/\//i.test(value.trim());
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return (Array.isArray(value) ? value : Object.values(value))
    .some((entry) => containsPotentialAsset(entry, seen, depth + 1));
}

function sanitizeProviderText(value) {
  const text = typeof value === 'string' ? value : '';
  return text.replace(/https?:\/\/[^\s<>"']+/gi, (candidate) => {
    try {
      const url = new URL(candidate);
      const hasSensitiveQuery = [...url.searchParams.keys()].some((key) =>
        /^(?:signature|sig|token|auth|access[_-]?token|key|expires|policy|key-pair-id|googleaccessid)$/i.test(key)
        || /^x-(?:goog|amz)-/i.test(key),
      );
      return hasSensitiveQuery ? '[signed asset omitted]' : candidate;
    } catch {
      return candidate;
    }
  });
}

function scalarTime(value) {
  return typeof value === 'string' || typeof value === 'number' ? value : null;
}

function sanitizeSafeIdentifier(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id.length <= 256 && /^[A-Za-z0-9_.:-]+$/.test(id) ? id : '';
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function bootstrapValue(html, key) {
  const match = html.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
  if (!match) return '';
  try {
    return JSON.parse(`"${match[1]}"`);
  } catch {
    return match[1];
  }
}

function isGeminiHistoryUnavailable(value) {
  return typeof value === 'string'
    && /(keep activity|gemini apps activity|activity (?:is )?(?:off|disabled)|turn on (?:gemini )?activity|history (?:is )?disabled|admin(?:istrator)?|workspace.*(?:disabled|not available))/i.test(value);
}

function geminiHistoryUnavailableMessage(value) {
  if (/(keep activity|gemini apps activity|activity (?:is )?(?:off|disabled)|turn on (?:gemini )?activity)/i.test(String(value || ''))) {
    return 'Gemini conversation history is unavailable because Keep Activity is off or restricted for this Google account.';
  }
  if (/admin(?:istrator)?|workspace/i.test(String(value || ''))) {
    return 'Gemini conversation history is unavailable because this Workspace administrator restricts it.';
  }
  return 'Gemini conversation history is unavailable for this Google account.';
}

function buildGeminiSendRequest({
  bootstrap,
  conversationId: id,
  parentTurnId,
  parentChoiceId,
  message,
  requestId,
  sessionUuid,
}) {
  const url = new URL(`${GEMINI_ORIGIN}${GEMINI_SEND_PATH}`);
  url.searchParams.set('hl', bootstrap.language || 'en');
  url.searchParams.set('_reqid', String(requestId));
  url.searchParams.set('rt', 'c');
  if (bootstrap.buildLabel) url.searchParams.set('bl', bootstrap.buildLabel);
  if (bootstrap.sessionId) url.searchParams.set('f.sid', bootstrap.sessionId);

  // Gemini's StreamGenerate wire format is a double-serialized sparse array.
  // Older clients sent the short 12-element array above; Gemini now rejects
  // that body with "Invalid Gemini conversation request body". Keep the
  // conversation tuple at index 2 so a send continues the selected branch,
  // and populate the current protocol's correlation/options slots as well.
  const traceId = randomBytes(8).toString('hex');
  const requestUuid = randomUUID().toUpperCase();
  const modelId = typeof bootstrap.modelId === 'string' && /^[a-f0-9]{16}$/.test(bootstrap.modelId)
    ? bootstrap.modelId
    : DEFAULT_GEMINI_MODEL_ID;
  const bridgeSessionUuid = sessionUuid || randomUUID().toUpperCase();
  const payload = new Array(68).fill(null);
  payload[0] = [message, 0, null, null, null, null, 0];
  payload[1] = [bootstrap.language || 'en'];
  payload[2] = [id, parentTurnId || null, parentChoiceId || null, null, null, []];
  payload[4] = traceId;
  payload[6] = [0];
  payload[7] = 1;
  payload[10] = 1;
  payload[11] = 0;
  payload[30] = [4];
  payload[41] = [2];
  payload[59] = requestUuid;
  payload[67] = 1;
  const form = new URLSearchParams();
  form.set('f.req', JSON.stringify([null, JSON.stringify(payload)]));
  form.set('at', bootstrap.accessToken);
  const body = form.toString();
  if (Buffer.byteLength(body, 'utf8') > MAX_GEMINI_SEND_BODY_BYTES) {
    throw webError('Gemini conversation request is too large.', 413, 'WEB_CONVERSATION_MESSAGE_TOO_LARGE');
  }
  return {
    url: url.toString(),
    body,
    headers: {
      // The model selector carries the current model id and a bridge-session
      // UUID at slot 16. The request UUID is intentionally separate and is
      // synchronized with f.req[59] through x-goog-ext-525005358-jspb.
      'x-goog-ext-525001261-jspb': `[1,null,null,null,"${modelId}",null,null,0,[4,5,6,8],null,null,1,null,null,1,1,"${bridgeSessionUuid}"]`,
      'x-goog-ext-525005358-jspb': `["${requestUuid}",1]`,
      'x-goog-ext-73010989-jspb': '[0]',
      'x-goog-ext-73010990-jspb': '[0,0,0]',
    },
  };
}

function conversationId(value) {
  const id = String(value || '').trim();
  if (!id || id.length > 256 || /[\/\\?#\s]/.test(id)) {
    throw webError('Invalid conversation id.', 400, 'WEB_HISTORY_INVALID_REQUEST');
  }
  return id;
}

function messageText(value) {
  const message = typeof value === 'string' ? value.trim() : '';
  if (!message) throw webError('Empty message.', 400, 'WEB_CONVERSATION_EMPTY_MESSAGE');
  if (Buffer.byteLength(message, 'utf8') > MAX_MESSAGE_BYTES) {
    throw webError(
      'Message is too large. Gemini and Grok web messages are limited to 64 KiB.',
      413,
      'WEB_CONVERSATION_MESSAGE_TOO_LARGE',
    );
  }
  return message;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function boundedInteger(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) return fallback;
  return Math.max(minimum, Math.min(maximum, number));
}

function webError(message, status, code, actionUrl) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (actionUrl) error.actionUrl = actionUrl;
  return error;
}

function rateLimitError(provider, response) {
  const retryAfter = response?.headers?.['retry-after'];
  const retryMessage = typeof retryAfter === 'string' && /^\d{1,6}$/.test(retryAfter)
    ? ` Retry in ${retryAfter} seconds.`
    : ' Retry later.';
  return webError(
    `${provider} is rate-limiting conversation requests.${retryMessage}`,
    429,
    'WEB_HISTORY_RATE_LIMITED',
  );
}

function geminiErrorDetail(body) {
  if (typeof body !== 'string') return '';
  const normalized = body.replace(/\s+/g, ' ').trim();
  const match = normalized.match(/invalid Gemini conversation request body\.?/i);
  return match ? match[0] : '';
}

function isGrokAntibotResponse(response) {
  if (response?.status !== 403) return false;
  const contentType = String(response?.headers?.['content-type'] || '').toLowerCase();
  const body = String(response?.body || '');
  const htmlLike = contentType.includes('text/html') || /<!doctype html|<html[\s>]/i.test(body);
  return htmlLike && /anti[- ]bot|captcha|cloudflare|just a moment/i.test(body);
}

function isGrokLoginBody(body, contentType) {
  if (typeof body !== 'string') return false;
  if (String(contentType || '').toLowerCase().includes('application/json')) return false;
  return /sign in|log in|\/sign-in|\/login/i.test(body);
}

function upstreamError(provider, status) {
  return webError(
    `${provider} conversations are temporarily unavailable (${status}).`,
    502,
    'WEB_HISTORY_UPSTREAM_ERROR',
  );
}

function bridgeTokenMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

module.exports = {
  createWebConversationController,
  __testUtils: {
    bootstrapValue,
    collectResponseIds,
    conversationId,
    bridgeTokenMatches,
    extractGeminiConversations,
    extractGeminiTurns,
    grokSessionCookieNames: [...GROK_SESSION_COOKIE_NAMES],
    grokResponseGraph,
    grokHasUnsupportedContent,
    sanitizeGrokMarkup,
    sanitizeProviderText,
    selectGrokActivePath,
    buildGeminiSendRequest,
  },
};
