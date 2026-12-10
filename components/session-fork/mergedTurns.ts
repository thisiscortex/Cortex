import type { MergedTurnsBlockData } from '../chat/composites/MergedTurnsBlock';
import { providerLabel } from '../session-workspace/providerInfo';
import { assistantBrandForKey } from '../session-workspace/sessionIdentity';
import type { MergeHistoryView } from './usePendingMerge';

/** Joined merges → display blocks for the parent transcript. */
export function mergedTurnsFromHistory(history: readonly MergeHistoryView[]): readonly MergedTurnsBlockData[] {
  return history.map((entry) => ({
    key: entry.mergeId,
    createdAt: entry.createdAt,
    label: `Merged from ${providerLabel(entry.child.provider)}`,
    brand: assistantBrandForKey(`${entry.child.provider}:`),
    messages: entry.messages.map((message) => ({ role: message.role, text: message.text })),
  }));
}
