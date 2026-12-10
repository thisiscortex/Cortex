import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';

export const APP_AG_UI_MAX_BYTES = 2 * 1024 * 1024;
export type AppAgUiEvent = Record<string, unknown> & { type: string };
export interface AppAgUiTool { name: string; description: string; parameters: Record<string, unknown> }
export interface AppAgUiInput {
  threadId: string;
  runId: string;
  messages: Array<Record<string, unknown>>;
  tools: AppAgUiTool[];
}
export interface AppAgUiSelection { provider: EngineKind; model: string; reasoning: ReasoningLevel }
export interface AppAgUiResult {
  selection: AppAgUiSelection;
  text: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
}
export interface AppAgUiRunner {
  selection(): AppAgUiSelection;
  run(input: AppAgUiInput, signal: AbortSignal): Promise<AppAgUiResult>;
}
export class AppAgUiError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) { super(message); }
}
const fail = (message: string): never => { throw new AppAgUiError(message, 'app_ag_ui_invalid_request'); };
function text(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > max) return fail('Invalid ' + label + '.');
  return value;
}
export function parseAppAgUiInput(value: unknown): AppAgUiInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Expected an AG-UI request object.');
  if (Buffer.byteLength(JSON.stringify(value)) > APP_AG_UI_MAX_BYTES) throw new AppAgUiError('AG-UI request is too large.', 'app_ag_ui_body_too_large', 413);
  const raw = value as Record<string, unknown>;
  const threadId = text(raw.threadId, 256, 'threadId'), runId = text(raw.runId, 256, 'runId');
  if (!Array.isArray(raw.messages) || !raw.messages.length || raw.messages.length > 256) return fail('Invalid messages.');
  const messages = raw.messages.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail('Invalid message.');
    const m = item as Record<string, unknown>;
    if (!['system','developer','user','assistant','tool'].includes(String(m.role))) return fail('Unsupported message role.');
    if (Buffer.byteLength(JSON.stringify(m)) > 300000) return fail('Message exceeds its limit.');
    if (m.content !== null && m.content !== undefined && typeof m.content !== 'string' &&
        (!Array.isArray(m.content) || m.content.some((p: any) => p?.type !== 'text' || typeof p.text !== 'string')))
      return fail('Only text content is supported.');
    const calls = m.toolCalls ?? m.tool_calls;
    if (calls !== undefined && (!Array.isArray(calls) || calls.length > 32 || m.role !== 'assistant')) return fail('Invalid tool calls.');
    if (m.role === 'tool' && typeof (m.toolCallId ?? m.tool_call_id) !== 'string') return fail('Tool result must name its call.');
    if (!m.content && !(Array.isArray(calls) && calls.length)) return fail('Empty message.');
    // Preserve text/tool history only. No caller path, environment or authority.
    return { role: m.role, content: m.content ?? '', ...(calls ? { toolCalls: calls } : {}),
      ...(m.role === 'tool' ? { toolCallId: m.toolCallId ?? m.tool_call_id } : {}) };
  });
  const rawTools = raw.tools ?? [];
  if (!Array.isArray(rawTools) || rawTools.length > 1024) return fail('Invalid tools.');
  const seen = new Set<string>();
  const tools = rawTools.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail('Invalid tool.');
    const name = text(item.name, 128, 'tool name');
    if (!/^[A-Za-z0-9_.:-]+$/.test(name) || seen.has(name)) return fail('Invalid or duplicate tool name.');
    seen.add(name);
    const parameters = item.parameters ?? { type: 'object', properties: {} };
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || Buffer.byteLength(JSON.stringify(parameters)) > 65536)
      return fail('Invalid tool schema.');
    if (item.description !== undefined && (typeof item.description !== 'string' || Buffer.byteLength(item.description) > 16000))
      return fail('Invalid tool description.');
    const description = item.description ?? '';
    return { name, description, parameters };
  });
  return { threadId, runId, messages, tools };
}
export function appAgUiEvents(input: AppAgUiInput, result: AppAgUiResult): AppAgUiEvent[] {
  const messageId = 'message_' + input.runId;
  const events: AppAgUiEvent[] = [{ type: 'CUSTOM', name: 'cortex.provider', value: result.selection }];
  if (result.text) events.push(
    { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId, delta: result.text },
    { type: 'TEXT_MESSAGE_END', messageId });
  for (const call of result.toolCalls) events.push(
    { type: 'TOOL_CALL_START', toolCallId: call.id, toolCallName: call.name, parentMessageId: messageId },
    { type: 'TOOL_CALL_ARGS', toolCallId: call.id, delta: JSON.stringify(call.arguments) },
    { type: 'TOOL_CALL_END', toolCallId: call.id });
  events.push({ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId });
  return events;
}
