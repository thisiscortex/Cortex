import type { ChatMessage } from '@/lib/types';

export function latestTurnAuthorityKey(
  messages: readonly ChatMessage[] | null | undefined,
  conversationKey: string | null | undefined,
  conversationEpoch: string | number | undefined,
  fallbackIdentity?: (message: ChatMessage) => string,
): string {
  if (!messages?.length) return `${conversationKey ?? 'none'}:${conversationEpoch ?? '0'}:empty`;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    const identity = message.transcriptItemId
      || message.clientMessageId
      || (message.timestamp == null
        ? fallbackIdentity?.(message) || `row-${index}-${messages.length}`
        : String(message.timestamp));
    return `${conversationKey ?? 'none'}:${conversationEpoch ?? '0'}:${identity}`;
  }
  return `${conversationKey ?? 'none'}:${conversationEpoch ?? '0'}:no-user:${messages.length}`;
}

export function turnChangeAuthorityBlocked(input: {
  loading: boolean;
  transcriptReady: boolean;
  responding: boolean;
  sendPreparing: boolean;
  observingExternalTurn: boolean;
  sessionWorking: boolean;
  desktopActive: boolean;
  voiceActive: boolean;
  steeringActive: boolean;
}): boolean {
  return input.loading
    || !input.transcriptReady
    || input.responding
    || input.sendPreparing
    || input.observingExternalTurn
    || input.sessionWorking
    || input.desktopActive
    || input.voiceActive
    || input.steeringActive;
}

export function latestTurnReloadKey(messages: readonly ChatMessage[] | null | undefined): string {
  if (!messages?.length) return 'none';
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const changes = messages[index].changeSummary;
    if (!changes?.baselineId || changes.scope === 'chat') continue;
    return `${changes.baselineId}:${changes.undone ? 'undone' : 'ready'}:${changes.state ?? 'done'}`;
  }
  return 'none';
}

function emptyAfterChangeSummary(message: ChatMessage): boolean {
  return message.role === 'assistant'
    && !message.text.trim()
    && !message.thinking?.trim()
    && !message.toolUses?.length
    && !message.images?.length
    && !message.files?.length
    && !message.schedule
    && !message.usage
    && !message.subagentEvent;
}

/** Presentation-only dedupe. Provider/transcript messages remain untouched. */
export function suppressChangeSummary(
  messages: readonly ChatMessage[],
  baselineId: string | null,
): ChatMessage[] {
  let presented: ChatMessage[] | null = null;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    const changes = message.changeSummary;
    const suppress = !!changes && (
      changes.files.length === 0
      || changes.baselineId === baselineId
    );
    if (!suppress) {
      presented?.push(message);
      continue;
    }
    if (!presented) presented = messages.slice(0, index) as ChatMessage[];
    const withoutSummary = { ...message, changeSummary: undefined };
    if (!emptyAfterChangeSummary(withoutSummary)) presented.push(withoutSummary);
  }
  return presented ?? messages as ChatMessage[];
}
