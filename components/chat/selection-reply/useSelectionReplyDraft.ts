import { useSyncExternalStore } from 'react';
import type { TranscriptSelection } from '../selection/transcriptRange';
import { selectedReplyQuote } from './replyFormat';
export interface SelectionReplyDraft {
  id: string;
  rowKey: string;
  quote: string;
  anchorText: string;
  offset: number;
  comment: string;
}
const drafts = new Map<string, SelectionReplyDraft>();
const busyDrafts = new Set<string>();
let revision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => revision;
function refresh() {
  revision++;
  for (const listener of listeners) listener();
}
/** Renderer memory only; keys include the complete provider/source/project/session identity. */
export function useSelectionReplyDraft(sessionKey: string) {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  const draft = drafts.get(sessionKey) ?? null;
  const change = (comment: string) => {
    const current = drafts.get(sessionKey);
    if (current) {
      drafts.set(sessionKey, { ...current, comment });
      refresh();
    }
  };
  const dismiss = () => {
    if (draft && !busyDrafts.has(draft.id)) {
      drafts.delete(sessionKey);
      refresh();
    }
  };
  const start = (selection: TranscriptSelection) => {
    const quote = selectedReplyQuote(selection.text);
    if (!quote) return;
    drafts.set(sessionKey, {
      id: crypto.randomUUID(),
      rowKey: selection.rowKey,
      quote,
      anchorText: selection.text,
      offset: selection.offset,
      comment: '',
    });
    refresh();
  };
  const submit = async (send: (draft: SelectionReplyDraft) => Promise<void>) => {
    const current = drafts.get(sessionKey);
    if (!current || busyDrafts.has(current.id)) return;
    busyDrafts.add(current.id);
    refresh();
    try {
      await send(current);
      if (drafts.get(sessionKey)?.id === current.id) drafts.delete(sessionKey);
    } finally {
      busyDrafts.delete(current.id);
      refresh();
    }
  };
  return { draft, busy: !!draft && busyDrafts.has(draft.id), start, change, dismiss, submit };
}
