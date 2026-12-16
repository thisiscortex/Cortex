import { randomUUID } from 'crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import {
  fetchLocalModels,
  localChatCompletionsUrl,
  localRequestHeaders,
  type LocalLlmSettings,
} from '@/lib/local-llm';

interface LocalLlmAdapterOptions {
  settings: LocalLlmSettings;
  model?: string;
}

interface LocalLlmAdapter {
  baseUrl: string;
  close(): Promise<void>;
}

type ChatMessage = Record<string, any>;

export interface LocalRecoveredToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

const histories = new Map<string, ChatMessage[]>();
const MCP_NAMESPACE_PREFIX = 'mcp__';
/**
 * Namespaces whose full catalog does not fit a local model's context: Cortex's
 * own server alone is ~18k tokens of schema, resent on every request. A
 * namespace absent from this map is forwarded whole.
 */
const NAMESPACE_TOOL_ALLOWLIST: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  mcp__cortex: new Set([
    'capability_snapshot',
    'browser_act',
    'browser_command',
    'browser_context',
    'browser_inject',
    'browser_navigate',
    'browser_read',
    'browser_status',
    'browser_upload_file',
  ]),
});
const WINDOWS_TEXT_TOOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  execute_phone_call: 'call_direct_number_from_user_message',
});

export async function startLocalLlmAdapter(options: LocalLlmAdapterOptions): Promise<LocalLlmAdapter> {
  const server = createServer((req, res) => {
    handleRequest(req, res, options).catch((error) => {
      writeErrorResponse(res, error);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    await closeServer(server);
    throw new Error('Could not start local LLM adapter');
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => closeServer(server),
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: LocalLlmAdapterOptions,
): Promise<void> {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    const models = await fetchLocalModels({
      baseUrl: options.settings.baseUrl,
      apiKey: options.settings.apiKey,
      timeoutMs: 8_000,
    }).catch(() => options.settings.cachedModels || []);
    writeJson(res, 200, {
      object: 'list',
      data: models.map((id) => ({ id, object: 'model', owned_by: 'local' })),
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/responses') {
    const body = JSON.parse(await readBody(req) || '{}');
    await handleResponsesRequest(res, body, options);
    return;
  }

  writeJson(res, 404, { error: 'Not found' });
}

async function handleResponsesRequest(
  res: ServerResponse,
  body: any,
  options: LocalLlmAdapterOptions,
): Promise<void> {
  const responseId = `resp_${randomUUID()}`;
  const baseHistory = typeof body.previous_response_id === 'string'
    ? cloneMessages(histories.get(body.previous_response_id) || [])
    : [];
  const inputMessages = responsesInputToChatMessages(body);
  const messages = baseHistory.length ? baseHistory.concat(inputMessages) : inputMessages;
  const { tools, routes } = options.settings.supportsTools === true
    ? responsesToolsToChatTools(body.tools)
    : { tools: [], routes: new Map<string, ToolRoute>() };
  const model = typeof body.model === 'string' && body.model ? body.model : options.model;
  if (!model) throw Object.assign(new Error('No local model selected'), { status: 400 });

  const started = Date.now();
  const responseBase = {
    id: responseId,
    object: 'response',
    created_at: Math.floor(started / 1000),
    model,
    status: 'in_progress',
    output: [],
    parallel_tool_calls: true,
  };

  if (body.stream === false) {
    const result = await runChatCompletion({ options, model, messages, tools });
    const output = responseOutputFromChat(result, routes);
    histories.set(responseId, messages.concat(historyAssistantFromChat(result)));
    writeJson(res, 200, { ...responseBase, status: 'completed', output });
    return;
  }

  writeSseHeaders(res);
  writeSse(res, 'response.created', { type: 'response.created', response: responseBase });

  const streamer = createResponsesStreamer(res, responseId, responseBase, routes);
  let result: { text: string; toolCalls: any[] };
  try {
    result = await runChatCompletion({
      options,
      model,
      messages,
      tools,
      onTextDelta: streamer.textDelta,
    });
  } catch (error) {
    writeStreamingError(res, responseBase, error);
    return;
  }
  const output = streamer.finish(result);
  histories.set(responseId, messages.concat(historyAssistantFromChat(result)));
  writeSse(res, 'response.completed', {
    type: 'response.completed',
    response: { ...responseBase, status: 'completed', output },
  });
  res.end();
}

function responsesInputToChatMessages(body: any): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (typeof body.instructions === 'string' && body.instructions.trim()) {
    out.push({ role: 'system', content: body.instructions });
  }
  appendResponsesInput(out, body.input);
  if (!out.length) out.push({ role: 'user', content: '' });
  return out;
}

function appendResponsesInput(out: ChatMessage[], input: any): void {
  if (typeof input === 'string') {
    out.push({ role: 'user', content: input });
    return;
  }
  if (!Array.isArray(input)) return;
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call_output') {
      out.push({
        role: 'tool',
        tool_call_id: item.call_id || item.id,
        content: stringifyToolOutput(item.output),
      });
      continue;
    }
    if (item.type === 'function_call' && typeof item.name === 'string') {
      const call = {
        id: item.call_id || item.id,
        type: 'function',
        function: {
          name: chatToolName(item.namespace, item.name),
          arguments: typeof item.arguments === 'string' ? item.arguments : '{}',
        },
      };
      // Chat completions carries calls on the assistant message that made them.
      const previous = out[out.length - 1];
      if (previous?.role === 'assistant') (previous.tool_calls ??= []).push(call);
      else out.push({ role: 'assistant', content: null, tool_calls: [call] });
      continue;
    }
    const role = chatRole(item.role);
    if (role) {
      out.push({ role, content: contentText(item.content ?? item.text ?? item) });
    }
  }
}

/** How Codex addresses a tool that was flattened into one chat function name. */
type ToolRoute = { namespace: string; name: string };

function chatToolName(namespace: unknown, name: string): string {
  return typeof namespace === 'string' && namespace ? `${namespace}__${name}` : name;
}

function responsesToolsToChatTools(value: any): { tools: any[]; routes: Map<string, ToolRoute> } {
  const tools: any[] = [];
  const routes = new Map<string, ToolRoute>();
  const add = (tool: any, namespace?: string) => {
    if (!tool || typeof tool !== 'object') return;
    const fn = tool.function && typeof tool.function === 'object' ? tool.function : tool;
    if (typeof fn.name !== 'string' || !fn.name) return;
    const name = chatToolName(namespace, fn.name);
    if (namespace) routes.set(name, { namespace, name: fn.name });
    tools.push({
      type: 'function',
      function: {
        name,
        description: typeof fn.description === 'string' ? fn.description : '',
        parameters: fn.parameters && typeof fn.parameters === 'object'
          ? fn.parameters
          : { type: 'object', properties: {} },
      },
    });
  };
  for (const tool of Array.isArray(value) ? value : []) {
    // Codex groups each MCP server's tools under one `namespace` entry.
    if (tool?.type === 'namespace' && typeof tool.name === 'string'
      && tool.name.startsWith(MCP_NAMESPACE_PREFIX) && Array.isArray(tool.tools)) {
      const allowed = NAMESPACE_TOOL_ALLOWLIST[tool.name];
      for (const child of tool.tools) {
        if (!allowed || allowed.has(child?.name)) add(child, tool.name);
      }
      continue;
    }
    add(tool);
  }
  return { tools, routes };
}

async function runChatCompletion({
  options,
  model,
  messages,
  tools,
  onTextDelta,
}: {
  options: LocalLlmAdapterOptions;
  model: string;
  messages: ChatMessage[];
  tools: any[];
  onTextDelta?: (delta: string) => void;
}): Promise<{ text: string; toolCalls: any[] }> {
  const payload: any = {
    model,
    messages,
    stream: true,
  };
  if (tools.length) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  const res = await fetch(localChatCompletionsUrl(options.settings.baseUrl), {
    method: 'POST',
    headers: localRequestHeaders(options.settings.apiKey, true),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(
      new Error(`Local LLM chat request failed with HTTP ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`),
      { status: 502 },
    );
  }

  const contentType = res.headers.get('content-type') || '';
  const allowWindowsTextRecovery = process.platform === 'win32';
  const result = contentType.includes('text/event-stream')
    ? await chatResultFromSse(res, allowWindowsTextRecovery ? undefined : onTextDelta)
    : chatResultFromJson(await res.json(), allowWindowsTextRecovery ? undefined : onTextDelta);
  const recovered = allowWindowsTextRecovery && result.toolCalls.length === 0
    ? recoverWindowsTextToolCall(result.text, tools)
    : null;
  if (recovered) return { text: '', toolCalls: [recovered] };
  if (allowWindowsTextRecovery && result.text) onTextDelta?.(result.text);
  return result;
}

async function chatResultFromSse(
  res: Response,
  onTextDelta?: (delta: string) => void,
): Promise<{ text: string; toolCalls: any[] }> {
  const reader = res.body?.getReader();
  if (!reader) return { text: '', toolCalls: [] };

  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  const toolCalls = new Map<number, { id?: string; name?: string; arguments: string }>();

  const handleData = (data: string) => {
    if (!data || data === '[DONE]') return;
    let payload: any;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    for (const choice of payload.choices || []) {
      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        onTextDelta?.(delta.content);
      }
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        // Local servers sometimes emit reasoning separately. Codex app-server
        // does not need it for transcript assembly, so it is intentionally not
        // forwarded as visible assistant text.
      }
      for (const call of delta.tool_calls || []) {
        const index = typeof call.index === 'number' ? call.index : toolCalls.size;
        const existing = toolCalls.get(index) || { arguments: '' };
        if (typeof call.id === 'string') existing.id = call.id;
        if (typeof call.function?.name === 'string') existing.name = call.function.name;
        if (typeof call.function?.arguments === 'string') existing.arguments += call.function.arguments;
        toolCalls.set(index, existing);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() || '';
    for (const event of events) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      handleData(data);
    }
  }
  if (buffer.trim()) {
    const data = buffer
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    handleData(data);
  }

  return {
    text,
    toolCalls: [...toolCalls.values()]
      .filter((call) => call.name)
      .map((call) => ({
        id: call.id || `call_${randomUUID()}`,
        type: 'function',
        function: { name: call.name, arguments: call.arguments || '{}' },
      })),
  };
}

function chatResultFromJson(data: any, onTextDelta?: (delta: string) => void): { text: string; toolCalls: any[] } {
  const message = data?.choices?.[0]?.message || {};
  const text = typeof message.content === 'string' ? message.content : '';
  if (text) onTextDelta?.(text);
  return {
    text,
    toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
  };
}

export function recoverWindowsTextToolCall(
  text: string,
  tools: any[],
  platform = process.platform,
): LocalRecoveredToolCall | null {
  if (platform !== 'win32') return null;
  const parsed = parseTextToolCall(text);
  if (!parsed) return null;
  const allowedNames = new Set(
    (Array.isArray(tools) ? tools : [])
      .map((tool) => {
        const fn = tool?.function && typeof tool.function === 'object' ? tool.function : tool;
        return typeof fn?.name === 'string' ? fn.name : null;
      })
      .filter((name): name is string => !!name),
  );
  const canonicalName = allowedNames.has(parsed.name)
    ? parsed.name
    : WINDOWS_TEXT_TOOL_ALIASES[parsed.name];
  if (!canonicalName || !allowedNames.has(canonicalName)) return null;
  const argumentsJson = parsed.name === 'execute_phone_call'
    && canonicalName === 'call_direct_number_from_user_message'
    ? '{}'
    : normalizeToolArguments(parsed.arguments);
  if (!argumentsJson) return null;
  return {
    id: `call_${randomUUID()}`,
    type: 'function',
    function: { name: canonicalName, arguments: argumentsJson },
  };
}

function parseTextToolCall(text: string): { name: string; arguments: unknown } | null {
  const trimmed = text.trim();
  const candidates = [trimmed, fencedJsonBody(trimmed)];
  const tagged = trimmed.match(/^<tool_call>\s*([\s\S]*?)\s*<\/tool_call>$/i)?.[1]?.trim();
  if (tagged) candidates.push(tagged);
  for (const candidate of candidates) {
    if (!candidate) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    const value = parsed as Record<string, unknown>;
    if (typeof value.name !== 'string' || !Object.prototype.hasOwnProperty.call(value, 'arguments')) continue;
    return { name: value.name.trim(), arguments: value.arguments };
  }
  return null;
}

function fencedJsonBody(text: string): string | null {
  const match = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (!match) return null;
  const body = match[1].trim();
  return body || null;
}

function normalizeToolArguments(value: unknown): string | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return JSON.stringify(value);
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? JSON.stringify(parsed) : null;
  } catch {
    return null;
  }
}

function createResponsesStreamer(
  res: ServerResponse,
  responseId: string,
  responseBase: any,
  routes: ReadonlyMap<string, ToolRoute>,
) {
  const messageId = `msg_${randomUUID()}`;
  let textStarted = false;
  let text = '';

  const ensureText = () => {
    if (textStarted) return;
    textStarted = true;
    writeSse(res, 'response.output_item.added', {
      type: 'response.output_item.added',
      output_index: 0,
      item: { id: messageId, type: 'message', status: 'in_progress', role: 'assistant', content: [] },
    });
    writeSse(res, 'response.content_part.added', {
      type: 'response.content_part.added',
      item_id: messageId,
      output_index: 0,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] },
    });
  };

  const textDelta = (delta: string) => {
    if (!delta) return;
    ensureText();
    text += delta;
    writeSse(res, 'response.output_text.delta', {
      type: 'response.output_text.delta',
      item_id: messageId,
      output_index: 0,
      content_index: 0,
      delta,
    });
  };

  const finish = (result: { text: string; toolCalls: any[] }) => {
    const output: any[] = [];
    if (textStarted || result.text) {
      if (!textStarted) ensureText();
      text = text || result.text || '';
      const part = { type: 'output_text', text, annotations: [] };
      const item = {
        id: messageId,
        type: 'message',
        status: 'completed',
        role: 'assistant',
        content: [part],
      };
      writeSse(res, 'response.output_text.done', {
        type: 'response.output_text.done',
        item_id: messageId,
        output_index: 0,
        content_index: 0,
        text,
      });
      writeSse(res, 'response.content_part.done', {
        type: 'response.content_part.done',
        item_id: messageId,
        output_index: 0,
        content_index: 0,
        part,
      });
      writeSse(res, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: 0,
        item,
      });
      output.push(item);
    }

    for (const call of normalizeToolCalls(result.toolCalls)) {
      const item = {
        id: `fc_${randomUUID()}`,
        type: 'function_call',
        status: 'completed',
        call_id: call.id,
        ...(routes.get(call.name) ?? { name: call.name }),
        arguments: call.arguments,
      };
      const outputIndex = output.length;
      writeSse(res, 'response.output_item.added', {
        type: 'response.output_item.added',
        output_index: outputIndex,
        item: { ...item, status: 'in_progress', arguments: '' },
      });
      if (item.arguments) {
        writeSse(res, 'response.function_call_arguments.delta', {
          type: 'response.function_call_arguments.delta',
          item_id: item.id,
          output_index: outputIndex,
          delta: item.arguments,
        });
      }
      writeSse(res, 'response.function_call_arguments.done', {
        type: 'response.function_call_arguments.done',
        item_id: item.id,
        output_index: outputIndex,
        arguments: item.arguments,
      });
      writeSse(res, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: outputIndex,
        item,
      });
      output.push(item);
    }

    responseBase.output = output;
    return output;
  };

  return { textDelta, finish };
}

function responseOutputFromChat(
  result: { text: string; toolCalls: any[] },
  routes: ReadonlyMap<string, ToolRoute>,
): any[] {
  const output: any[] = [];
  if (result.text) {
    output.push({
      id: `msg_${randomUUID()}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: result.text, annotations: [] }],
    });
  }
  for (const call of normalizeToolCalls(result.toolCalls)) {
    output.push({
      id: `fc_${randomUUID()}`,
      type: 'function_call',
      status: 'completed',
      call_id: call.id,
      ...(routes.get(call.name) ?? { name: call.name }),
      arguments: call.arguments,
    });
  }
  return output;
}

function historyAssistantFromChat(result: { text: string; toolCalls: any[] }): ChatMessage[] {
  const calls = normalizeToolCalls(result.toolCalls).map((call) => ({
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: call.arguments },
  }));
  if (calls.length) {
    return [{ role: 'assistant', content: result.text || null, tool_calls: calls }];
  }
  return [{ role: 'assistant', content: result.text || '' }];
}

function normalizeToolCalls(calls: any[]): Array<{ id: string; name: string; arguments: string }> {
  return (Array.isArray(calls) ? calls : [])
    .map((call) => {
      const name = typeof call?.function?.name === 'string' ? call.function.name : undefined;
      if (!name) return null;
      const args = typeof call.function.arguments === 'string'
        ? call.function.arguments
        : JSON.stringify(call.function.arguments || {});
      return {
        id: typeof call.id === 'string' && call.id ? call.id : `call_${randomUUID()}`,
        name,
        arguments: args || '{}',
      };
    })
    .filter((call): call is { id: string; name: string; arguments: string } => !!call);
}

function chatRole(value: unknown): 'system' | 'user' | 'assistant' | null {
  return value === 'system' || value === 'user' || value === 'assistant' ? value : null;
}

function contentText(value: any): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(contentText).join('');
  if (!value || typeof value !== 'object') return '';
  if (typeof value.text === 'string') return value.text;
  if (typeof value.input_text === 'string') return value.input_text;
  if (typeof value.output_text === 'string') return value.output_text;
  if (value.type === 'input_text' && typeof value.text === 'string') return value.text;
  return '';
}

function stringifyToolOutput(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value ?? '');
  } catch {
    return String(value ?? '');
  }
}

function cloneMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => JSON.parse(JSON.stringify(message)));
}

function writeSseHeaders(res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
}

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function writeErrorResponse(res: ServerResponse, error: any): void {
  if (res.writableEnded) return;
  const message = error?.message || 'Local LLM adapter failed';
  if (res.headersSent) {
    writeSse(res, 'error', { type: 'error', error: { message } });
    res.end();
    return;
  }
  writeJson(res, error?.status || 500, { error: message });
}

function writeStreamingError(res: ServerResponse, responseBase: any, error: any): void {
  const message = error?.message || 'Local LLM adapter failed';
  const failed = {
    ...responseBase,
    status: 'failed',
    error: { message },
  };
  writeSse(res, 'response.failed', {
    type: 'response.failed',
    response: failed,
  });
  writeSse(res, 'error', {
    type: 'error',
    error: { message },
  });
  res.end();
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
