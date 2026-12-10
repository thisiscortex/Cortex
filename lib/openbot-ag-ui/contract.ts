export const OPENBOT_AG_UI_LIMITS = {
  requestBytes: 1_000_000,
  idBytes: 256,
  messages: 100,
  messageBytes: 200_000,
  messageContentParts: 256,
  totalMessageBytes: 750_000,
  messageToolCalls: 16,
  totalMessageToolCalls: 128,
  toolCallArgumentBytes: 200_000,
  tools: 64,
  toolNameBytes: 128,
  toolDescriptionBytes: 4_000,
  toolSchemaBytes: 64_000,
  totalToolSchemaBytes: 256_000,
  contextItems: 64,
} as const;

export const OPENBOT_AG_UI_ERROR_CODES = {
  unauthorized: 'openbot_ag_ui_unauthorized',
  contentType: 'openbot_ag_ui_content_type',
  bodyTooLarge: 'openbot_ag_ui_body_too_large',
  invalidJson: 'openbot_ag_ui_invalid_json',
  invalidRequest: 'openbot_ag_ui_invalid_request',
  limitExceeded: 'openbot_ag_ui_limit_exceeded',
  runAborted: 'openbot_ag_ui_run_aborted',
  providerError: 'openbot_ag_ui_provider_error',
} as const;

export type OpenbotAgUiErrorCode = typeof OPENBOT_AG_UI_ERROR_CODES[keyof typeof OPENBOT_AG_UI_ERROR_CODES];
export type OpenbotAgUiRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool';

export interface OpenbotAgUiToolCall {
  id?: string;
  function: { name: string; arguments: string };
}

export interface OpenbotAgUiMessage {
  role: OpenbotAgUiRole;
  content: string;
  toolCalls: OpenbotAgUiToolCall[];
  toolCallId?: string;
}

export interface OpenbotAgUiTool {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface OpenbotAgUiRunInput {
  threadId: string;
  runId: string;
  messages: OpenbotAgUiMessage[];
  tools: OpenbotAgUiTool[];
  bodyBytes: number;
}

export class OpenbotAgUiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: OpenbotAgUiErrorCode,
  ) {
    super(message);
    this.name = 'OpenbotAgUiRequestError';
  }
}

const ROLES = new Set<OpenbotAgUiRole>(['system', 'developer', 'user', 'assistant', 'tool']);
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

function invalid(message: string): never {
  throw new OpenbotAgUiRequestError(message, 400, OPENBOT_AG_UI_ERROR_CODES.invalidRequest);
}

function overLimit(message: string): never {
  throw new OpenbotAgUiRequestError(message, 413, OPENBOT_AG_UI_ERROR_CODES.limitExceeded);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function boundedString(value: unknown, label: string, maxBytes: number, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) invalid(`${label} must be a non-empty string.`);
  if (Buffer.byteLength(value) > maxBytes) overLimit(`${label} exceeds its byte limit.`);
  return value;
}

function contentText(value: unknown, label: string, allowMissing: boolean): string {
  if ((value === null || value === undefined) && allowMissing) return '';
  if (typeof value === 'string') return boundedString(value, label, OPENBOT_AG_UI_LIMITS.messageBytes, true);
  if (!Array.isArray(value)) invalid(`${label} must be text or an array of text parts.`);
  if (value.length > OPENBOT_AG_UI_LIMITS.messageContentParts) overLimit(`${label} contains too many text parts.`);
  const text = value.map((part, index) => {
    const item = record(part, `${label}[${index}]`);
    if (item.type !== undefined && item.type !== 'text') invalid(`${label}[${index}] is not a supported text part.`);
    return boundedString(item.text, `${label}[${index}].text`, OPENBOT_AG_UI_LIMITS.messageBytes, true);
  }).join('');
  if (Buffer.byteLength(text) > OPENBOT_AG_UI_LIMITS.messageBytes) overLimit(`${label} exceeds its byte limit.`);
  return text;
}

function parseToolCalls(value: unknown, label: string): OpenbotAgUiToolCall[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid(`${label} must be an array.`);
  if (value.length > OPENBOT_AG_UI_LIMITS.messageToolCalls) overLimit(`${label} contains too many tool calls.`);
  return value.map((candidate, index) => {
    const call = record(candidate, `${label}[${index}]`);
    const fn = record(call.function, `${label}[${index}].function`);
    const name = boundedString(fn.name, `${label}[${index}].function.name`, OPENBOT_AG_UI_LIMITS.toolNameBytes);
    if (!TOOL_NAME.test(name)) invalid(`${label}[${index}].function.name is invalid.`);
    const args = boundedString(
      fn.arguments ?? '{}',
      `${label}[${index}].function.arguments`,
      OPENBOT_AG_UI_LIMITS.toolCallArgumentBytes,
      true,
    );
    try {
      const parsed = JSON.parse(args || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid(`${label}[${index}] arguments must encode an object.`);
    } catch (error) {
      if (error instanceof OpenbotAgUiRequestError) throw error;
      invalid(`${label}[${index}] arguments must be valid JSON.`);
    }
    return {
      ...(call.id === undefined ? {} : {
        id: boundedString(call.id, `${label}[${index}].id`, OPENBOT_AG_UI_LIMITS.idBytes),
      }),
      function: { name, arguments: args || '{}' },
    };
  });
}

function parseMessage(value: unknown, index: number): OpenbotAgUiMessage {
  const label = `messages[${index}]`;
  const message = record(value, label);
  if (typeof message.role !== 'string' || !ROLES.has(message.role as OpenbotAgUiRole)) {
    invalid(`${label}.role is unsupported.`);
  }
  const role = message.role as OpenbotAgUiRole;
  const toolCalls = parseToolCalls(message.toolCalls, `${label}.toolCalls`);
  if (role !== 'assistant' && toolCalls.length) invalid(`${label}.toolCalls is valid only for assistant messages.`);
  const content = contentText(message.content, `${label}.content`, role === 'assistant' && toolCalls.length > 0);
  if (!content && !toolCalls.length) invalid(`${label} must contain text or a tool call.`);
  const toolCallId = message.toolCallId === undefined
    ? undefined
    : boundedString(message.toolCallId, `${label}.toolCallId`, OPENBOT_AG_UI_LIMITS.idBytes);
  if (role === 'tool' && !toolCallId) invalid(`${label}.toolCallId is required for tool results.`);
  if (role !== 'tool' && toolCallId) invalid(`${label}.toolCallId is valid only for tool results.`);
  return { role, content, toolCalls, ...(toolCallId ? { toolCallId } : {}) };
}

function parseTool(value: unknown, index: number, seen: Set<string>): OpenbotAgUiTool {
  const label = `tools[${index}]`;
  const tool = record(value, label);
  const name = boundedString(tool.name, `${label}.name`, OPENBOT_AG_UI_LIMITS.toolNameBytes);
  if (!TOOL_NAME.test(name) || seen.has(name)) invalid(`${label}.name is invalid or duplicated.`);
  seen.add(name);
  const description = tool.description === undefined
    ? undefined
    : boundedString(tool.description, `${label}.description`, OPENBOT_AG_UI_LIMITS.toolDescriptionBytes, true);
  let parameters: unknown;
  if (tool.parameters !== undefined) {
    parameters = tool.parameters;
    let encoded: string;
    try { encoded = JSON.stringify(parameters); } catch { invalid(`${label}.parameters is not serializable.`); }
    if (encoded === undefined) invalid(`${label}.parameters is not serializable.`);
    if (Buffer.byteLength(encoded) > OPENBOT_AG_UI_LIMITS.toolSchemaBytes) overLimit(`${label}.parameters exceeds its byte limit.`);
  }
  return {
    name,
    ...(description === undefined ? {} : { description }),
    ...(tool.parameters === undefined ? {} : { parameters }),
  };
}

export function parseOpenbotAgUiInput(value: unknown, bodyBytes: number): OpenbotAgUiRunInput {
  const input = record(value, 'request');
  const threadId = boundedString(input.threadId, 'threadId', OPENBOT_AG_UI_LIMITS.idBytes);
  const runId = boundedString(input.runId, 'runId', OPENBOT_AG_UI_LIMITS.idBytes);
  if (!Array.isArray(input.messages) || input.messages.length < 1) invalid('messages must contain at least one entry.');
  if (input.messages.length > OPENBOT_AG_UI_LIMITS.messages) overLimit('messages contains too many entries.');
  const messages = input.messages.map(parseMessage);
  const totalMessageBytes = messages.reduce((sum, message) => sum + Buffer.byteLength(message.content), 0);
  if (totalMessageBytes > OPENBOT_AG_UI_LIMITS.totalMessageBytes) overLimit('messages exceeds the total text byte limit.');
  const totalToolCalls = messages.reduce((sum, message) => sum + message.toolCalls.length, 0);
  if (totalToolCalls > OPENBOT_AG_UI_LIMITS.totalMessageToolCalls) overLimit('messages contains too many historical tool calls.');

  const rawTools = input.tools === undefined ? [] : input.tools;
  if (!Array.isArray(rawTools)) invalid('tools must be an array.');
  if (rawTools.length > OPENBOT_AG_UI_LIMITS.tools) overLimit('tools contains too many entries.');
  const seenTools = new Set<string>();
  const tools = rawTools.map((tool, index) => parseTool(tool, index, seenTools));
  const totalSchemaBytes = tools.reduce(
    (sum, tool) => sum + Buffer.byteLength(JSON.stringify(tool.parameters === undefined ? {} : tool.parameters)),
    0,
  );
  if (totalSchemaBytes > OPENBOT_AG_UI_LIMITS.totalToolSchemaBytes) overLimit('tools exceeds the total schema byte limit.');
  if (input.context !== undefined) {
    if (!Array.isArray(input.context)) invalid('context must be an array.');
    if (input.context.length > OPENBOT_AG_UI_LIMITS.contextItems) overLimit('context exceeds the supported item limit.');
  }
  return { threadId, runId, messages, tools, bodyBytes };
}

async function boundedBody(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get('content-length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > OPENBOT_AG_UI_LIMITS.requestBytes) {
    throw new OpenbotAgUiRequestError('Request body is too large.', 413, OPENBOT_AG_UI_ERROR_CODES.bodyTooLarge);
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > OPENBOT_AG_UI_LIMITS.requestBytes) {
        await reader.cancel().catch(() => undefined);
        throw new OpenbotAgUiRequestError('Request body is too large.', 413, OPENBOT_AG_UI_ERROR_CODES.bodyTooLarge);
      }
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (error instanceof OpenbotAgUiRequestError) throw error;
    if (request.signal.aborted) {
      throw new OpenbotAgUiRequestError('The run was cancelled.', 499, OPENBOT_AG_UI_ERROR_CODES.runAborted);
    }
    throw new OpenbotAgUiRequestError('Request body could not be read.', 400, OPENBOT_AG_UI_ERROR_CODES.invalidRequest);
  }
  return Buffer.concat(chunks, bytes);
}

export async function readOpenbotAgUiRequest(request: Request): Promise<OpenbotAgUiRunInput> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new OpenbotAgUiRequestError(
      'Content-Type must be application/json.',
      415,
      OPENBOT_AG_UI_ERROR_CODES.contentType,
    );
  }
  const body = await boundedBody(request);
  let raw: unknown;
  try { raw = JSON.parse(Buffer.from(body).toString('utf8')); } catch {
    throw new OpenbotAgUiRequestError('Invalid JSON body.', 400, OPENBOT_AG_UI_ERROR_CODES.invalidJson);
  }
  return parseOpenbotAgUiInput(raw, body.byteLength);
}
