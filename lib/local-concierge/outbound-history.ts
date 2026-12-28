import fs from 'node:fs';
import path from 'node:path';
import { callRecordingPath } from './call-recordings';
import type { LocalConciergeStore } from './store';

const MAX_ITEMS = 50;

export interface OutboundCallHistoryItem {
  id: string;
  startedAt: string;
  outcome: 'confirmed' | 'in_progress' | 'unfinished';
  summary: string | null;
  /** Local audio file, when this call was recorded. */
  recordingPath: string | null;
}

function existingRecording(attemptId: string, root: string): string | null {
  try {
    const file = callRecordingPath(attemptId, root);
    return fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Past outgoing calls on this machine, newest first, for the local renderer
 * only. Numbers are stored hashed, so none is returned.
 */
export function listOutboundCallHistory(store: Pick<LocalConciergeStore, 'root' | 'read'>): OutboundCallHistoryItem[] {
  const directory = path.join(store.root, 'campaigns');
  const items: OutboundCallHistoryItem[] = [];
  for (const name of fs.readdirSync(directory)) {
    let campaign;
    try { campaign = store.read(name); } catch { continue; }
    if (!campaign || campaign.targetKind !== 'direct_number') continue;
    for (const attempt of campaign.attempts) {
      if (!attempt.startedAt) continue;
      items.push({
        id: attempt.id,
        startedAt: attempt.startedAt,
        outcome: attempt.status === 'confirmed' ? 'confirmed'
          : attempt.endedAt === null ? 'in_progress' : 'unfinished',
        summary: attempt.summary,
        recordingPath: existingRecording(attempt.id, store.root),
      });
    }
  }
  return items.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, MAX_ITEMS);
}
