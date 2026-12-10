import type { ChatMessage } from './types';
import { stripBrowserMemory } from './browser-memory';
import type { WebConversationDetail, WebConversationSummary } from './web-conversation-types';

export function parseGrokConversationList(value: unknown): WebConversationSummary[] {
  const transport = value as any;
  const conversations = transport?.transport === 'grok-normalized-v1'
    ? transport.conversations
    : transport?.conversations?.conversations;
  if (
    (transport?.transport !== 'grok-rest' && transport?.transport !== 'grok-normalized-v1')
    || !Array.isArray(conversations)
  ) {
    throw protocolError('Grok conversation-list response changed shape.');
  }
  return conversations
    .filter((item: any) => typeof (item?.id ?? item?.conversationId) === 'string' && (item.id ?? item.conversationId))
    .map((item: any) => ({
      id: item.id ?? item.conversationId,
      name: typeof (item.name ?? item.title) === 'string' && (item.name ?? item.title).trim()
        ? item.name ?? item.title
        : 'Untitled',
      createdAt: isoTime(item.createTime),
      updatedAt: isoTime(item.modifyTime) || isoTime(item.createTime),
    }))
    .sort((a: WebConversationSummary, b: WebConversationSummary) =>
      Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''),
    );
}

export function parseGrokConversation(value: unknown): WebConversationDetail {
  const transport = value as any;
  const normalized = transport?.transport === 'grok-normalized-v1';
  if (
    !normalized
    && (transport?.transport !== 'grok-rest' || !transport.nodes || !Array.isArray(transport.loaded))
  ) {
    throw protocolError('Grok conversation response changed shape.');
  }
  const nodeIds = normalized && Array.isArray(transport.responseIds)
    ? transport.responseIds.filter((id: unknown): id is string => typeof id === 'string' && !!id)
    : Array.isArray(transport.nodes.responseNodes)
    ? transport.nodes.responseNodes
      .map((node: any) => typeof node?.responseId === 'string' ? node.responseId : '')
      .filter(Boolean)
    : [];
  const orderById = new Map<string, number>(
    nodeIds.map((id: string, index: number): [string, number] => [id, index]),
  );
  const rawResponses = normalized
    ? Array.isArray(transport.responses) ? transport.responses : []
    : transport.loaded.flatMap((batch: any) => Array.isArray(batch?.responses) ? batch.responses : []);
  const warnings: string[] = [];
  if (normalized && transport.alternateBranches === true) {
    warnings.push('This Grok conversation has alternate branches; Cortex displayed the active or most recent branch.');
  }
  const messages: Array<ChatMessage & { _order: number }> = [];

  rawResponses.forEach((response: any, index: number) => {
    if (!response || typeof response !== 'object') return;
    if (normalized && response.sender === 'unknown') {
      warnings.push('A Grok response used an unsupported sender role and was omitted.');
      return;
    }
    const text = normalized
      ? typeof response.text === 'string' ? response.text.trim() : ''
      : grokMessageText(response.message);
    const role = response.sender === 'human' || response.sender === 'user' ? 'user' : 'assistant';
    const visibleText = role === 'user' ? stripBrowserMemory(text) : text;
    if (!visibleText) {
      if (response.unsupported === true || (!normalized && response.message != null)) {
        warnings.push('A Grok response used an unsupported content format and was omitted.');
      }
      return;
    }
    if (response.unsupported === true) {
      warnings.push('A Grok response used an unsupported content format; unsupported parts were omitted.');
    }
    const id = typeof response.responseId === 'string' ? response.responseId : '';
    messages.push({
      role,
      text: visibleText,
      timestamp: isoTime(response.createTime),
      _order: orderById.get(id) ?? index,
    });
  });

  messages.sort((left, right) => {
    const leftTime = Date.parse(String(left.timestamp || ''));
    const rightTime = Date.parse(String(right.timestamp || ''));
    if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) return leftTime - rightTime;
    return left._order - right._order;
  });

  return {
    title: null,
    messages: messages.map(({ _order: _ignored, ...message }) => message),
    warnings: warnings.length ? [...new Set(warnings)] : undefined,
  };
}

function grokMessageText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.map(grokMessageText).filter(Boolean).join('\n').trim();
  }
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  for (const key of ['text', 'content', 'message']) {
    const text = grokMessageText(record[key]);
    if (text) return text;
  }
  return '';
}

function isoTime(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function protocolError(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: 'WEB_HISTORY_PROTOCOL_CHANGED' });
}
