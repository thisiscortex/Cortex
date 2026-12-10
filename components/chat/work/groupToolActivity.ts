import type { TurnActivityEntry } from '../composites/TurnActivityDisclosure';

export type ToolGroupItem = {
  index: number;
  entry: Extract<TurnActivityEntry, { type: 'tool' | 'progress' }>;
};

export type WorkTimelineItem =
  | { type: 'tools'; index: number; items: ToolGroupItem[] }
  | { type: 'entry'; index: number; entry: Exclude<TurnActivityEntry, { type: 'tool' }> };

/** Group adjacent tool calls and their descriptions without crossing actual prose. */
export function groupToolActivity(entries: TurnActivityEntry[]): WorkTimelineItem[] {
  const result: WorkTimelineItem[] = [];
  let pending: ToolGroupItem[] = [];
  const flush = () => {
    if (!pending.length) return;
    if (pending.some(({ entry }) => entry.type === 'tool')) {
      result.push({ type: 'tools', index: pending[0].index, items: pending });
    } else {
      // Defensive: an orphan description is still text, never silently dropped.
      for (const { index, entry } of pending) if (entry.type === 'progress') result.push({ type: 'entry', index, entry });
    }
    pending = [];
  };
  entries.forEach((entry, index) => {
    if (entry.type === 'tool' || (entry.type === 'progress' && entry.source === 'tool')) {
      pending.push({ index, entry });
    } else {
      flush();
      result.push({ type: 'entry', index, entry });
    }
  });
  flush();
  return result;
}
