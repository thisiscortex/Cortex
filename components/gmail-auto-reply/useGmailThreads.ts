'use client';

import { useCallback, useEffect, useState } from 'react';

const ENDPOINT = '/api/gmail-auto-reply/threads';
const INTENT_HEADER = { 'x-cortex-gmail-auto-reply': '1' };
const POLL_MS = 15_000;

export type GmailThreadStatus = 'sent' | 'drafted' | 'review' | 'unknown';

export interface GmailThreadSummary {
  threadId: string;
  account: string;
  subject: string | null;
  from: string | null;
  status: GmailThreadStatus;
  updatedAt: number;
  count: number;
  needsReview: boolean;
}

export interface GmailThreadMessage {
  messageId: string;
  receivedAt: number;
  handledAt: number;
  from: string | null;
  subject: string | null;
  excerpt: string;
  status: GmailThreadStatus;
  rule: string | null;
  reason: string | null;
  reply: string | null;
  resolvedAt?: number | null;
}

export interface GmailThread {
  threadId: string;
  account: string;
  subject: string | null;
  messages: GmailThreadMessage[];
}

/** The threads Gmail Auto-Reply handled, polled while the Auto-reply tab shows them. */
export function useGmailThreads(active: boolean) {
  const [threads, setThreads] = useState<GmailThreadSummary[] | null>(null);
  const [seen, setSeen] = useState<Record<string, number>>(readSeen);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(ENDPOINT, { cache: 'no-store', headers: INTENT_HEADER });
      if (!response.ok) return;
      const body = await response.json() as { threads?: GmailThreadSummary[] };
      if (Array.isArray(body.threads)) setThreads(body.threads);
    } catch { /* keep the last list */ }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [active, refresh]);

  const markSeen = useCallback((threadId: string, updatedAt: number) => {
    setSeen((current) => {
      if ((current[threadId] ?? 0) >= updatedAt) return current;
      const next = { ...current, [threadId]: updatedAt };
      try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* view-only state */ }
      return next;
    });
  }, []);

  return { threads, refresh, seen, markSeen };
}

// Which thread updates this viewer has opened: a per-device convenience for
// the unread dot, never needed for correctness.
const SEEN_KEY = 'cortex.gmailAutoReply.seenThreads.v1';
function readSeen(): Record<string, number> {
  try {
    const value = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '{}') as unknown;
    return value && typeof value === 'object' ? value as Record<string, number> : {};
  } catch {
    return {};
  }
}

export async function resolveGmailThreadMessage(threadId: string, messageId: string): Promise<GmailThread | null> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    cache: 'no-store',
    headers: { ...INTENT_HEADER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resolve', threadId, messageId }),
  });
  if (!response.ok) throw new Error('resolve_failed');
  const body = await response.json() as { thread?: GmailThread };
  return body.thread ?? null;
}

export async function fetchGmailThread(threadId: string): Promise<GmailThread | null> {
  const response = await fetch(`${ENDPOINT}?id=${encodeURIComponent(threadId)}`, { cache: 'no-store', headers: INTENT_HEADER });
  if (!response.ok) return null;
  const body = await response.json() as { thread?: GmailThread };
  return body.thread ?? null;
}
