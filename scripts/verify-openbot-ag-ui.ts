import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunTurnInput } from '../lib/engines/types';
import {
  OPENBOT_AG_UI_ERROR_CODES,
  OPENBOT_AG_UI_LIMITS,
} from '../lib/openbot-ag-ui/contract';
import {
  createOpenbotAgUiPostHandler,
  type OpenbotAgUiDiagnostic,
} from '../lib/openbot-ag-ui/handler';

const TOKEN = 'managed-agent-test-token';
const URL = 'http://host.docker.internal/api/openbot/ag-ui';

type RunTurn = (input: RunTurnInput) => Promise<unknown>;

function validInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    threadId: 'thread-1',
    runId: 'run-1',
    messages: [{ role: 'user', content: 'Hello' }],
    tools: [],
    forwardedProps: {},
    ...overrides,
  };
}

function request(
  body: string,
  options: { token?: string; contentType?: string; signal?: AbortSignal; contentLength?: string } = {},
): Request {
  const headers = new Headers();
  if (options.token !== undefined) headers.set('x-openbot-agent-token', options.token);
  if (options.contentType !== undefined) headers.set('content-type', options.contentType);
  if (options.contentLength !== undefined) headers.set('content-length', options.contentLength);
  return new Request(URL, { method: 'POST', headers, body, signal: options.signal });
}

function harness(runTurn: RunTurn = async () => undefined) {
  const diagnostics: OpenbotAgUiDiagnostic[] = [];
  let calls = 0;
  const post = createOpenbotAgUiPostHandler({
    getExpectedToken: () => TOKEN,
    getAgentCwd: () => '/tmp/openbot-ag-ui-test',
    runTurn: async (input) => {
      calls += 1;
      return runTurn(input);
    },
    noteRun: (entry) => diagnostics.push(entry),
  });
  return { post, diagnostics, calls: () => calls };
}

async function errorBody(response: Response): Promise<{ error: string; code: string }> {
  return response.json() as Promise<{ error: string; code: string }>;
}

async function sseEvents(response: Response): Promise<Array<Record<string, unknown>>> {
  assert.match(response.headers.get('content-type') || '', /^text\/event-stream/);
  const text = await response.text();
  return text.split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
}

// Authentication is checked before a single request-body byte is read.
{
  const { post, calls } = harness();
  const unauthorized = request('{not-json', { token: 'wrong', contentType: 'application/json' });
  const response = await post(unauthorized);
  assert.equal(response.status, 401);
  assert.equal(unauthorized.bodyUsed, false);
  assert.deepEqual(await errorBody(response), {
    error: 'Unauthorized.',
    code: OPENBOT_AG_UI_ERROR_CODES.unauthorized,
  });
  assert.equal(calls(), 0);
}

// A manually configured coworker may use the standard Bearer header.
{
  const { post, calls } = harness(async (input) => { input.onDelta?.('ok'); });
  const response = await post(new Request(URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(validInput()),
  }));
  assert.equal(response.status, 200);
  assert.equal((await sseEvents(response)).at(-1)?.type, 'RUN_FINISHED');
  assert.equal(calls(), 1);
}

// Malformed JSON, unsupported media types, and incomplete shapes fail before an engine starts.
{
  const { post, calls } = harness();
  const malformed = await post(request('{', { token: TOKEN, contentType: 'application/json' }));
  assert.equal(malformed.status, 400);
  assert.equal((await errorBody(malformed)).code, OPENBOT_AG_UI_ERROR_CODES.invalidJson);

  const wrongType = await post(request(JSON.stringify(validInput()), { token: TOKEN, contentType: 'text/plain' }));
  assert.equal(wrongType.status, 415);
  assert.equal((await errorBody(wrongType)).code, OPENBOT_AG_UI_ERROR_CODES.contentType);

  const incomplete = await post(request(
    JSON.stringify(validInput({ runId: undefined })),
    { token: TOKEN, contentType: 'application/json' },
  ));
  assert.equal(incomplete.status, 400);
  assert.equal((await errorBody(incomplete)).code, OPENBOT_AG_UI_ERROR_CODES.invalidRequest);
  assert.equal(calls(), 0);
}

// Declared and semantic limits return stable 413 errors without spending provider quota.
{
  const { post, calls } = harness();
  const declared = await post(request('{}', {
    token: TOKEN,
    contentType: 'application/json',
    contentLength: String(OPENBOT_AG_UI_LIMITS.requestBytes + 1),
  }));
  assert.equal(declared.status, 413);
  assert.equal((await errorBody(declared)).code, OPENBOT_AG_UI_ERROR_CODES.bodyTooLarge);

  const actual = await post(request('x'.repeat(OPENBOT_AG_UI_LIMITS.requestBytes + 1), {
    token: TOKEN,
    contentType: 'application/json',
  }));
  assert.equal(actual.status, 413);
  assert.equal((await errorBody(actual)).code, OPENBOT_AG_UI_ERROR_CODES.bodyTooLarge);

  const schemaHeavy = validInput({
    tools: [{
      name: 'large_schema',
      parameters: { type: 'object', description: 'x'.repeat(OPENBOT_AG_UI_LIMITS.toolSchemaBytes) },
    }],
  });
  const schemaResponse = await post(request(JSON.stringify(schemaHeavy), {
    token: TOKEN,
    contentType: 'application/json',
  }));
  assert.equal(schemaResponse.status, 413);
  assert.equal((await errorBody(schemaResponse)).code, OPENBOT_AG_UI_ERROR_CODES.limitExceeded);
  assert.equal(calls(), 0);
}

// Text streams chronologically and retains the sandbox/browser restrictions.
{
  const secretPrompt = 'private-user-message';
  const { post, diagnostics, calls } = harness(async (input) => {
    assert.equal(input.permissionMode, 'default');
    assert.equal(input.providerBrowserAccess, 'disabled');
    assert.equal(input.cwd, '/tmp/openbot-ag-ui-test');
    assert.match(input.systemPrompt || '', /no tools in this conversation/i);
    input.onDelta?.('Hello ');
    input.onDelta?.('world');
  });
  const response = await post(request(JSON.stringify(validInput({
    messages: [
      { role: 'system', content: 'Answer briefly.' },
      { role: 'user', content: secretPrompt },
    ],
  })), { token: TOKEN, contentType: 'application/json' }));
  const events = await sseEvents(response);
  assert.deepEqual(events.map((event) => event.type), [
    'RUN_STARTED',
    'TEXT_MESSAGE_START',
    'TEXT_MESSAGE_CONTENT',
    'TEXT_MESSAGE_CONTENT',
    'TEXT_MESSAGE_END',
    'RUN_FINISHED',
  ]);
  assert.equal(events[2].delta, 'Hello ');
  assert.equal(events[3].delta, 'world');
  assert.equal(calls(), 1);
  assert.equal(JSON.stringify(diagnostics).includes(secretPrompt), false);
}

// A frontend tool request is emitted exactly once and never leaks into text.
{
  const { post, diagnostics } = harness(async (input) => {
    assert.match(input.prompt, /computer_navigate/);
    assert.match(input.prompt, /Assistant called tool computer_navigate/);
    assert.match(input.prompt, /Tool result: opened/);
    input.onDelta?.('TOOL_');
    input.onDelta?.('CALL: {"tool":"computer_navigate","args":{"url":"https://example.com"}}');
  });
  const response = await post(request(JSON.stringify(validInput({
    messages: [
      { role: 'user', content: 'Open the page' },
      {
        role: 'assistant',
        toolCalls: [{
          id: 'prior-call',
          type: 'function',
          function: { name: 'computer_navigate', arguments: '{"url":"https://example.com"}' },
        }],
      },
      { role: 'tool', toolCallId: 'prior-call', content: 'opened' },
      { role: 'user', content: 'Continue' },
    ],
    tools: [{
      name: 'computer_navigate',
      description: 'Open a visible page',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    }],
  })), { token: TOKEN, contentType: 'application/json' }));
  const events = await sseEvents(response);
  assert.deepEqual(events.map((event) => event.type), [
    'RUN_STARTED',
    'TOOL_CALL_START',
    'TOOL_CALL_ARGS',
    'TOOL_CALL_END',
    'RUN_FINISHED',
  ]);
  assert.equal(events[1].toolCallName, 'computer_navigate');
  assert.deepEqual(JSON.parse(String(events[2].delta)), { url: 'https://example.com' });
  assert.equal(diagnostics.at(-1)?.event, 'run_finished');
}

// Raw provider failures are replaced by one stable public stream error.
{
  const rawFailure = 'secret token at /Users/private/provider.json';
  const { post, diagnostics } = harness(async () => { throw new Error(rawFailure); });
  const response = await post(request(JSON.stringify(validInput()), {
    token: TOKEN,
    contentType: 'application/json',
  }));
  const text = await response.text();
  assert.equal(text.includes(rawFailure), false);
  const events = text.split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)));
  assert.deepEqual(events.map((event) => event.type), ['RUN_STARTED', 'RUN_ERROR']);
  assert.equal(events[1].code, OPENBOT_AG_UI_ERROR_CODES.providerError);
  assert.equal(JSON.stringify(diagnostics).includes(rawFailure), false);
}

// Transport cancellation aborts only this ephemeral run and has its own code.
{
  const controller = new AbortController();
  const { post } = harness((input) => new Promise((_, reject) => {
    const abort = () => {
      const error = new Error('private interrupt detail');
      error.name = 'InterruptError';
      reject(error);
    };
    if (input.signal?.aborted) abort();
    else input.signal?.addEventListener('abort', abort, { once: true });
  }));
  const response = await post(request(JSON.stringify(validInput()), {
    token: TOKEN,
    contentType: 'application/json',
    signal: controller.signal,
  }));
  controller.abort();
  const events = await sseEvents(response);
  assert.deepEqual(events.map((event) => event.type), ['RUN_STARTED', 'RUN_ERROR']);
  assert.equal(events[1].code, OPENBOT_AG_UI_ERROR_CODES.runAborted);
  assert.equal(events.some((event) => event.type === 'RUN_FINISHED'), false);
}

// The real diagnostic writer is owner-only, bounded, and contains lifecycle metadata only.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-openbot-ag-ui-'));
  const previous = process.env.CORTEX_OPENBOT_DIR;
  process.env.CORTEX_OPENBOT_DIR = root;
  try {
    const { openbotAgUiRuntime } = await import('../lib/openbot-ag-ui/runtime');
    for (let index = 0; index < 205; index += 1) {
      openbotAgUiRuntime.noteRun({
        event: 'run_finished',
        runId: `runtime-${index}`,
        outcome: 'text',
      });
    }
    const file = path.join(root, 'data', 'agui-runs.jsonl');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    assert.equal(lines.length, 200);
    assert.equal(lines.some((line) => /prompt|systemPrompt|provider reply|tool arguments/i.test(line)), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    if (previous === undefined) delete process.env.CORTEX_OPENBOT_DIR;
    else process.env.CORTEX_OPENBOT_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

console.log('verify-openbot-ag-ui: PASS');
