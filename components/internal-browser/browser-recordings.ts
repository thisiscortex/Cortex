import type { BrowserActionRecordingContext, BrowserContextItem } from '../InternalBrowser';

export function browserActionRecordings(
  contextItems: BrowserContextItem[],
  savedRecordings: BrowserActionRecordingContext[],
): BrowserActionRecordingContext[] {
  const savedIds = new Set(savedRecordings.map((item) => item.id));
  const drafts = contextItems.filter((item): item is BrowserActionRecordingContext => (
    item.kind === 'action-recording' && !savedIds.has(item.id)
  ));
  return [...drafts, ...savedRecordings];
}

export function clipped(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function formatShortDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
