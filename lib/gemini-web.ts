import type { ChatMessage } from './types';
import { stripBrowserMemory } from './browser-memory';
import type { WebConversationDetail, WebConversationSummary } from './web-conversation-types';

interface GeminiListTransport {
  transport: 'gemini-batchexecute';
  responses: Array<{ kind?: string; body: string }>;
}

interface GeminiReadTransport {
  transport: 'gemini-batchexecute';
  body: string;
}

export function parseGeminiConversationList(value: unknown): WebConversationSummary[] {
  const normalized = value as {
    transport?: unknown;
    conversations?: Array<{ id?: unknown; name?: unknown; pinned?: unknown; timestamp?: unknown }>;
  };
  if (normalized?.transport === 'gemini-normalized-v1') {
    if (!Array.isArray(normalized.conversations)) {
      throw protocolError('Unexpected normalized Gemini conversation list.');
    }
    return normalized.conversations
      .filter((item): item is { id: string; name?: unknown; pinned?: unknown; timestamp?: unknown } =>
        typeof item?.id === 'string' && !!item.id,
      )
      .map((item) => {
        const timestamp = googleTimestamp(item.timestamp);
        return {
          id: item.id,
          name: typeof item.name === 'string' && item.name.trim() ? item.name : 'Untitled',
          pinned: item.pinned === true,
          updatedAt: timestamp,
          createdAt: timestamp,
        };
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
      });
  }

  const transport = value as GeminiListTransport;
  if (transport?.transport !== 'gemini-batchexecute' || !Array.isArray(transport.responses)) {
    throw protocolError('Unexpected Gemini conversation-list transport.');
  }

  const byId = new Map<string, WebConversationSummary>();
  let recognized = false;
  for (const response of transport.responses) {
    for (const envelope of parseGoogleResponse(response?.body)) {
      const body = parseEmbeddedBody(envelope);
      if (!body) continue;
      const chats = nested(body, [2]);
      if (!Array.isArray(chats)) continue;
      recognized = true;
      for (const item of chats) {
        if (!Array.isArray(item)) continue;
        const id = stringAt(item, [0]);
        if (!id || byId.has(id)) continue;
        const timestamp = googleTimestamp(nested(item, [5]));
        byId.set(id, {
          id,
          name: stringAt(item, [1]) || 'Untitled',
          pinned: Boolean(nested(item, [2])),
          updatedAt: timestamp,
          createdAt: timestamp,
        });
      }
    }
  }
  if (!recognized) throw protocolError('Gemini conversation-list response changed shape.');
  return [...byId.values()].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
  });
}

export function parseGeminiConversation(value: unknown): WebConversationDetail {
  const normalized = value as {
    transport?: unknown;
    turns?: Array<{
      userText?: unknown;
      assistantText?: unknown;
      thinking?: unknown;
      unsupported?: unknown;
    }>;
  };
  if (normalized?.transport === 'gemini-normalized-v1') {
    if (!Array.isArray(normalized.turns)) {
      throw protocolError('Unexpected normalized Gemini conversation.');
    }
    const newestFirst: ChatMessage[] = [];
    let unsupported = false;
    for (const turn of normalized.turns) {
      const assistantText = typeof turn?.assistantText === 'string' ? turn.assistantText.trim() : '';
      const thinking = typeof turn?.thinking === 'string' ? turn.thinking.trim() : '';
      if (assistantText || thinking) {
        newestFirst.push({ role: 'assistant', text: assistantText, thinking: thinking || undefined });
      }
      const userText = typeof turn?.userText === 'string' ? stripBrowserMemory(turn.userText).trim() : '';
      if (userText) newestFirst.push({ role: 'user', text: userText });
      unsupported ||= turn?.unsupported === true;
    }
    return {
      title: null,
      messages: newestFirst.reverse(),
      warnings: unsupported
        ? ['A Gemini response used an unsupported content format and was omitted.']
        : undefined,
    };
  }

  const transport = value as GeminiReadTransport;
  if (transport?.transport !== 'gemini-batchexecute' || typeof transport.body !== 'string') {
    throw protocolError('Unexpected Gemini conversation transport.');
  }

  let recognized = false;
  const newestFirst: ChatMessage[] = [];
  const warnings: string[] = [];
  for (const envelope of parseGoogleResponse(transport.body)) {
    const body = parseEmbeddedBody(envelope);
    if (!body) continue;
    const turns = nested(body, [0]);
    if (!Array.isArray(turns)) continue;
    recognized = true;
    for (const turn of turns) {
      if (!Array.isArray(turn)) continue;
      const candidates = nested(turn, [3, 0]);
      const candidate = Array.isArray(candidates)
        ? candidates.find((entry) => Array.isArray(entry) && stringAt(entry, [0]))
        : undefined;
      if (Array.isArray(candidate)) {
        const primaryText = stringAt(candidate, [1, 0]);
        const text = (/^http:\/\/googleusercontent\.com\/card_content\/\d+/.test(primaryText)
          ? stringAt(candidate, [22, 0]) || primaryText
          : primaryText)
          .replace(/http:\/\/googleusercontent\.com\/\w+\/\d+\n*/g, '')
          .trim();
        const thinking = stringAt(candidate, [37, 0, 0]).trim();
        if (text || thinking) {
          newestFirst.push({
            role: 'assistant',
            text,
            thinking: thinking || undefined,
          });
        } else if (candidate.some((entry) => entry != null)) {
          warnings.push('A Gemini response used an unsupported content format and was omitted.');
        }
      }

      const userText = stripBrowserMemory(stringAt(turn, [2, 0, 0])).trim();
      if (userText) newestFirst.push({ role: 'user', text: userText });
    }
    break;
  }
  if (!recognized) throw protocolError('Gemini conversation response changed shape.');

  return {
    title: null,
    messages: newestFirst.reverse(),
    warnings: uniqueStrings(warnings),
  };
}

export function parseGoogleResponse(text: unknown): unknown[] {
  if (typeof text !== 'string') throw protocolError('Gemini returned a non-text response.');
  let content = text.startsWith(")]}'") ? text.slice(4) : text;
  content = content.trimStart();
  const framed: unknown[] = [];
  let offset = 0;
  while (offset < content.length) {
    while (/\s/.test(content[offset] || '')) offset += 1;
    const marker = /^(\d+)\n/.exec(content.slice(offset));
    if (!marker) break;
    const length = Number(marker[1]);
    const start = offset + marker[1].length;
    const chunk = content.slice(start, start + length).trim();
    if (start + length > content.length) break;
    offset = start + length;
    if (!chunk) continue;
    try {
      const parsed = JSON.parse(chunk);
      if (Array.isArray(parsed)) framed.push(...parsed);
      else framed.push(parsed);
    } catch {
      // Try the non-framed fallbacks below.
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
    const lines: unknown[] = [];
    for (const line of stripped.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (Array.isArray(parsed)) lines.push(...parsed);
        else lines.push(parsed);
      } catch {
        // Length markers and unrelated diagnostic lines are ignored.
      }
    }
    if (lines.length) return lines;
  }
  throw protocolError('Gemini response framing changed.');
}

function parseEmbeddedBody(envelope: unknown): unknown[] | null {
  const encoded = nested(envelope, [2]);
  if (typeof encoded !== 'string') return null;
  try {
    const parsed = JSON.parse(encoded);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function googleTimestamp(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const seconds = Number(value[0]);
  const nanos = Number(value[1] || 0);
  if (!Number.isFinite(seconds) || !Number.isFinite(nanos)) return undefined;
  const date = new Date(seconds * 1000 + nanos / 1_000_000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function nested(value: unknown, path: number[]): unknown {
  let current = value;
  for (const key of path) {
    if (!Array.isArray(current) || key < 0 || key >= current.length) return undefined;
    current = current[key];
  }
  return current;
}

function stringAt(value: unknown, path: number[]): string {
  const found = nested(value, path);
  return typeof found === 'string' ? found : '';
}

function uniqueStrings(values: string[]): string[] | undefined {
  const unique = [...new Set(values)];
  return unique.length ? unique : undefined;
}

function protocolError(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: 'WEB_HISTORY_PROTOCOL_CHANGED' });
}
