'use client';

import { useEffect, useRef, useState } from 'react';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { cliSourceForProvider } from '../providerInfo';
import { sessionRowKey } from '../sessionRowActions';

export type SessionAttentionKind = 'task_completed' | 'approval_required' | 'question_required';

export interface SessionAttention {
  readonly kind: SessionAttentionKind;
  readonly excerpt: string;
  readonly emittedAt: number;
}

interface SessionAttentionEvent {
  kind: SessionAttentionKind;
  activation: { type: 'durable'; provider: EngineKind; slug: string; sessionId: string };
  body: string;
  emittedAt: number;
}

const MAX_ATTENTION_ROWS = 128;
const KINDS = new Set<SessionAttentionKind>(['task_completed', 'approval_required', 'question_required']);

function boundedIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function parseSessionAttentionEvent(value: unknown): SessionAttentionEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const event = value as Partial<SessionAttentionEvent>;
  const activation = event.activation;
  if (!KINDS.has(event.kind as SessionAttentionKind)
    || !activation || activation.type !== 'durable'
    || !(ENGINE_KINDS as readonly string[]).includes(activation.provider)
    || !boundedIdentity(activation.slug) || !boundedIdentity(activation.sessionId)
    || typeof event.body !== 'string' || event.body.length > 180 || /[\u0000-\u001f\u007f]/.test(event.body)
    || !Number.isFinite(event.emittedAt)) return null;
  return event as SessionAttentionEvent;
}

function excerptFor(event: SessionAttentionEvent): string {
  if (event.kind === 'approval_required') return 'Permission required';
  if (event.kind === 'question_required') return 'Question waiting';
  return event.body.trim() || 'Task complete';
}

export function applySessionAttention(
  current: ReadonlyMap<string, SessionAttention>,
  value: unknown,
  activeKey: string | null,
): ReadonlyMap<string, SessionAttention> {
  const event = parseSessionAttentionEvent(value);
  if (!event) return current;
  const key = sessionRowKey(
    event.activation.provider,
    cliSourceForProvider(event.activation.provider),
    event.activation.slug,
    event.activation.sessionId,
  );
  if (key === activeKey) return current;
  const previous = current.get(key);
  if (previous && previous.emittedAt > event.emittedAt) return current;
  const next = new Map(current);
  next.delete(key);
  next.set(key, { kind: event.kind, excerpt: excerptFor(event), emittedAt: event.emittedAt });
  while (next.size > MAX_ATTENTION_ROWS) next.delete(next.keys().next().value!);
  return next;
}

export function clearSessionAttention(
  current: ReadonlyMap<string, SessionAttention>,
  activeKey: string | null,
): ReadonlyMap<string, SessionAttention> {
  if (!activeKey || !current.has(activeKey)) return current;
  const next = new Map(current);
  next.delete(activeKey);
  return next;
}

/** Keeps ephemeral unread activity for durable sessions that are not selected. */
export function useSessionAttention(activeKey: string | null): ReadonlyMap<string, SessionAttention> {
  const [attention, setAttention] = useState<ReadonlyMap<string, SessionAttention>>(() => new Map());
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  useEffect(() => window.claudeSessions?.taskNotifications?.onSessionActivity?.((value) => {
    setAttention((current) => applySessionAttention(current, value, activeKeyRef.current));
  }), []);
  useEffect(() => setAttention((current) => clearSessionAttention(current, activeKey)), [activeKey]);

  return attention;
}
