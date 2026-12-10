import type { OpenbotAgUiMessage, OpenbotAgUiTool } from './contract';

export const OPENBOT_TOOL_SENTINEL = 'TOOL_CALL:';
const MAX_HELD_REPLY_BYTES = 256_000;

export function buildOpenbotAgUiPrompt(messages: OpenbotAgUiMessage[]): { prompt: string; systemPrompt?: string } {
  const system: string[] = [];
  const turns: string[] = [];
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') {
      if (message.content.trim()) system.push(message.content.trim());
      continue;
    }
    if (message.role === 'tool') {
      turns.push(`Tool result: ${message.content.trim() || '(no output)'}`);
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls.length) {
      for (const call of message.toolCalls) {
        turns.push(`Assistant called tool ${call.function.name} with ${call.function.arguments}`);
      }
      continue;
    }
    if (message.content.trim()) {
      turns.push(`${message.role === 'assistant' ? 'Assistant' : 'User'}: ${message.content.trim()}`);
    }
  }
  return {
    prompt: turns.join('\n\n'),
    ...(system.length ? { systemPrompt: system.join('\n\n') } : {}),
  };
}

export function openbotAgUiToolInstructions(tools: OpenbotAgUiTool[]): string {
  if (!tools.length) {
    return [
      'You have no tools in this conversation.',
      'Do not browse the web, open pages, read or write files, or run commands yourself.',
      'Your own attempts run somewhere this person cannot see and are usually refused.',
      'If the request needs one of those actions, say plainly what you would need, and stop.',
    ].join('\n');
  }
  const catalogue = tools.map((tool) => {
    const parameters = tool.parameters && typeof tool.parameters === 'object' && !Array.isArray(tool.parameters)
      ? tool.parameters as Record<string, unknown>
      : undefined;
    const properties = parameters?.properties;
    const names = properties && typeof properties === 'object' && !Array.isArray(properties)
      ? Object.keys(properties)
      : [];
    const required = Array.isArray(parameters?.required)
      ? parameters.required.filter((value): value is string => typeof value === 'string')
      : [];
    const args = names.length
      ? names.map((name) => (required.includes(name) ? `${name} (required)` : name)).join(', ')
      : 'no arguments';
    return `- ${tool.name} — ${tool.description || 'no description'} | args: ${args}`;
  }).join('\n');
  return [
    'The tools below belong to this conversation, not to your own session.',
    'They are always available here. Nothing in your environment can disable them.',
    'Never say you cannot access one of them: ask for it using the exact format below.',
    '',
    'You can ask for one of these tools to be run on your behalf:',
    catalogue,
    '',
    `To call one, reply with NOTHING but ${OPENBOT_TOOL_SENTINEL} followed by JSON:`,
    `${OPENBOT_TOOL_SENTINEL} {"tool": "<name>", "args": { ... }}`,
    '',
    'Use one call per reply. Do not add a preamble or code fence.',
    'Never use your own browser, web access, shell, or file tools for something one of these tools can do.',
    'If no tool is needed, answer normally and do not mention this format.',
  ].join('\n');
}

export interface OpenbotAgUiParsedToolCall {
  name: string;
  args: string;
}

function parseToolCall(raw: string, tools: OpenbotAgUiTool[]): OpenbotAgUiParsedToolCall | null {
  let body = raw.trim();
  if (body.startsWith(OPENBOT_TOOL_SENTINEL)) body = body.slice(OPENBOT_TOOL_SENTINEL.length).trim();
  const fenced = body.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  if (fenced) body = fenced[1].trim();
  if (!body) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as { tool?: unknown; args?: unknown };
  if (typeof record.tool !== 'string' || !tools.some((tool) => tool.name === record.tool)) return null;
  if (record.args !== undefined && (!record.args || typeof record.args !== 'object' || Array.isArray(record.args))) return null;
  return { name: record.tool, args: JSON.stringify(record.args ?? {}) };
}

export class OpenbotAgUiReplyClassifier {
  private mode: 'undecided' | 'text' | 'tool' = 'undecided';
  private buffer = '';

  constructor(private readonly onText: (delta: string) => void) {}

  take(delta: string): void {
    if (this.mode === 'text') {
      this.onText(delta);
      return;
    }
    this.buffer += delta;
    if (Buffer.byteLength(this.buffer) > MAX_HELD_REPLY_BYTES) {
      this.mode = 'text';
      this.onText(this.buffer);
      this.buffer = '';
      return;
    }
    if (this.mode === 'tool') return;
    const lead = this.buffer.trimStart();
    if (!lead) return;
    if (lead.startsWith(OPENBOT_TOOL_SENTINEL)) {
      this.mode = 'tool';
      return;
    }
    if (lead.startsWith('{') || lead.startsWith('```') || OPENBOT_TOOL_SENTINEL.startsWith(lead)) return;
    this.mode = 'text';
    this.onText(this.buffer);
    this.buffer = '';
  }

  finish(tools: OpenbotAgUiTool[]):
    | { kind: 'tool'; call: OpenbotAgUiParsedToolCall }
    | { kind: 'text'; text: string }
    | { kind: 'empty' } {
    if (this.mode === 'text') return { kind: 'text', text: '' };
    const call = tools.length ? parseToolCall(this.buffer, tools) : null;
    if (call) return { kind: 'tool', call };
    if (this.buffer) return { kind: 'text', text: this.buffer };
    return { kind: 'empty' };
  }
}
