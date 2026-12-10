import { AiTraderInferenceError } from './errors';

const FORBIDDEN_EVENT_RE = /(?:tool|function|shell|command|exec|mcp|web_search|browser|computer|file_change|apply_patch|subagent|agent_spawn|image_generation|skill|goal)/i;

export function rejectForbiddenEvent(
  event: unknown,
  allowedStructuredOutput = false,
  /**
   * Ids of `StructuredOutput` calls already seen in this stream. Supply one Set
   * per parse so the harness's own schema round-trip can be recognised; omit it
   * and every `tool_result` is rejected, which is the correct default for an
   * adapter that expects no tool traffic at all.
   */
  structuredOutputCallIds?: Set<string>,
): void {
  if (!event || typeof event !== 'object') return;
  const row = event as Record<string, any>;
  const candidates: string[] = [];
  const addPair = (type: unknown, name: unknown, block?: Record<string, any>) => {
    if (allowedStructuredOutput && type === 'tool_use' && name === 'StructuredOutput') {
      if (structuredOutputCallIds && typeof block?.id === 'string') structuredOutputCallIds.add(block.id);
      return;
    }
    // Claude echoes its own StructuredOutput call back as a `tool_result`
    // carrying that call's `tool_use_id`. That is the JSON-schema round trip,
    // not a tool the provider ran — the CLI is invoked with `--tools ''`, an
    // empty MCP config and `--safe-mode`, so no real tool can execute. Only the
    // id we just recorded is exempt; a result for any other call still throws.
    if (
      allowedStructuredOutput
      && type === 'tool_result'
      && typeof block?.tool_use_id === 'string'
      && structuredOutputCallIds?.has(block.tool_use_id)
    ) return;
    if (typeof type === 'string') candidates.push(type);
    if (typeof name === 'string') candidates.push(name);
  };
  addPair(row.type, row.name ?? row.tool_name, row);
  addPair(row.item?.type, row.item?.name, row.item);
  addPair(row.content_block?.type, row.content_block?.name, row.content_block);
  const blocks = [
    ...(Array.isArray(row.message?.content) ? row.message.content : []),
    ...(Array.isArray(row.content) ? row.content : []),
  ];
  for (const block of blocks) addPair(block?.type, block?.name, block);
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
