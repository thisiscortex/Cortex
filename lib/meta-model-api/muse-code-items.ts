import { stripBrowserMemory } from '@/lib/browser-memory';
import type { ChatMessage, Conversation } from '@/lib/types';
import { createMuseSubagentTracker, type MuseItem } from './muse-code-subagent-events';

export interface MuseProjectionRecord { timestamp: string; type: string; payload: Record<string, any> }
interface ConvertOptions {
  sessionId?: string; cwd?: string; timestamp?: string;
  modelByTurn?: ReadonlyMap<string, string | null>;
  modelByItem?: ReadonlyMap<string, string>;
}

export function museToolName(item: MuseItem): string {
  return typeof item.tool === 'string' && item.tool ? item.tool
    : typeof item.toolName === 'string' && item.toolName ? item.toolName : 'muse_tool';
}

export function parseMuseToolArgs(value: unknown): unknown {
  if (typeof value !== 'string') return value || {};
  try { return JSON.parse(value); } catch { return { raw: value.slice(0, 8_000) }; }
}

/** Shared canonical conversion for retained children and atomic projection repair. */
export function museItemsToProjection(items: readonly MuseItem[], options: ConvertOptions = {}): MuseProjectionRecord[] {
  const records: MuseProjectionRecord[] = [];
  const nativeIds = items.filter((item) => item.kind === 'subagent').map((item) => item.subagentId);
  const subagent = createMuseSubagentTracker(nativeIds);
  let pending: MuseProjectionRecord | undefined;
  let turnId: string | undefined;
  const afterAgent: MuseProjectionRecord[] = [];
  const append = (record: MuseProjectionRecord) => { if (pending) afterAgent.push(record); else records.push(record); };
  const flush = (phase: string) => { if (pending) { pending.payload.phase = phase; records.push(pending, ...afterAgent.splice(0)); pending = undefined; } };
  for (const item of items) {
    if (!item || typeof item !== 'object' || item.retracted) continue;
    const timestamp = typeof item.recordedAt === 'string' ? item.recordedAt : options.timestamp || new Date(0).toISOString();
    const itemTurnId = typeof item.turnId === 'string' && item.turnId ? item.turnId : undefined;
    const model = itemTurnId && options.modelByTurn?.has(itemTurnId)
      ? options.modelByTurn.get(itemTurnId) || undefined
      : typeof item.itemId === 'string' ? options.modelByItem?.get(item.itemId) : undefined;
    const row = (payload: Record<string, any>) => ({ timestamp, type: 'response_item', payload: {
      ...payload, ...(itemTurnId ? { turn_id: itemTurnId } : {}),
      ...(typeof item.itemId === 'string' ? { item_id: item.itemId } : {}),
      ...(model ? { model } : { cortex_model_unknown: true }),
    } });
    if (item.kind === 'userMessage' || (turnId && item.turnId && item.turnId !== turnId)) flush('final_answer');
    if (item.turnId) turnId = item.turnId;
    if (item.kind === 'agentMessage') {
      flush('commentary');
      pending = row({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: item.text || '' }] });
      continue;
    }
    if (item.kind === 'reminderChild') continue;
    if (item.kind === 'userMessage') {
      append(row({ type: 'message', role: 'user', content: [{ type: 'input_text', text: stripBrowserMemory(item.displayText ?? item.text ?? '') }] }));
    } else if (item.kind === 'toolCall') {
      append(row({ type: 'function_call', name: museToolName(item), call_id: item.callId || item.itemId,
        arguments: typeof item.args === 'string' ? item.args : JSON.stringify(item.args || {}) }));
    } else if (item.kind === 'reasoning') {
      const text = (Array.isArray(item.summary) ? item.summary.filter((part: unknown) => typeof part === 'string').join('\n\n') : '') || item.text || '';
      if (text.trim()) append(row({ type: 'reasoning', summary: [{ type: 'summary_text', text: text.trim() }] }));
    } else if (item.kind !== 'subagent' && typeof item.fallbackText === 'string' && item.fallbackText) {
      append(row({ type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: item.fallbackText }] }));
    }
    const activity = subagent(item);
    if (activity) append(row({ item: activity }));
  }
  flush('final_answer');
  return records;
}

export function museItemsToConversation(items: readonly MuseItem[], options: ConvertOptions = {}): Conversation {
  const messages: ChatMessage[] = [];
  for (const record of museItemsToProjection(items, options)) {
    const p = record.payload;
    const base = { timestamp: record.timestamp, ...(p.model ? { model: p.model } : {}) };
    if (p.type === 'message') messages.push({ ...base, role: p.role, text: p.content[0].text, ...(p.phase ? { phase: p.phase } : {}) });
    else if (p.type === 'function_call') messages.push({ ...base, role: 'assistant', text: '', toolUses: [{ name: p.name, id: p.call_id, input: parseMuseToolArgs(p.arguments) }] });
    else if (p.type === 'reasoning') messages.push({ ...base, role: 'assistant', text: '', phase: 'commentary', thinking: p.summary[0].text });
    else if (p.item?.type === 'SubAgentActivity') {
      const item = p.item;
      const kind = item.kind === 'started' ? 'spawned' : item.kind;
      messages.push({ ...base, role: 'assistant', text: '', phase: 'subagent_event',
        subagentEvent: { kind, agentId: item.agent_thread_id, text: `${item.agent_path || item.agent_thread_id} · ${item.kind}` } });
    }
  }
  return { title: messages.find((message) => message.role === 'user')?.text.slice(0, 100) || null, messages };
}
