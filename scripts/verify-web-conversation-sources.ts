import assert from 'node:assert/strict';
import { SIDEBAR_CHAT_SOURCE } from '../lib/ui-conversation-sources';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseGeminiConversation,
  parseGeminiConversationList,
  parseGoogleResponse,
} from '../lib/gemini-web';
import { parseGrokConversation, parseGrokConversationList } from '../lib/grok-web-history';
import {
  decodeHistoryCursor,
  encodeHistoryCursor,
  readWebConversationMessage,
} from '../lib/web-conversation-route';
import { readWebConversationBridge, WebConversationBridgeError } from '../lib/web-conversation-bridge';
import { GET as listGeminiRoute } from '../app/api/gemini/conversations/route';
import { POST as grokControlRoute } from '../app/api/grok/control/route';
import { GET as listGrokRoute } from '../app/api/grok/conversations/route';
import {
  GET as readGeminiRoute,
  POST as sendGeminiRoute,
} from '../app/api/gemini/conversation/[id]/route';
import {
  GET as readGrokRoute,
  POST as sendGrokRoute,
} from '../app/api/grok/conversation/[id]/route';
import {
  clearSideChatBodyIndex,
  findConversationBodyMatch,
  indexConversationBody,
  normalizeConversationSearchText,
  sideChatBodyIndexSize,
} from '../lib/side-chat-body-index';

const require = (await import('node:module')).createRequire(import.meta.url);
const { createWebConversationController, __testUtils } = require('../electron/web-conversation-main.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'scripts', 'fixtures', 'web-conversations');

function fixture(name: string): any {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
}

function response(body: string, init: ResponseInit & { url?: string } = {}): Response {
  const result = new Response(body, init);
  if (init.url) Object.defineProperty(result, 'url', { value: init.url });
  return result;
}

function geminiReadBody(turns: any[][]): string {
  return JSON.stringify([['wrb.fr', 'hNvQHb', JSON.stringify([turns])]]);
}

function geminiTurn(responseId: string, userText: string, assistantText: string): any[] {
  return [[null, `turn-${responseId}`], null, [[userText]], [[ [responseId, [assistantText]] ]]];
}

function fakeElectronSession(
  handler: (url: string, init: RequestInit) => Promise<Response> | Response,
  options: { cookiesGet?: () => Promise<Array<{ name: string }>> } = {},
) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  return {
    calls,
    api: {
      fromPartition(partition: string) {
        assert.equal(partition, 'persist:cortex-internal-browser-native');
        return {
          cookies: {
            async get() {
              return options.cookiesGet ? options.cookiesGet() : [];
            },
          },
          async fetch(url: string, init: RequestInit) {
            calls.push({ url, init });
            return handler(url, init);
          },
        };
      },
    },
  };
}

function verifyFixtureParsers() {
  for (const name of fs.readdirSync(FIXTURES)) {
    const content = fs.readFileSync(path.join(FIXTURES, name), 'utf8');
    assert.doesNotMatch(
      content,
      /(authorization|bearer\s|cookie|SNlM0e|x-goog-authuser|signature=|access[_-]?token|csrf)/i,
      `${name} must not contain credential-shaped fixture data`,
    );
  }
  const geminiList = parseGeminiConversationList(fixture('gemini-list.json'));
  assert.deepEqual(geminiList.map((item) => item.id), ['c_pin', 'c_recent']);
  assert.equal(geminiList[0].pinned, true);
  assert.equal(geminiList[0].name, 'Pinned planning');

  const geminiChat = parseGeminiConversation(fixture('gemini-conversation.json'));
  assert.deepEqual(
    geminiChat.messages.map((message) => [message.role, message.text]),
    [
      ['user', 'First question'],
      ['assistant', 'First answer'],
      ['user', 'Second question'],
      ['assistant', 'Second answer'],
    ],
    'Gemini newest-first turns must normalize into chronological user/assistant rows',
  );

  const grokList = parseGrokConversationList(fixture('grok-list.json'));
  assert.deepEqual(grokList.map((item) => item.id), ['grok-latest', 'grok-older']);

  const grokChat = parseGrokConversation(fixture('grok-conversation.json'));
  assert.deepEqual(
    grokChat.messages.map((message) => [message.role, message.text]),
    [['user', 'Hello Grok.'], ['assistant', 'Hello from Grok.']],
    'Grok responses must normalize chronologically even when batches arrive out of order',
  );

  const unknownGrok = parseGrokConversation({
    transport: 'grok-rest',
    nodes: { responseNodes: [{ responseId: 'unknown' }] },
    loaded: [{ responses: [{ responseId: 'unknown', sender: 'assistant', message: { binary: true } }] }],
  });
  assert.equal(unknownGrok.messages.length, 0);
  assert.match(unknownGrok.warnings?.[0] || '', /unsupported content format/);
  const unknownRoleGrok = parseGrokConversation({
    transport: 'grok-normalized-v1',
    responseIds: ['system-row'],
    responses: [{ responseId: 'system-row', sender: 'unknown', text: 'not a user or assistant row' }],
  });
  assert.equal(unknownRoleGrok.messages.length, 0);
  assert.match(unknownRoleGrok.warnings?.[0] || '', /unsupported sender role/);

  const memoryBlock = [
    '--- CORTEX_RUNTIME_MEMORY_START ---',
    'private browser context',
    '--- CORTEX_RUNTIME_MEMORY_END ---',
    '',
    'Visible question',
  ].join('\n');
  const sanitizedGemini = parseGeminiConversation({
    transport: 'gemini-normalized-v1',
    turns: [{ userText: memoryBlock, assistantText: 'Visible answer' }],
  });
  assert.equal(sanitizedGemini.messages[0]?.text, 'Visible question');
  const sanitizedGrok = parseGrokConversation({
    transport: 'grok-normalized-v1',
    responseIds: ['u', 'a'],
    responses: [
      { responseId: 'u', sender: 'human', text: memoryBlock },
      { responseId: 'a', sender: 'assistant', text: 'Visible answer' },
    ],
  });
  assert.equal(sanitizedGrok.messages[0]?.text, 'Visible question');

  const multilingualGemini = parseGeminiConversation({
    transport: 'gemini-normalized-v1',
    turns: [{ userText: 'Bonjour 🌏\nLigne deux', assistantText: 'こんにちは\n二行目' }],
  });
  assert.deepEqual(
    multilingualGemini.messages.map((message) => message.text),
    ['Bonjour 🌏\nLigne deux', 'こんにちは\n二行目'],
  );
  const multilingualGrok = parseGrokConversation({
    transport: 'grok-normalized-v1',
    responseIds: ['u', 'a'],
    responses: [
      { responseId: 'u', sender: 'human', text: 'مرحبا 👋\nسطر ثان' },
      { responseId: 'a', sender: 'assistant', text: 'สวัสดี\nบรรทัดที่สอง' },
    ],
  });
  assert.deepEqual(
    multilingualGrok.messages.map((message) => message.text),
    ['مرحبا 👋\nسطر ثان', 'สวัสดี\nบรรทัดที่สอง'],
  );
}

function verifyGoogleFraming() {
  const payload = JSON.stringify([['wrb.fr', 'MaZiqc', '[null,null,[]]', 'emoji-🙂']]);
  // Google's marker counts UTF-16 code units and includes both surrounding newlines.
  const framed = `)]}'\n${payload.length + 2}\n${payload}\n`;
  assert.deepEqual(parseGoogleResponse(framed), [['wrb.fr', 'MaZiqc', '[null,null,[]]', 'emoji-🙂']]);
  assert.throws(() => parseGoogleResponse(")]}'\nnot-json"), /framing changed/);
}

async function verifyGeminiTransport() {
  const secret = 'bootstrap-secret-that-must-not-leave-electron';
  const session = fakeElectronSession((url, init) => {
    if (url === 'https://gemini.google.com/app') {
      return response(`<script>{"SNlM0e":"${secret}","cfb2h":"build-1","FdrFJe":"sid-1","TuX5cc":"en"}</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html' },
        url,
      });
    }
    assert.match(url, /^https:\/\/gemini\.google\.com\/_\/BardChatUi\/data\/batchexecute\?/);
    return response('[["wrb.fr","MaZiqc","[null,null,[]]"]]', {
      status: 200,
      headers: { 'content-type': 'application/json' },
      url,
    });
  });
  const controller = createWebConversationController({
    electronSession: session.api,
    partition: 'persist:cortex-internal-browser-native',
  });
  const result = await controller.handle({ source: 'gemini', operation: 'list', params: { limit: 20 } });
  assert.equal(session.calls.length, 3);
  assert.equal(result.transport, 'gemini-normalized-v1');
  assert.deepEqual(parseGeminiConversationList(result), []);
  assert.equal(session.calls.every((call) => call.init.credentials === 'include'), true);
  assert.equal(session.calls.every((call) => call.init.redirect === 'manual'), true);
  assert.equal(JSON.stringify(result).includes(secret), false, 'Gemini bootstrap tokens must never cross the bridge');
  for (const call of session.calls.slice(1)) {
    const url = new URL(call.url);
    assert.equal(url.searchParams.get('rpcids'), 'MaZiqc');
    assert.equal(url.searchParams.get('source-path'), '/app');
    const body = new URLSearchParams(String(call.init.body));
    assert.equal(body.get('at'), secret);
    assert.match(body.get('f.req') || '', /MaZiqc/);
  }

  const candidate: any[] = ['rc-visible', ['Visible assistant text']];
  candidate[12] = ['https://assets.example.test/file?signature=must-not-cross-bridge'];
  const turn = [null, null, [['Visible user text']], [[candidate]]];
  const minimized = __testUtils.extractGeminiTurns(JSON.stringify([
    ['wrb.fr', 'hNvQHb', JSON.stringify([[turn]])],
  ]));
  assert.equal(JSON.stringify(minimized).includes('must-not-cross-bridge'), false);
  assert.equal(minimized[0].assistantText, 'Visible assistant text');
  assert.equal(minimized[0].unsupported, true, 'mixed Gemini asset content must produce a warning flag');
  assert.match(
    parseGeminiConversation({ transport: 'gemini-normalized-v1', turns: minimized }).warnings?.[0] || '',
    /unsupported content format/,
  );
  const signedTextCandidate: any[] = [
    'rc-signed',
    ['Download https://assets.example.test/file?X-Goog-Signature=text-secret&X-Goog-Expires=60'],
  ];
  const signedTextTurn = [null, null, [['Visible user text']], [[signedTextCandidate]]];
  const redactedText = __testUtils.extractGeminiTurns(JSON.stringify([
    ['wrb.fr', 'hNvQHb', JSON.stringify([[signedTextTurn]])],
  ]));
  assert.equal(JSON.stringify(redactedText).includes('text-secret'), false);
  assert.match(redactedText[0].assistantText, /signed asset omitted/);
  assert.equal(
    __testUtils.sanitizeProviderText('See https://example.test/page?utm_source=cortex'),
    'See https://example.test/page?utm_source=cortex',
    'ordinary visible links must be preserved',
  );

  let geminiSent = false;
  let geminiDirectSendCalls = 0;
  const geminiSendSession = fakeElectronSession((url, init) => {
    if (url === 'https://gemini.google.com/app') {
      return response(`<script>{"SNlM0e":"${secret}","cfb2h":"build-1","FdrFJe":"sid-1","TuX5cc":"en"}</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html' },
        url,
      });
    }
    if (url.includes('/assistant.lamda.BardFrontendService/StreamGenerate?')) {
      geminiDirectSendCalls += 1;
      assert.equal(init.method, 'POST');
      assert.equal(init.credentials, 'include');
      assert.equal(init.redirect, 'manual');
      const target = new URL(url);
      assert.equal(target.origin, 'https://gemini.google.com');
      assert.equal(
        target.pathname,
        '/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate',
      );
      assert.equal(target.searchParams.get('bl'), 'build-1');
      assert.equal(target.searchParams.get('f.sid'), 'sid-1');
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get('at'), secret);
      const outer = JSON.parse(form.get('f.req') || 'null');
      const payload = JSON.parse(outer[1]);
      assert.equal(payload[0][0], 'New API message');
      assert.deepEqual(payload[2], ['c_send', 'turn-rc-old', 'rc-old', null, null, []]);
      assert.equal(payload.length, 68, 'Gemini StreamGenerate uses the current sparse request shape');
      assert.match(payload[4], /^[0-9a-f]{16}$/, 'Gemini trace id must be a 16-character hex value');
      assert.deepEqual(payload[6], [0]);
      assert.equal(payload[7], 1);
      assert.equal(payload[10], 1);
      assert.equal(payload[11], 0);
      assert.deepEqual(payload[30], [4]);
      assert.deepEqual(payload[41], [2]);
      assert.match(payload[59], /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);
      assert.equal(payload[67], 1);
      const requestHeaders = new Headers(init.headers);
      const modelHeader = JSON.parse(requestHeaders.get('x-goog-ext-525001261-jspb') || 'null');
      assert.equal(modelHeader[4], 'fbb127bbb056c959');
      assert.equal(modelHeader[7], 0);
      assert.deepEqual(modelHeader[8], [4, 5, 6, 8]);
      assert.equal(modelHeader[11], 1);
      assert.equal(modelHeader[14], 1);
      assert.equal(modelHeader[15], 1);
      assert.match(modelHeader[16], /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);
      assert.notEqual(modelHeader[16], payload[59]);
      assert.equal(
        requestHeaders.get('x-goog-ext-525005358-jspb'),
        `["${payload[59]}",1]`,
        'Gemini request UUID must be synchronized between f.req and headers',
      );
      assert.deepEqual(JSON.parse(requestHeaders.get('x-goog-ext-73010990-jspb') || 'null'), [0, 0, 0]);
      geminiSent = true;
      return response('direct private API response', {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      });
    }
    const turns = geminiSent
      ? [
          geminiTurn('rc-new', 'New API message', 'New Gemini reply'),
          geminiTurn('rc-old', 'Old question', 'Old answer'),
        ]
      : [geminiTurn('rc-old', 'Old question', 'Old answer')];
    return response(geminiReadBody(turns), {
      status: 200,
      headers: { 'content-type': 'application/json' },
      url,
    });
  });
  const geminiSendController = createWebConversationController({
    electronSession: geminiSendSession.api,
    partition: 'persist:cortex-internal-browser-native',
  });
  const geminiSendResult = await geminiSendController.handle({
    source: 'gemini',
    operation: 'send',
    params: { id: 'c_send', message: 'New API message' },
  });
  assert.equal(geminiSendResult.turns[0].responseId, 'rc-new');
  assert.equal(geminiSendResult.turns[0].turnId, 'turn-rc-new');
  assert.equal(geminiSendResult.turns[0].assistantText, 'New Gemini reply');
  assert.equal(geminiDirectSendCalls, 1);
  assert.equal(JSON.stringify(geminiSendResult).includes(secret), false);
  const built = __testUtils.buildGeminiSendRequest({
    bootstrap: { accessToken: secret, buildLabel: 'build-1', sessionId: 'sid-1', language: 'en' },
    conversationId: 'c_send',
    parentTurnId: 'turn-rc-old',
    parentChoiceId: 'rc-old',
    message: 'New API message',
    requestId: 123,
  });
  assert.equal(new URL(built.url).origin, 'https://gemini.google.com');
  assert.equal(new URLSearchParams(built.body).get('at'), secret);

  let releaseLockedSend!: () => void;
  let reportLockedSendStarted!: () => void;
  let lockedSendFinished = false;
  const lockedSendGate = new Promise<void>((resolve) => { releaseLockedSend = resolve; });
  const lockedSendStarted = new Promise<void>((resolve) => { reportLockedSendStarted = resolve; });
  const lockedSession = fakeElectronSession(async (url) => {
    if (url === 'https://gemini.google.com/app') {
      return response(`<script>{"SNlM0e":"${secret}","TuX5cc":"en"}</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html' },
        url,
      });
    }
    if (url.includes('/assistant.lamda.BardFrontendService/StreamGenerate?')) {
      reportLockedSendStarted();
      await lockedSendGate;
      lockedSendFinished = true;
      return response('direct private API response', {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      });
    }
    return response(geminiReadBody(lockedSendFinished
      ? [geminiTurn('rc-lock-new', 'Locked send', 'Finished once'), geminiTurn('rc-lock-old', 'Old', 'Old')]
      : [geminiTurn('rc-lock-old', 'Old', 'Old')]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
      url,
    });
  });
  const lockedController = createWebConversationController({
    electronSession: lockedSession.api,
    partition: 'persist:cortex-internal-browser-native',
  });
  const firstLockedSend = lockedController.handle({
    source: 'gemini',
    operation: 'send',
    params: { id: 'c_locked', message: 'Locked send' },
  });
  await lockedSendStarted;
  await assert.rejects(
    lockedController.handle({
      source: 'gemini',
      operation: 'send',
      params: { id: 'c_locked', message: 'Duplicate send' },
    }),
    (error: any) => error?.status === 409 && error?.code === 'WEB_CONVERSATION_SEND_IN_PROGRESS',
  );
  releaseLockedSend();
  await firstLockedSend;

  const loggedOut = fakeElectronSession((url) => response('<html>Sign in</html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
    url,
  }));
  const loggedOutController = createWebConversationController({
    electronSession: loggedOut.api,
    partition: 'persist:cortex-internal-browser-native',
  });
  await assert.rejects(
    loggedOutController.handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 401 && error?.code === 'GEMINI_WEB_LOGIN_REQUIRED',
  );

  const restricted = fakeElectronSession((url) => response('Gemini disabled by Workspace administrator', {
    status: 403,
    headers: { 'content-type': 'text/html' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: restricted.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 403
      && error?.code === 'GEMINI_WEB_HISTORY_UNAVAILABLE'
      && /Workspace administrator/.test(error?.message),
  );

  const activityDisabled = fakeElectronSession((url) => response('Gemini Apps Activity is off. Turn on activity to keep recent chats.', {
    status: 200,
    headers: { 'content-type': 'text/html' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: activityDisabled.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 403
      && error?.code === 'GEMINI_WEB_HISTORY_UNAVAILABLE'
      && /Keep Activity/.test(error?.message),
  );

  const oversized = fakeElectronSession((url) => response('', {
    status: 200,
    headers: { 'content-type': 'text/html', 'content-length': String(33 * 1024 * 1024) },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: oversized.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 413 && error?.code === 'WEB_HISTORY_RESPONSE_TOO_LARGE',
  );

  const chunkedOversized = fakeElectronSession((url) => response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(17 * 1024 * 1024));
        controller.enqueue(new Uint8Array(17 * 1024 * 1024));
        controller.close();
      },
    }) as any,
    { status: 200, headers: { 'content-type': 'text/html' }, url },
  ));
  await assert.rejects(
    createWebConversationController({
      electronSession: chunkedOversized.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 413 && error?.code === 'WEB_HISTORY_RESPONSE_TOO_LARGE',
  );

  const rateLimited = fakeElectronSession((url) => response('', {
    status: 429,
    headers: { 'content-type': 'text/html', 'retry-after': '12' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: rateLimited.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 429
      && error?.code === 'WEB_HISTORY_RATE_LIMITED'
      && /12 seconds/.test(error?.message),
  );

  const upstreamUnavailable = fakeElectronSession((url) => response('', {
    status: 503,
    headers: { 'content-type': 'text/html' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: upstreamUnavailable.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 502 && error?.code === 'WEB_HISTORY_UPSTREAM_ERROR',
  );

  const timedOut = fakeElectronSession(() => {
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  });
  await assert.rejects(
    createWebConversationController({
      electronSession: timedOut.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 504 && error?.code === 'WEB_HISTORY_TIMEOUT',
  );

  const offline = fakeElectronSession(() => {
    throw new Error('offline');
  });
  await assert.rejects(
    createWebConversationController({
      electronSession: offline.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'gemini', operation: 'list', params: {} }),
    (error: any) => error?.status === 502 && error?.code === 'WEB_HISTORY_NETWORK_ERROR',
  );
}

async function verifyGrokTransport() {
  const branchedGraph = __testUtils.grokResponseGraph({
    currentResponseId: 'active-answer',
    responseNodes: [
      { responseId: 'question', childResponseIds: ['old-answer', 'active-answer'] },
      { responseId: 'old-answer', parentResponseId: 'question' },
      { responseId: 'active-answer', parentResponseId: 'question' },
    ],
  });
  const selectedBranch = __testUtils.selectGrokActivePath(branchedGraph, [
    { responseId: 'question', createTime: '2026-07-14T08:00:00.000Z' },
    { responseId: 'old-answer', createTime: '2026-07-14T08:00:02.000Z' },
    { responseId: 'active-answer', createTime: '2026-07-14T08:00:01.000Z' },
  ]);
  assert.deepEqual(selectedBranch.responseIds, ['question', 'active-answer']);
  assert.equal(selectedBranch.alternateBranches, true);
  const branchWarning = parseGrokConversation({
    transport: 'grok-normalized-v1',
    responseIds: selectedBranch.responseIds,
    alternateBranches: true,
    responses: [
      { responseId: 'question', sender: 'human', text: 'Question' },
      { responseId: 'active-answer', sender: 'assistant', text: 'Active answer' },
    ],
  });
  assert.deepEqual(branchWarning.messages.map((message) => message.text), ['Question', 'Active answer']);
  assert.match(branchWarning.warnings?.[0] || '', /alternate branches/);

  const pageSession = fakeElectronSession(() => {
    throw new Error('Session.fetch must not be used when an isolated browser fetch is available.');
  });
  const browserCalls: Array<{ url: string; init: Record<string, any> }> = [];
  const pageResult = await createWebConversationController({
    browserFetch: async (url: string, init: Record<string, any>) => {
      browserCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversations: [{ conversationId: 'page-authenticated' }] }),
      };
    },
    electronSession: pageSession.api,
    partition: 'persist:cortex-internal-browser-native',
  }).handle({
    source: 'grok-web',
    operation: 'list',
    params: { limit: 1, url: 'https://attacker.invalid/must-be-ignored' },
  });
  assert.deepEqual(pageResult.conversations.map((item: any) => item.id), ['page-authenticated']);
  assert.equal(pageSession.calls.length, 0);
  assert.equal(browserCalls.length, 1);
  assert.equal(browserCalls[0].url, 'https://grok.com/rest/app-chat/conversations?limit=1');
  assert.equal(browserCalls[0].init.method, 'GET');

  const ids = Array.from({ length: 51 }, (_, index) => ({
    responseId: `r-${index}`,
    ...(index > 0 ? { parentResponseId: `r-${index - 1}` } : {}),
    ...(index < 50 ? { childResponseIds: [`r-${index + 1}`] } : {}),
  }));
  const session = fakeElectronSession((url, init) => {
    if (url.includes('/response-node?')) {
      return response(JSON.stringify({ responseNodes: ids }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      });
    }
    if (url.endsWith('/load-responses')) {
      const requested = JSON.parse(String(init.body)).responseIds;
      return response(JSON.stringify({ responses: requested.map((responseId: string) => ({
        responseId,
        sender: responseId === 'r-0' ? 'human' : 'assistant',
        message: {
          text: responseId === 'r-0'
            ? 'Visible user text'
            : responseId === 'r-1'
              ? 'Download https://assets.example.test/file?signature=text-secret'
              : responseId === 'r-2'
                ? 'Before <grok:render card_id="synthetic">private card payload</grok:render> after'
              : 'Visible assistant text',
          attachmentUrl: 'https://assets.example.test/file?signature=must-not-cross-bridge',
        },
        createTime: '2026-07-14T08:00:00.000Z',
        ...(responseId === 'r-2' ? { webSearchResults: [{ title: 'omitted source metadata' }] } : {}),
      })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      });
    }
    throw new Error(`Unexpected Grok URL: ${url}`);
  });
  const controller = createWebConversationController({
    electronSession: session.api,
    partition: 'persist:cortex-internal-browser-native',
  });
  const result = await controller.handle({ source: 'grok-web', operation: 'read', params: { id: 'chat-safe' } });
  assert.equal(result.transport, 'grok-normalized-v1');
  assert.equal(result.responses.length, 51);
  assert.equal(JSON.stringify(result).includes('attachmentUrl'), false, 'unused Grok asset metadata must stay inside Electron');
  assert.equal(JSON.stringify(result).includes('must-not-cross-bridge'), false, 'signed Grok URLs must stay inside Electron');
  assert.equal(JSON.stringify(result).includes('text-secret'), false, 'signed Grok URLs in text fields must be redacted');
  assert.equal(JSON.stringify(result).includes('omitted source metadata'), false, 'Grok search metadata must stay inside Electron');
  assert.equal(JSON.stringify(result).includes('<grok:'), false, 'provider card markup must not cross the bridge');
  assert.match(result.responses.find((item: any) => item.responseId === 'r-2')?.text || '', /Grok card omitted/);
  const parsed = parseGrokConversation(result);
  assert.equal(parsed.messages.length, 51);
  assert.match(parsed.warnings?.[0] || '', /unsupported content format/);
  assert.equal(JSON.parse(String(session.calls[1].init.body)).responseIds.length, 50);
  assert.equal(JSON.parse(String(session.calls[2].init.body)).responseIds.length, 1);
  assert.equal(session.calls.every((call) => new URL(call.url).hostname === 'grok.com'), true);

  let grokSent = false;
  let grokSendBody: any = null;
  const grokSendCalls: string[] = [];
  const grokSendSession = fakeElectronSession(() => {
    throw new Error('Grok send must stay inside the isolated signed-in browser page.');
  });
  const grokSendController = createWebConversationController({
    electronSession: grokSendSession.api,
    partition: 'persist:cortex-internal-browser-native',
    browserFetch: async (url: string, init: Record<string, any>) => {
      grokSendCalls.push(url);
      if (url.endsWith('/responses')) {
        grokSendBody = JSON.parse(String(init.body));
        grokSent = true;
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          headers: { 'content-type': 'text/event-stream' },
          body: 'data: completed\n\n',
        };
      }
      if (url.includes('/response-node?')) {
        const responseNodes = grokSent
          ? [
              { responseId: 'old-u', childResponseIds: ['old-a'] },
              { responseId: 'old-a', parentResponseId: 'old-u', childResponseIds: ['new-u'] },
              { responseId: 'new-u', parentResponseId: 'old-a', childResponseIds: ['new-a'] },
              { responseId: 'new-a', parentResponseId: 'new-u' },
            ]
          : [
              { responseId: 'old-u', childResponseIds: ['old-a'] },
              { responseId: 'old-a', parentResponseId: 'old-u' },
            ];
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            currentResponseId: grokSent ? 'new-a' : 'old-a',
            responseNodes,
          }),
        };
      }
      if (url.endsWith('/load-responses')) {
        const ids = JSON.parse(String(init.body)).responseIds as string[];
        const responseById: Record<string, any> = {
          'old-u': { responseId: 'old-u', sender: 'human', message: 'Old question' },
          'old-a': { responseId: 'old-a', sender: 'assistant', message: 'Old answer' },
          'new-u': { responseId: 'new-u', sender: 'human', message: 'New API message' },
          'new-a': { responseId: 'new-a', sender: 'assistant', message: 'New Grok reply' },
        };
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ responses: ids.map((id) => responseById[id]) }),
        };
      }
      throw new Error(`Unexpected Grok send URL: ${url}`);
    },
  });
  const grokSendResult = await grokSendController.handle({
    source: 'grok-web',
    operation: 'send',
    params: { id: 'chat-send', message: 'New API message', url: 'https://attacker.invalid/' },
  });
  assert.equal(grokSendResult.responses.at(-1)?.text, 'New Grok reply');
  assert.equal(grokSendSession.calls.length, 0);
  assert.equal(grokSendCalls.some((url) => url === 'https://grok.com/rest/app-chat/conversations/chat-send/responses'), true);
  assert.equal(grokSendBody?.message, 'New API message');
  assert.equal(grokSendBody?.parentResponseId, 'old-a');
  assert.equal(grokSendBody?.modeId, 'fast');
  assert.equal(grokSendBody?.enableImageStreaming, true);
  assert.equal(grokSendBody?.enableSideBySide, true);
  assert.equal(grokSendBody?.sendFinalMetadata, true);
  assert.deepEqual(grokSendBody?.connectorIds, []);
  assert.deepEqual(grokSendBody?.metadata, {});
  assert.deepEqual(grokSendBody?.fileAttachments, []);
  assert.equal(JSON.stringify(grokSendBody).includes('attacker.invalid'), false);

  await assert.rejects(
    controller.handle({ source: 'other', operation: 'list', params: {} }),
    (error: any) => error?.code === 'WEB_HISTORY_INVALID_REQUEST',
  );
  await assert.rejects(
    controller.handle({ source: 'grok-web', operation: 'unsupported', params: {} }),
    (error: any) => error?.code === 'WEB_HISTORY_INVALID_REQUEST',
  );
  assert.throws(() => __testUtils.conversationId('../escape'), /Invalid conversation id/);
  assert.throws(
    () => __testUtils.collectResponseIds(Array.from({ length: 5_001 }, (_, index) => ({ responseId: `too-many-${index}` }))),
    (error: any) => error?.status === 413 && error?.code === 'WEB_HISTORY_RESPONSE_TOO_LARGE',
  );

  const loggedOut = fakeElectronSession((url) => response('{"error":"forbidden"}', {
    status: 403,
    headers: { 'content-type': 'application/json' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: loggedOut.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'grok-web', operation: 'list', params: {} }),
    (error: any) => error?.status === 401 && error?.code === 'GROK_WEB_LOGIN_REQUIRED',
  );

  const rateLimited = fakeElectronSession((url) => response('{"error":"slow down"}', {
    status: 429,
    headers: { 'content-type': 'application/json' },
    url,
  }));
  await assert.rejects(
    createWebConversationController({
      electronSession: rateLimited.api,
      partition: 'persist:cortex-internal-browser-native',
    }).handle({ source: 'grok-web', operation: 'list', params: {} }),
    (error: any) => error?.status === 429 && error?.code === 'WEB_HISTORY_RATE_LIMITED',
  );

  const authStatus = await createWebConversationController({
    electronSession: fakeElectronSession(
      (url) => response('[]', {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      }),
      { cookiesGet: async () => [{ name: 'sso' }] },
    ).api,
    partition: 'persist:cortex-internal-browser-native',
    grokTransport: {
      warm: async () => {},
      reconnect: async () => {},
    },
  }).handle({ source: 'grok-web', operation: 'auth-status', params: {} });
  assert.equal(authStatus, true);
}

async function verifyDesktopBoundary() {
  assert.equal(__testUtils.bridgeTokenMatches('launch-secret', 'launch-secret'), true);
  assert.equal(__testUtils.bridgeTokenMatches('launch-secret', 'wrong-secret'), false);
  assert.equal(__testUtils.bridgeTokenMatches('', 'launch-secret'), false);
  const previousToken = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  const previousUrl = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  delete process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  delete process.env.ELECTRON_INTERNAL_BROWSER_URL;
  try {
    await assert.rejects(
      readWebConversationBridge('gemini', 'list', {}),
      (error: unknown) => error instanceof WebConversationBridgeError
        && error.status === 503
        && error.code === 'WEB_HISTORY_DESKTOP_REQUIRED',
    );
  } finally {
    if (previousToken === undefined) delete process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
    else process.env.ELECTRON_WEB_CONVERSATION_TOKEN = previousToken;
    if (previousUrl === undefined) delete process.env.ELECTRON_INTERNAL_BROWSER_URL;
    else process.env.ELECTRON_INTERNAL_BROWSER_URL = previousUrl;
  }

  const internalBridge = fs.readFileSync(path.join(ROOT, 'electron', 'internal-browser-main.js'), 'utf8');
  const webConversationController = fs.readFileSync(path.join(ROOT, 'electron', 'web-conversation-main.js'), 'utf8');
  const devLauncher = fs.readFileSync(path.join(ROOT, 'scripts', 'electron-dev.js'), 'utf8');
  const electronMain = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(internalBridge, /x-cortex-web-conversation-token/);
  assert.match(internalBridge, /WEB_HISTORY_BRIDGE_FORBIDDEN/);
  assert.match(internalBridge, /executeJavaScriptInIsolatedWorld/);
  assert.match(internalBridge, /X-Cortex-History-Read/);
  assert.match(internalBridge, /privateHistoryRead/);
  assert.doesNotMatch(internalBridge, /browserSend|prepareGeminiSendInBrowser|StreamGenerate/);
  assert.match(internalBridge, /targetPath\.endsWith\('\/load-responses'\)/);
  assert.match(internalBridge, /retryableHistoryRead/);
  assert.match(internalBridge, /'X-Xai-Request-Id': randomUUID\(\)/);
  assert.match(internalBridge, /'X-Statsig-Id'/);
  const statsigInvoke = internalBridge.indexOf('result = await createStatsig(');
  const statsigCleanup = internalBridge.indexOf('moduleScript.remove()', statsigInvoke);
  assert.ok(statsigInvoke >= 0 && statsigCleanup > statsigInvoke,
    'Grok Statsig module must stay mounted until verifier invocation completes');
  assert.match(webConversationController, /buildGeminiSendRequest/);
  assert.match(webConversationController, /sendGeminiRequest\(request\)/);
  assert.match(webConversationController, /fetchText\(browserSession\(\), request\.url/);
  assert.match(webConversationController, /parentTurnId:\s*parent\.turnId/);
  assert.equal(
    internalBridge.includes("const send = /^\\/rest\\/app-chat\\/conversations\\/[^/]+\\/responses$/.test(url.pathname)"),
    true,
  );
  assert.match(devLauncher, /ELECTRON_WEB_CONVERSATION_TOKEN:\s*randomUUID\(\)/);
  assert.match(electronMain, /webConversationToken:\s*process\.env\.ELECTRON_WEB_CONVERSATION_TOKEN/);
}

async function verifyNormalizedRoutes() {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  const previousUrl = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  process.env.ELECTRON_WEB_CONVERSATION_TOKEN = 'route-launch-secret';
  process.env.ELECTRON_INTERNAL_BROWSER_URL = 'http://127.0.0.1:3999/api/internal-browser';
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      const body = JSON.parse(String(init?.body || '{}'));
      const payload = body.operation === 'auth-status'
        ? false
        : fixture(
          body.source === 'gemini'
            ? body.operation === 'list' ? 'gemini-list.json' : 'gemini-conversation.json'
            : body.operation === 'list' ? 'grok-list.json' : 'grok-conversation.json',
        );
      return response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
        url,
      });
    }) as typeof fetch;

    const firstGemini = await listGeminiRoute(new Request('http://cortex.local/api/gemini/conversations?limit=1'));
    const firstGeminiBody = await firstGemini.json();
    assert.equal(firstGemini.status, 200);
    assert.deepEqual(firstGeminiBody.items.map((item: any) => item.id), ['c_pin']);
    assert.equal(typeof firstGeminiBody.nextCursor, 'string');

    const secondGemini = await listGeminiRoute(new Request(
      `http://cortex.local/api/gemini/conversations?limit=1&cursor=${encodeURIComponent(firstGeminiBody.nextCursor)}`,
    ));
    assert.deepEqual((await secondGemini.json()).items.map((item: any) => item.id), ['c_recent']);

    const grok = await listGrokRoute(new Request('http://cortex.local/api/grok/conversations?limit=1'));
    assert.deepEqual((await grok.json()).items.map((item: any) => item.id), ['grok-latest']);

    const geminiDetail = await readGeminiRoute(
      new Request('http://cortex.local/api/gemini/conversation/c_recent'),
      { params: Promise.resolve({ id: 'c_recent' }) },
    );
    assert.equal(geminiDetail.status, 200);
    assert.deepEqual(
      (await geminiDetail.json()).messages.map((message: any) => message.role),
      ['user', 'assistant', 'user', 'assistant'],
    );

    const grokDetail = await readGrokRoute(
      new Request('http://cortex.local/api/grok/conversation/grok-latest'),
      { params: Promise.resolve({ id: 'grok-latest' }) },
    );
    assert.equal(grokDetail.status, 200);
    assert.deepEqual(
      (await grokDetail.json()).messages.map((message: any) => message.role),
      ['user', 'assistant'],
    );

    const geminiSend = await sendGeminiRoute(
      new Request('http://cortex.local/api/gemini/conversation/c_recent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Continue Gemini' }),
      }),
      { params: Promise.resolve({ id: 'c_recent' }) },
    );
    assert.equal(geminiSend.status, 200);
    const geminiDone = JSON.parse((await geminiSend.text()).trim());
    assert.equal(geminiDone.type, 'done');
    assert.deepEqual(geminiDone.conversation.messages.map((message: any) => message.role), [
      'user', 'assistant', 'user', 'assistant',
    ]);

    const grokSend = await sendGrokRoute(
      new Request('http://cortex.local/api/grok/conversation/grok-latest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Continue Grok' }),
      }),
      { params: Promise.resolve({ id: 'grok-latest' }) },
    );
    assert.equal(grokSend.status, 200);
    const grokDone = JSON.parse((await grokSend.text()).trim());
    assert.equal(grokDone.type, 'done');
    assert.deepEqual(grokDone.conversation.messages.map((message: any) => message.role), ['user', 'assistant']);

    const grokControl = await grokControlRoute(new Request('http://cortex.local/api/grok/control', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'auth-status' }),
    }));
    assert.equal(grokControl.status, 200);
    assert.equal(await grokControl.json(), false);

    assert.equal(calls.every((call) => call.url === 'http://127.0.0.1:3999/api/internal-browser'), true);
    assert.equal(calls.every((call) => new Headers(call.init?.headers).get('x-cortex-web-conversation-token') === 'route-launch-secret'), true);
    assert.deepEqual(
      calls.map((call) => JSON.parse(String(call.init?.body)).operation),
      ['list', 'list', 'list', 'read', 'read', 'send', 'send', 'auth-status'],
    );
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
    else process.env.ELECTRON_WEB_CONVERSATION_TOKEN = previousToken;
    if (previousUrl === undefined) delete process.env.ELECTRON_INTERNAL_BROWSER_URL;
    else process.env.ELECTRON_INTERNAL_BROWSER_URL = previousUrl;
  }
}

function verifyUiWiring() {
  const sessionsApp = [
    path.join(ROOT, 'components', 'SessionsApp.tsx'),
    path.join(ROOT, 'components', 'web-conversations', 'WebHistoryConversationError.tsx'),
  ].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const sideChatLauncher = fs.readFileSync(path.join(ROOT, 'components', 'SideChatLauncher.tsx'), 'utf8');
  const chatView = [
    path.join(ROOT, 'components', 'ChatView.tsx'),
    path.join(ROOT, 'components', 'chat', 'types.ts'),
    path.join(ROOT, 'components', 'chat', 'ChatShell.tsx'),
    path.join(ROOT, 'components', 'chat', 'composer', 'ChatComposer.tsx'),
  ].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const webConversationPopup = fs.readFileSync(path.join(ROOT, 'components', 'WebConversationPopup.tsx'), 'utf8');
  const conversationSearchResults = fs.readFileSync(path.join(ROOT, 'components', 'ConversationSearchResults.tsx'), 'utf8');
  const globalSearch = fs.readFileSync(path.join(ROOT, 'components', 'GlobalSearch.tsx'), 'utf8');
  const conversationSearchTypes = fs.readFileSync(path.join(ROOT, 'lib', 'conversation-search-types.ts'), 'utf8');
  const sideChatBodyIndex = fs.readFileSync(path.join(ROOT, 'lib', 'side-chat-body-index.ts'), 'utf8');
  const uiConversationSources = fs.readFileSync(path.join(ROOT, 'lib', 'ui-conversation-sources.ts'), 'utf8');
  const globalCss = fs.readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf8');
  const internalBrowserMain = fs.readFileSync(path.join(ROOT, 'electron', 'internal-browser-main.js'), 'utf8');
  assert.match(sessionsApp, /source="gemini"/);
  assert.match(sessionsApp, /source="grok-web"/);
  assert.deepEqual(SIDEBAR_CHAT_SOURCE, {
    claude: 'claude', codex: 'chatgpt', antigravity: 'gemini', grok: 'grok-web',
    meta: null, kimi: null, local: null,
  });
  assert.ok(sessionsApp.includes("requestedTab === 'chat' && !sidebarSource ? 'local' : requestedTab"));
  assert.match(sessionsApp, /<ChatPanel\s+active=\{tab === 'chat'\}\s+source=\{sidebarSource\}/);
  const historyPanel = fs.readFileSync(path.join(ROOT, 'components/web-conversations/ChatPanel.tsx'), 'utf8');
  assert.ok(historyPanel.includes("source === 'grok-web' && currentError.code === GROK_WEB_LOGIN_REQUIRED_CODE"));
  assert.ok(historyPanel.includes("source === 'grok-web' && currentError.code === 'GROK_WEB_ANTIBOT'"));
  assert.ok(historyPanel.includes("needsGrokLogin ? t('grokHistorySignIn')"));
  assert.ok(sessionsApp.includes("openWebConversationLogin('grok-web', 'https://grok.com/')"));
  assert.match(sessionsApp, /const activeSideChat = sideChatByProvider\[provider\] \?\? DEFAULT_SIDE_CHAT_BY_PROVIDER\[provider\];/);
  assert.match(sessionsApp, /active=\{activeSideChat === 'gemini'\}/);
  assert.match(sessionsApp, /active=\{activeSideChat === 'grok-web'\}/);
  assert.match(sessionsApp, /<SideChatLauncher/);
  assert.match(sessionsApp, /renderLauncher=\{\(dot\)/, 'Dots must join the existing side-chat launcher');
  assert.match(sessionsApp, /cortex\.sideChatByProvider/);
  assert.doesNotMatch(sessionsApp, /setTab\('gemini'\)|setTab\('grok-web'\)/, 'web sources should use the side chat, not competing sidebar tabs');
  assert.match(sideChatLauncher, /role="menuitemradio"/);
  assert.match(sideChatLauncher, /matchMedia\('\(pointer: coarse\)'\)/);
  assert.match(sideChatLauncher, /aria-label=\{ui\('webChatHint', \{ value: sideChatLabel\(selected\) \}\)\}/);
  for (const [locale, shortcut] of [
    ['en', /Hover or use arrow keys to change/],
    ['vi', /Di chuột hoặc dùng phím mũi tên/],
    ['fr', /Survolez ou utilisez les flèches/],
  ] as const) {
    const messages = JSON.parse(fs.readFileSync(path.join(ROOT, 'messages', `${locale}.json`), 'utf8'));
    const hint = messages.interfaceLabels.webChatHint;
    assert.match(hint, /\{value\}/, `The ${locale} launcher hint must name the selected chat`);
    assert.match(hint, shortcut, `The ${locale} launcher hint must describe pointer and keyboard navigation`);
  }
  assert.match(webConversationPopup, /t\('refreshConversations'\)/);
  assert.match(webConversationPopup, /t\('loadMoreConversations'\)/);
  assert.match(webConversationPopup, /const PAGE_SIZE = 50/);
  assert.match(webConversationPopup, /type === 'done'/);
  assert.match(webConversationPopup, /conversation = event\.conversation/);
  assert.match(webConversationPopup, /Replace the transcript instead of appending guesses/);
  assert.match(webConversationPopup, /ThinkingBubble/);
  assert.match(webConversationPopup, /SIDE_CHAT_RECENT_CONVERSATION_COUNT/);
  assert.match(webConversationPopup, /RECENT_WINDOW_CONVERSATION_SEARCH_SIZE/);
  assert.match(webConversationPopup, /indexConversationBody/);
  assert.match(conversationSearchResults, /ConversationSearchField/);
  assert.match(globalSearch, /onOpenWebConversation/);
  assert.match(globalSearch, /MIN_WEB_SEARCH_LENGTH = 2/);
  assert.match(globalSearch, /RECENT_WINDOW_CONVERSATION_SEARCH_SIZE/);
  assert.match(conversationSearchTypes, /ConversationSearchCapability/);
  assert.match(sideChatBodyIndex, /MAX_INDEXED_CONVERSATIONS = 40/);
  assert.match(uiConversationSources, /search: ConversationSearchCapability/);
  assert.match(webConversationPopup, /A minimized\/provider-switched transcript can change elsewhere/);
  assert.match(webConversationPopup, /exact new user turn is present/);
  assert.doesNotMatch(webConversationPopup, /setInterval\s*\(/, 'private web history must not poll in the background');
  assert.doesNotMatch(webConversationPopup, /Stop generating|web-chat-popup-stop/, 'Gemini and Grok web sends have no Stop contract');
  assert.doesNotMatch(webConversationPopup, /method:\s*'POST'[\s\S]{0,200}\/conversations/, 'Gemini and Grok web sources cannot create conversations');
  assert.match(sessionsApp, /const routeName = source === 'gemini' \? 'gemini' : 'grok'/);
  assert.match(sessionsApp, /sendUrl: url/);
  assert.match(sessionsApp, /const localCliChatOpen = isAgentCliSource\(chat\.source\)/);
  assert.match(sessionsApp, /antigravityCliMissing = localCliChatOpen/);
  assert.match(sessionsApp, /grokCliMissing = localCliChatOpen/);
  assert.match(sessionsApp, /if \(browserCanonicalOutcome !== 'accepted'\) throw browserSendFailure/);
  assert.match(sessionsApp, /isBrowserWeb && \([\s\S]{0,180}!sawDone[\s\S]{0,180}!canonicalConversation/);
  assert.match(sessionsApp, /reconcileBrowserWebRecovery/);
  assert.match(sessionsApp, /composerDisabled=\{!!activeBrowserWebRecovery \|\|/);
  assert.match(sessionsApp, /composerTextCommand=\{activeKey \? browserComposerTextCommands/);
  assert.match(sessionsApp, /retryLabel=\{activeBrowserWebRecovery \? 'Reconcile' : 'Retry'\}/);
  assert.match(sessionsApp, /resolveBrowserWebRecovery/);
  assert.match(sessionsApp, /removeUnconfirmedBrowserOptimism/);
  assert.match(sessionsApp, /inlineErrorContent=\{!!activeBrowserWebRecovery\}/);
  assert.match(sessionsApp, /const sendTargetStillActive/);
  assert.match(sessionsApp, /mainChatBusy=\{sendPreparing \|\| responding\}/);
  assert.match(sessionsApp, /setSendPreparing\(true\)[\s\S]*prepareBrowserContextForSend/);
  // Navigation is never refused while a send prepares; it detaches the send.
  assert.doesNotMatch(sessionsApp, /if \(sendPreparingRef\.current\) return;/);
  assert.match(sessionsApp, /if \(!adoption\) detachSendFromView\(\);/);
  assert.match(sessionsApp, /disabled=\{sendPreparing\}/);
  const sendPreparation = sessionsApp.match(
    /setSendPreparing\(true\)[\s\S]*?endPreparation\(\);\s*sendingRef\.current = true;/,
  )?.[0];
  assert.ok(sendPreparation, 'send preparation lifecycle must remain explicit');
  assert.doesNotMatch(sendPreparation, /if \(!sendTargetStillActive\(\)\)\s*\{[\s\S]{0,120}\breturn;/);
  assert.match(sessionsApp, /browserContext=\{!browserWebConversationOpen/);
  assert.match(sessionsApp, /computerMacroContext=\{!browserWebConversationOpen/);
  assert.match(webConversationPopup, /pendingSend: uncertainPendingSend \? pendingSend : null/);
  assert.match(webConversationPopup, /removeUnconfirmedOptimism/);
  assert.match(webConversationPopup, /key && unconfirmedConversationKeys\[key\]/);
  assert.match(webConversationPopup, /blockedByMainRecovery/);
  assert.match(webConversationPopup, /composerRef\.current\?\.value \?\? current\.draft/);
  assert.match(webConversationPopup, /onOpenConversation\(view\.summary, view\.detail, draft\)/);
  assert.match(sessionsApp, /text: draft/);
  assert.match(sessionsApp, /unconfirmedConversationKeys=\{browserWebSendRecoveries\}/);
  assert.match(webConversationPopup, /disabled=\{state\.sending \|\| !!state\.pendingSend\}/);
  assert.match(sessionsApp, /const authoritativeBrowserRead = base\.source === 'gemini' \|\| base\.source === 'grok-web'/);
  assert.match(chatView, /floatingContent\?: ReactNode/);
  assert.match(chatView, /conversationKeyRef\.current === submittedConversationKey/);
  assert.match(chatView, /onTextCommandConsumed\?\.\(textCommand\.token\)/);
  assert.match(sessionsApp, /consumeBrowserComposerTextCommand/);
  assert.match(chatView, /slashCommandsEnabled=\{cliComposerSource\}/);
  assert.match(chatView, /slashCommandsEnabled && onOpenMcp/);
  assert.match(sessionsApp, /initialWarnings: detail\.warnings/);
  assert.match(sessionsApp, /if \(!isBrowserWeb\) return/);
  assert.match(sessionsApp, /browserWebRecoveryBusyKeysRef\.current\.has\(recovery\.key\)/);
  assert.match(chatView, /current\.forEach\(\(file\) => file\.previewUrl && URL\.revokeObjectURL/);
  assert.match(chatView, /className=\{`chat-stage\$\{floatingContent \? ' has-floating-content' : ''\}`\}/);
  assert.match(globalCss, /\.chat-stage\s*\{[\s\S]*position:\s*relative/);
  assert.match(globalCss, /\.side-chat-launcher-root\s*\{/);
  assert.match(globalCss, /\.side-chat-fan\s*\{/);
  assert.match(globalCss, /\.web-chat-popup\s*\{[\s\S]*position:\s*absolute/);
  assert.match(globalCss, /\.web-chat-popup-body\s*\{[\s\S]*min-height:\s*0/);
  assert.match(sessionsApp, /attachmentsEnabled=\{chat\.source !== 'gemini' && chat\.source !== 'grok-web'\}/);
  assert.doesNotMatch(sessionsApp, /Gemini web history is read-only in Cortex/);
  assert.doesNotMatch(sessionsApp, /Grok\.com history is read-only in Cortex/);
  assert.match(sessionsApp, /t\('productRequestFailed'/);
  assert.match(sessionsApp, /\^\(chatgpt\|claude\):/, 'Continue-in-CLI must remain limited to supported web sources');
  assert.match(chatView, /'gemini' \| 'grok-web'/);
  assert.match(internalBrowserMain, /background: options\.background === true/);
  assert.match(internalBrowserMain, /createPage\(undefined, \{ active: false, background: true \}\)/);
  assert.match(internalBrowserMain, /\.filter\(\(page\) => !page\.background\)/);
  assert.match(internalBrowserMain, /transientSendPage = page/);
  assert.match(internalBrowserMain, /finally\s*\{[\s\S]*closePageObject\(transientSendPage\)[\s\S]*removePage\(transientSendPage\)/);
  for (const relativePath of [
    'app/api/gemini/conversations/route.ts',
    'app/api/grok/conversations/route.ts',
  ]) {
    const route = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
    assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/);
  }
  for (const relativePath of [
    'app/api/gemini/conversation/[id]/route.ts',
    'app/api/grok/conversation/[id]/route.ts',
  ]) {
    const route = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
    assert.match(route, /export async function POST/);
    assert.doesNotMatch(route, /export async function (PATCH|PUT|DELETE)/);
  }
}

function verifyCursors() {
  assert.equal(decodeHistoryCursor(encodeHistoryCursor(50)), 50);
  assert.equal(decodeHistoryCursor('malformed'), 0);
  assert.equal(decodeHistoryCursor(Buffer.from('offset:101').toString('base64url')), 0);
  assert.equal(decodeHistoryCursor('a'.repeat(129)), 0);
}

function verifySideChatBodyIndex() {
  clearSideChatBodyIndex();
  indexConversationBody('gemini', 'thread-1', [
    { role: 'user', text: 'Please remember the deployment checklist.' },
    { role: 'assistant', text: 'The deployment checklist includes smoke tests and rollback notes.' },
  ]);
  const match = findConversationBodyMatch(
    'gemini',
    'thread-1',
    normalizeConversationSearchText('rollback notes'),
  );
  assert.ok(match);
  assert.match(match.preview, /rollback notes/);
  assert.equal(findConversationBodyMatch('grok-web', 'thread-1', normalizeConversationSearchText('rollback notes')), null);

  for (let index = 0; index < 45; index += 1) {
    indexConversationBody('grok-web', `thread-${index}`, [
      { role: 'user', text: `indexed body ${index}` },
      { role: 'assistant', text: `assistant reply ${index}` },
    ]);
  }
  assert.equal(sideChatBodyIndexSize(), 40);
  clearSideChatBodyIndex();
  assert.equal(sideChatBodyIndexSize(), 0);
}

async function verifySendInputBounds() {
  const valid = await readWebConversationMessage(new Request('http://cortex.local/send', {
    method: 'POST',
    body: JSON.stringify({ message: '  hello API  ' }),
  }));
  assert.deepEqual(valid, { ok: true, message: 'hello API' });

  const empty = await readWebConversationMessage(new Request('http://cortex.local/send', {
    method: 'POST',
    body: JSON.stringify({ message: '   ' }),
  }));
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.payload.code, 'WEB_CONVERSATION_EMPTY_MESSAGE');

  const oversized = await readWebConversationMessage(new Request('http://cortex.local/send', {
    method: 'POST',
    body: JSON.stringify({ message: 'x'.repeat(64 * 1024 + 1) }),
  }));
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.payload.code, 'WEB_CONVERSATION_MESSAGE_TOO_LARGE');
}

verifyFixtureParsers();
verifyGoogleFraming();
verifyCursors();
verifyUiWiring();
verifySideChatBodyIndex();
await verifySendInputBounds();
await verifyGeminiTransport();
await verifyGrokTransport();
await verifyNormalizedRoutes();
await verifyDesktopBoundary();

console.log(JSON.stringify({
  ok: true,
  verified: [
    'Gemini list/read normalization and chronological order',
    'Grok list/read normalization and chronological order',
    'Gemini browser-free request construction, direct private API delivery, and canonical reconciliation',
    'Grok fixed REST send endpoint, transient send-page cleanup, and canonical active-branch reconciliation',
    'Google UTF-16 framing and protocol-change failure',
    'Electron browser-session credentials, Grok isolated-world transport, and fixed provider hosts',
    'Gemini bootstrap token containment',
    'Grok 50-response batching and single-branch selection',
    'list/read/send operation allowlist, per-conversation send locking, and conversation-id validation',
    'desktop-only bridge error and per-launch token wiring',
    'bounded cursor encoding',
    'normalized list routes, pagination, and authenticated bridge requests',
    'bounded text-send input, normalized detail POST routes, and Antigravity/Grok side-chat wiring',
    'side-chat shared search wiring and renderer body index bounds',
    'fixture secret scan, response minimization, redirect refusal, body bounds, rate limits, upstream/network/timeout errors, and source-specific auth states',
  ],
}, null, 2));
