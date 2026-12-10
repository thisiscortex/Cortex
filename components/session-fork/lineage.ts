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
