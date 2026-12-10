import { createHash } from 'crypto';
import type {
  ConversationProjectAssetCandidate,
  ConversationProjectCompleteness,
  ConversationProjectMessage,
  NormalizedConversationProject,
} from './conversation-project';
import { parseGeminiConversation, parseGeminiConversationList } from './gemini-web';
import { parseGrokConversation, parseGrokConversationList } from './grok-web-history';
import { readWebConversationBridge } from './web-conversation-bridge';
import type { WebConversationDetail, WebConversationSummary } from './web-conversation-types';
import type { WebConversationSource } from './ui-conversation-sources';
import { uiConversationSourceLabel } from './ui-conversation-sources';

interface WebConversationImportResult {
  raw: unknown;
  normalized: NormalizedConversationProject;
}

interface WebConversationProjectFidelity {
  rawConversation: ConversationProjectCompleteness;
  messageGraph: ConversationProjectCompleteness;
  assets: ConversationProjectCompleteness;
}

const WEB_CONVERSATION_FIDELITY: WebConversationProjectFidelity = {
  rawConversation: 'partial',
  messageGraph: 'partial',
  assets: 'unavailable',
};

export async function importWebConversationProject(
  source: WebConversationSource,
  conversationId: string,
): Promise<WebConversationImportResult> {
  const rawConversation = await readWebConversationBridge(source, 'read', { id: conversationId, limit: 500 });
  const detail = parseWebConversationBridgeConversation(source, rawConversation);
  const summary = await readConversationSummary(source, conversationId);
  return {
    raw: {
      transport: 'cortex-web-conversation-project-v1',
      source,
      conversation: rawConversation,
      summary,
    },
    normalized: normalizeWebConversationProject(source, conversationId, detail, summary),
  };
}

export function parseWebConversationBridgeConversation(
  source: WebConversationSource,
  raw: unknown,
): WebConversationDetail {
  return source === 'gemini'
    ? parseGeminiConversation(raw)
    : parseGrokConversation(raw);
}

export function parseWebConversationBridgeList(
  source: WebConversationSource,
  raw: unknown,
): WebConversationSummary[] {
  return source === 'gemini'
    ? parseGeminiConversationList(raw)
    : parseGrokConversationList(raw);
}

export function normalizeWebConversationProject(
  source: WebConversationSource,
  conversationId: string,
  detail: WebConversationDetail,
  summary: WebConversationSummary | null,
): NormalizedConversationProject {
  const label = uiConversationSourceLabel(source);
  const messages: ConversationProjectMessage[] = [];
  let parentId: string | null = null;
  detail.messages.forEach((message, index) => {
    const text = message.text.trim();
    const id = stableWebConversationId(source, conversationId, index, text);
    const createdAt = normalizeTimestamp(message.timestamp);
    messages.push({
      id,
      parentId,
      role: message.role,
      createdAt,
      content: text ? [{ type: 'text', text }] : [],
      metadata: {
        idSynthesized: true,
        orderReconstructed: true,
        sourceIndex: index,
      },
    });
    parentId = id;
  });

  const lossinessWarnings = [
    `${label} imports archive only the minimized desktop-bridge payload, not the provider's full raw conversation response.`,
    `${label} imports reconstruct a linear message list; provider-private structure and alternate branches may be missing.`,
    `${label} imports cannot retrieve referenced files or other non-text attachments.`,
  ];

  return {
    title: preferredTitle(label, conversationId, detail, summary),
    createdAt: summary?.createdAt || messages.find((message) => message.createdAt)?.createdAt || null,
    updatedAt: summary?.updatedAt || lastCreatedAt(messages),
    activeNodeId: null,
    activeMessageIds: messages.map((message) => message.id),
    messages,
    assetCandidates: [] satisfies ConversationProjectAssetCandidate[],
    warnings: uniqueStrings([...(detail.warnings || []), ...lossinessWarnings]),
    fidelity: WEB_CONVERSATION_FIDELITY,
  };
}

async function readConversationSummary(
  source: WebConversationSource,
  conversationId: string,
): Promise<WebConversationSummary | null> {
  try {
    const page = await readWebConversationBridge(source, 'list', { limit: 100 });
    return parseWebConversationBridgeList(source, page).find((item) => item.id === conversationId) || null;
  } catch {
    return null;
  }
}

function preferredTitle(
  label: string,
  conversationId: string,
  detail: WebConversationDetail,
  summary: WebConversationSummary | null,
): string {
  const candidates = [detail.title, summary?.name];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return `${label} conversation ${conversationId.slice(0, 8)}`;
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function stableWebConversationId(
  source: WebConversationSource,
  conversationId: string,
  index: number,
  text: string,
): string {
  const hash = createHash('sha256').update(`${source}:${conversationId}:${index}:${text}`).digest('hex').slice(0, 24);
  return `${source}_${hash}`;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter((value) => typeof value === 'string' && !!value.trim()))];
}

function lastCreatedAt(messages: ConversationProjectMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.createdAt) return messages[index].createdAt;
  }
  return null;
}
