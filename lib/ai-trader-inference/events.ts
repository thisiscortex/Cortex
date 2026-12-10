import { AiTraderInferenceError } from './errors';

const FORBIDDEN_EVENT_RE = /(?:tool|function|shell|command|exec|mcp|web_search|browser|computer|file_change|apply_patch|subagent|agent_spawn|image_generation|skill|goal)/i;

export function rejectForbiddenEvent(event: unknown, allowedStructuredOutput = false): void {
  if (!event || typeof event !== 'object') return;
  const row = event as Record<string, any>;
  const candidates: string[] = [];
  const addPair = (type: unknown, name: unknown) => {
    if (allowedStructuredOutput && type === 'tool_use' && name === 'StructuredOutput') return;
    if (typeof type === 'string') candidates.push(type);
    if (typeof name === 'string') candidates.push(name);
  };
  addPair(row.type, row.name ?? row.tool_name);
  addPair(row.item?.type, row.item?.name);
  addPair(row.content_block?.type, row.content_block?.name);
  const blocks = [
    ...(Array.isArray(row.message?.content) ? row.message.content : []),
    ...(Array.isArray(row.content) ? row.content : []),
  ];
  for (const block of blocks) addPair(block?.type, block?.name);
  const forbidden = candidates.find((value) => FORBIDDEN_EVENT_RE.test(value));
  if (forbidden) {
    throw new AiTraderInferenceError('tool_attempted', 'The provider attempted a forbidden tool event.', { event: forbidden });
  }
}

export function parseSingleJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    throw new AiTraderInferenceError('invalid_output', 'Provider output was not one JSON object.');
  }
  try {
    const value = JSON.parse(trimmed);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object');
    return value;
  } catch {
    throw new AiTraderInferenceError('invalid_output', 'Provider output was not valid structured JSON.');
  }
}

export function jsonLines(text: string): unknown[] {
  const events: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch {
      throw new AiTraderInferenceError('invalid_output', 'Provider emitted a malformed JSON event.');
    }
  }
  return events;
}
