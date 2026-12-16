import type { ChatMessage } from '@/lib/types';
import type { ForkLineageUi } from '../session-workspace/types';
import type { OpenChatBase, Provider } from '../session-workspace/types';
import { cliSourceForProvider, providerLabel } from '../session-workspace/providerInfo';
import { isAntigravityReadOnlySessionId } from '../session-workspace/providerInfo';

/** Display-only inherited prefix; provider transcripts and usage remain child-only. */
export function forkLineageMessages(
  lineage: ForkLineageUi | undefined,
  messages: ChatMessage[] | null,
): ChatMessage[] | null {
  return lineage ? [...lineage.inheritedMessages, ...(messages || [])] : messages;
}

/**
 * The inherited prefix is older than every message of the child, so it may only
 * be rendered once the child's own history is loaded back to its first page.
 * Prepending it to a partial window hides the unloaded days behind a seam and
 * makes each older page appear below the parent's messages.
 */
export function forkLineagePresentation(chat: {
  readonly forkLineage?: ForkLineageUi;
  readonly page?: { readonly pageStart: number };
  readonly workerEarlierPending?: boolean;
}): {
  /** The prefix to render now; undefined while older child pages remain. */
  readonly visible: ForkLineageUi | undefined;
  /** Inherited rows already in memory but held back; they still count as earlier messages. */
  readonly heldBackCount: number;
} {
  const lineage = chat.forkLineage;
  if (!lineage) return { visible: undefined, heldBackCount: 0 };
  const childHasEarlier = chat.workerEarlierPending ?? (chat.page?.pageStart ?? 0) > 0;
  return childHasEarlier
    ? { visible: undefined, heldBackCount: lineage.inheritedMessages.length }
    : { visible: lineage, heldBackCount: 0 };
}

export function forkParentChat(lineage: ForkLineageUi): {
  readonly provider: Provider;
  readonly key: string;
  readonly base: OpenChatBase;
} {
  const provider = lineage.source.provider;
  const source = cliSourceForProvider(provider);
  const key = `${provider}:${source}:${lineage.source.slug}:${lineage.source.sessionId}`;
  const url = `/api/session/${encodeURIComponent(lineage.source.slug)}/${encodeURIComponent(lineage.source.sessionId)}?provider=${provider}`;
  return {
    provider,
    key,
    base: {
      title: lineage.source.title,
      meta: provider === 'claude' ? lineage.source.sessionId : `${providerLabel(provider)} · ${lineage.source.sessionId}`,
      source,
      url,
      ...(provider === 'antigravity' && isAntigravityReadOnlySessionId(lineage.source.sessionId) ? {} : { sendUrl: url }),
    },
  };
}
