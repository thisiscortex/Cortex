'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DotMessage, DotsSnapshot } from '@/lib/dots/types';

const STORAGE_KEY = 'cortex.dots.lastSeen.v1';

type LastSeen = Record<string, string>;

function readLastSeen(): LastSeen {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as LastSeen : {};
  } catch {
    return {};
  }
}

function writeLastSeen(value: LastSeen): void {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* storage full or disabled */ }
}

/** A dot message worth a badge: browser work still in progress is not one yet. */
function countsAsReply(message: DotMessage): boolean {
  return message.fromDot && message.activity?.status !== 'running';
}

function newestFromDot(messages: DotMessage[]): DotMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) if (countsAsReply(messages[i])) return messages[i];
  return null;
}

/** The later of Cortex's own mark and the account's read mark (read on the phone counts). */
function seenAt(local: string | undefined, server: string | null | undefined): string | undefined {
  if (!server) return local;
  return !local || server > local ? server : local;
}

export interface DotArrival { dotId: string; message: DotMessage }

/**
 * Unread replies per dot, remembered across launches and merged with the
 * account's read mark from chatgpt.com, so a reply read on the phone is read here. A dot seen for the first
 * time starts read, so existing history never shows up as a wall of unread.
 * `arrival` is the newest reply that came in while its panel was not in view,
 * for the bubble's peek.
 */
export function useDotsUnread(snapshot: DotsSnapshot, viewingDotId: string | null) {
  const [lastSeen, setLastSeen] = useState<LastSeen>({});
  const [arrival, setArrival] = useState<DotArrival | null>(null);
  const newestSeenRef = useRef<Record<string, string>>({});
  const primedRef = useRef(false);

  useEffect(() => { setLastSeen(readLastSeen()); }, []);

  useEffect(() => {
    if (snapshot.availability !== 'ready') return;
    let changed = false;
    const next = { ...lastSeen };
    for (const thread of snapshot.threads) {
      const dotId = thread.dot.id;
      const newest = newestFromDot(thread.messages);
      if (!newest) continue;
      if (!next[dotId] || (viewingDotId === dotId && next[dotId] < newest.createdAt)) {
        next[dotId] = newest.createdAt;
        changed = true;
      }
      const previous = newestSeenRef.current[dotId];
      const readElsewhere = !!thread.lastReadAt && thread.lastReadAt >= newest.createdAt;
      if (primedRef.current && previous && newest.createdAt > previous && viewingDotId !== dotId && !readElsewhere) {
        setArrival({ dotId, message: newest });
      }
      newestSeenRef.current[dotId] = newest.createdAt;
    }
    primedRef.current = true;
    if (changed) {
      setLastSeen(next);
      writeLastSeen(next);
    }
    // lastSeen is read, not a trigger: only new data or a newly viewed dot recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, viewingDotId]);

  useEffect(() => {
    if (arrival && viewingDotId === arrival.dotId) setArrival(null);
  }, [arrival, viewingDotId]);

  const unreadCount = useCallback((dotId: string) => {
    const thread = snapshot.threads.find((t) => t.dot.id === dotId);
    const seen = lastSeen[dotId] ? seenAt(lastSeen[dotId], thread?.lastReadAt) : undefined;
    if (!thread || !seen) return 0;
    return thread.messages.filter((m) => countsAsReply(m) && m.createdAt > seen).length;
  }, [lastSeen, snapshot]);

  const clearArrival = useCallback(() => setArrival(null), []);

  return useMemo(() => ({ unreadCount, arrival, clearArrival }), [arrival, clearArrival, unreadCount]);
}
