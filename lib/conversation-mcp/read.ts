import { createHash } from 'node:crypto';
import { getEngine, normalizeEngineKind } from '../engines';
import type { EngineKind } from '../engines/types';
import { listSubagents, readSubagentConversation } from '../subagents';
import { isSubagentProvider } from '../subagent-support';
import { projectConversationTranscript, sanitizeConversationToolValue } from '../session-export';
import { isUiConversationSource, UI_CONVERSATION_SOURCE_IDS } from '../ui-conversation-sources';
import type { Conversation } from '../types';
import { sessionForkMessageIdentity } from '../session-fork/message-cutoff';
import { conversationRoute, queryRoute, WEB_HISTORY_ROUTES } from './backend';
import { ConversationMcpError, type Arguments } from './contract';

const safe = (value: unknown): any => sanitizeConversationToolValue(value);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function localReadRef(row: any) {
  const match = typeof row.docId === 'string' ? /^conversation(?:-turn)?:([^:]+):(.+)\/([^/#]+)(?:#\d+)?$/.exec(row.docId) : null;
  const provider = normalizeEngineKind(match?.[1] ?? row.provider);
  const slug = match?.[2] ?? row.slug, conversationId = match?.[3] ?? row.sessionId;
  return provider && slug && conversationId ? { source: 'local', provider, slug, conversationId } : undefined;
}
function cursorOffset(cursor: string | undefined, identity: string): number {
  if (!cursor) return 0;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (value.version === 1 && value.identity === identity && Number.isSafeInteger(value.offset) && value.offset >= 0) return value.offset;
  } catch { /* invalid cursor */ }
  throw new ConversationMcpError('cursor_stale', 'The cursor does not match this source/snapshot. Restart without a cursor.', 409);
}
const nextCursor = (identity: string, offset: number) => Buffer.from(JSON.stringify({ version: 1, identity, offset })).toString('base64url');

export async function listConversations(origin: string, args: Arguments) {
  const limit = args.limit ?? 25;
  if (args.source === 'local') {
    const page = await conversationRoute(origin, queryRoute('/api/session-catalog', { provider: args.provider, limit, cursor: args.cursor }));
    return safe({ source: 'local', provider: args.provider, ...page, rows: page.rows.map((row: any) => ({ ...row, readRef: localReadRef(row) })) });
  }
  const base = isUiConversationSource(args.source) ? WEB_HISTORY_ROUTES[args.source] : null;
  if (args.source === 'chatgpt') {
    const identity = digest({ source: args.source });
    const offset = cursorOffset(args.cursor, identity);
    const page = await conversationRoute(origin, queryRoute(`${base}/conversations`, { offset, limit }));
    return safe({ source: args.source, items: page.items, total: page.total, scope: 'account-history', nextCursor: page.nextOffset === null ? null : nextCursor(identity, page.nextOffset) });
  }
  if (args.source === 'gemini' || args.source === 'grok-web') {
    const page = await conversationRoute(origin, queryRoute(`${base}/conversations`, { limit, cursor: args.cursor }));
    return safe({ source: args.source, ...page, scope: 'recent-100-window' });
  }
  const rows = await conversationRoute(origin, args.source === 'cowork' ? '/api/cowork/sessions' : `${base}/conversations`);
  if (!Array.isArray(rows)) throw new ConversationMcpError('source_protocol_changed', 'History did not return a list.', 502);
  const identity = digest({ source: args.source, rows });
  const offset = cursorOffset(args.cursor, identity);
  if (offset > rows.length) throw new ConversationMcpError('cursor_stale', 'History changed; restart the listing.', 409);
  const end = Math.min(offset + limit, rows.length);
  return safe({ source: args.source, items: rows.slice(offset, end), total: rows.length, scope: args.source === 'cowork' ? 'local-cowork' : 'recent-50-window', nextCursor: end < rows.length ? nextCursor(identity, end) : null });
}

export async function searchConversations(origin: string, args: Arguments) {
  const sources: string[] = args.sources ?? ['local', ...UI_CONVERSATION_SOURCE_IDS];
  const sections = await Promise.all(sources.map(async (source) => {
    const scope = source === 'local' ? 'openable-indexed-vault' : source === 'gemini' || source === 'grok-web' ? 'recent-100-titles-only' : 'account-title-and-body';
    try {
      let items: any[];
      if (source === 'local') {
        const result = await conversationRoute(origin, queryRoute('/api/knowledge-graph/conversation-search', { q: args.query }));
        items = result.matches.map((row: any) => ({ ...row, readRef: localReadRef(row) }));
      } else if (source === 'gemini' || source === 'grok-web') {
        const result = await conversationRoute(origin, `${WEB_HISTORY_ROUTES[source]}/conversations?limit=100`);
        items = result.items.filter((item: any) => String(item.name || item.title || '').toLocaleLowerCase().includes(args.query.trim().toLocaleLowerCase()));
      } else {
        const result = await conversationRoute(origin, queryRoute(`${WEB_HISTORY_ROUTES[source as 'chatgpt' | 'claude']}/conversations`, { query: args.query, limit: args.limit ?? 25 }));
        items = Array.isArray(result) ? result : result.items;
      }
      if (!Array.isArray(items)) throw new ConversationMcpError('source_protocol_changed', 'Invalid search results.', 502);
      return safe({ source, ok: true, scope, items: items.slice(0, args.limit ?? 25), returned: Math.min(items.length, args.limit ?? 25), availableMatches: items.length,
        ...(scope === 'recent-100-titles-only' ? { limitation: 'Renderer opened-body cache is not available to MCP; only titles in the current provider window are searched.' } : {}) });
    } catch (error) {
      return { source, ok: false, scope, code: error instanceof ConversationMcpError ? error.code : 'source_unavailable', error: 'This search source is unavailable. Other sections may still contain results.' };
    }
  }));
  return { sections };
}

export async function readTranscript(origin: string, args: Arguments) {
  let conversation: Conversation;
  if (args.source === 'local') {
    if (args.agentId) {
      if (!isSubagentProvider(args.provider)) throw new ConversationMcpError('subagents_unsupported', 'This provider does not expose subagent history.', 422);
      conversation = await readSubagentConversation(args.provider, args.slug, args.conversationId, args.agentId, false);
    } else conversation = getEngine(args.provider as EngineKind).readSession(args.slug, args.conversationId, { full: true });
  } else if (args.source === 'cowork') {
    conversation = await conversationRoute(origin, `/api/cowork/session/${encodeURIComponent(args.accountId)}/${encodeURIComponent(args.projectId)}/${encodeURIComponent(args.conversationId)}`);
  } else {
    conversation = await conversationRoute(origin, `${WEB_HISTORY_ROUTES[args.source as keyof typeof WEB_HISTORY_ROUTES]}/conversation/${encodeURIComponent(args.conversationId)}`);
  }
  if (!Array.isArray(conversation?.messages)) throw new ConversationMcpError('source_protocol_changed', 'No normalized transcript was returned.', 502);
  const snapshot = projectConversationTranscript(conversation);
  // Selection digests are identifiers only; the fork owner still uniquely resolves
  // the completed boundary in its canonical source and refuses an active parent.
  const forkPoints = args.source === 'local' && !args.agentId ? conversation.messages.flatMap((message, sourceMessageIndex) =>
    message.role === 'assistant' && message.text.trim() ? [{ sourceMessageIndex,
      cutoff: { version: 1, messageDigest: createHash('sha256').update(sessionForkMessageIdentity(message)).digest('hex') } }] : []) : undefined;
  const format = args.format ?? 'json';
  const metadata = { source: args.source, provider: args.provider, slug: args.slug, conversationId: args.conversationId, accountId: args.accountId, projectId: args.projectId, agentId: args.agentId, format };
  const content = format === 'json' ? JSON.stringify({ ...metadata, ...snapshot, ...(forkPoints ? { forkPoints } : {}) }) : [
    `# ${snapshot.title || 'Conversation'}`, ...snapshot.turns.flatMap((turn) => [
      `\n## Turn ${turn.index + 1}`, ...turn.events.map((event) => `\n### ${event.type} (${event.sequence})\n${event.text ?? (event.tool ? `${event.tool.name}\n${JSON.stringify(event.tool.input)}` : JSON.stringify(event))}`),
    ]), '\n## Export notes', ...snapshot.warnings,
  ].join('\n');
  const identity = digest({ metadata, content });
  const offset = cursorOffset(args.cursor, identity);
  if (offset > content.length) throw new ConversationMcpError('cursor_stale', 'Invalid transcript range.', 409);
  let end = Math.min(offset + (args.maxChars ?? 12000), content.length);
  // Keep UTF-16 surrogate pairs together so concatenation preserves non-BMP text.
  if (end < content.length && /[\uD800-\uDBFF]/.test(content[end - 1])) end--;
  return { ...metadata, snapshot: identity, activeTurn: snapshot.activeTurn, content: content.slice(offset, end), start: offset, end, totalChars: content.length,
    nextCursor: end < content.length ? nextCursor(identity, end) : null, warnings: snapshot.warnings };
}

export async function readConversationTool(origin: string, tool: string, args: Arguments): Promise<any> {
  if (tool === 'conversation_search') return searchConversations(origin, args);
  if (tool === 'conversation_list') return listConversations(origin, args);
  if (tool === 'transcript_read') return readTranscript(origin, args);
  if (tool === 'subagent_list') {
    if (!isSubagentProvider(args.provider)) throw new ConversationMcpError('subagents_unsupported', 'This provider does not expose subagent history.', 422);
    const agents = listSubagents(args.provider, args.slug, args.conversationId);
    const offset = args.offset ?? 0, end = Math.min(offset + (args.limit ?? 25), agents.length);
    return { subagents: safe(agents.slice(offset, end)), total: agents.length, nextOffset: end < agents.length ? end : null };
  }
  if (tool === 'fork_read') {
    const route = `/api/session-forks/${encodeURIComponent(args.forkId)}`;
    const state = await conversationRoute(origin, route);
    const history = await conversationRoute(origin, queryRoute(`${route}/history`, { cursor: args.offset ?? 0, limit: args.limit ?? 20 }));
    return safe({ ...state, history });
  }
  if (tool === 'merge_list') {
    const data = await conversationRoute(origin, queryRoute('/api/session-merges', { provider: args.provider, sessionId: args.conversationId }));
    if (!Array.isArray(data.merges) || !Array.isArray(data.history)) throw new ConversationMcpError('source_protocol_changed', 'Invalid merge history.', 502);
    const rows = [...data.merges.map((entry: any) => ({ state: 'pending', ...entry })), ...data.history.map((entry: any) => ({ state: 'consumed', ...entry }))];
    const offset = args.offset ?? 0, end = Math.min(offset + (args.limit ?? 25), rows.length);
    return safe({ items: rows.slice(offset, end).map(({ messages, ...receipt }) => receipt), total: rows.length, nextOffset: end < rows.length ? end : null });
  }
  throw new ConversationMcpError('tool_unknown', 'Unknown read tool.');
}
