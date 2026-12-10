'use client';

import { useEffect } from 'react';
import type { EngineKind } from '@/lib/engines/types';

/** Reports only this renderer's current canonical target and visible attention kind. */
export function useTaskNotificationFocusedAttention(input: {
  provider: EngineKind | null;
  slug: string | null;
  sessionId: string | null;
  pendingKind: 'approval' | 'question' | null;
  conversationKey: string | null;
}): void {
  useEffect(() => {
    void window.claudeSessions?.taskNotifications?.recordFocusedAttention?.({
      activation: input.provider && input.slug && input.sessionId
        ? { type: 'durable', provider: input.provider, slug: input.slug, sessionId: input.sessionId }
        : null,
      pendingKind: input.pendingKind,
      conversationKey: input.conversationKey,
    }).catch(() => undefined);
    return () => {
      void window.claudeSessions?.taskNotifications?.recordFocusedAttention?.({
        activation: null, pendingKind: null, conversationKey: null,
      }).catch(() => undefined);
    };
  }, [input.pendingKind, input.provider, input.sessionId, input.slug, input.conversationKey]);
}
