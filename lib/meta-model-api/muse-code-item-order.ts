import type { MuseItem } from './muse-code-subagent-events';

const ORDERED_KINDS = new Set(['userMessage', 'agentMessage', 'reasoning', 'toolCall']);

/** MSP calls may finish after a later answer. Project their start order. */
export function createMuseItemCompletionQueue(emit: (item: MuseItem) => void) {
  const pending: Array<{ item: MuseItem; complete: boolean }> = [];
  const byId = new Map<string, (typeof pending)[number]>();
  const emitted = new Set<string>();
  const drain = () => {
    while (pending[0]?.complete) {
      const entry = pending.shift()!;
      if (entry.item.itemId) {
        byId.delete(entry.item.itemId);
        emitted.add(entry.item.itemId);
      }
      emit(entry.item);
    }
  };
  return {
    started(item: MuseItem) {
      if (!ORDERED_KINDS.has(item.kind) || !item.itemId || byId.has(item.itemId) || emitted.has(item.itemId)) return;
      const entry = { item, complete: false };
      pending.push(entry);
      byId.set(item.itemId, entry);
    },
    completed(item: MuseItem) {
      if (!ORDERED_KINDS.has(item.kind)) { emit(item); return; }
      if (item.itemId && emitted.has(item.itemId)) return;
      const existing = item.itemId ? byId.get(item.itemId) : undefined;
      if (existing) { existing.item = item; existing.complete = true; }
      else {
        const entry = { item, complete: true };
        pending.push(entry);
        if (item.itemId) byId.set(item.itemId, entry);
      }
      drain();
    },
    get incomplete() { return pending.length > 0; },
  };
}
