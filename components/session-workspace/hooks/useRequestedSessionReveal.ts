'use client';

import { useLayoutEffect, useRef } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import type { Source } from '../../ChatView';

export interface TaskNotificationSidebarRevealRequest {
  readonly id: number;
  readonly provider: EngineKind;
  readonly source: Source;
  readonly slug: string;
  readonly sessionId: string;
  readonly key: string;
  readonly sidebarTab?: 'local' | 'autoreply';
}

/** Expands and reveals one notification-selected row without taking keyboard focus. */
export function useRequestedSessionReveal(input: {
  requestId: number | null;
  sessionIndex: number;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  onHandled?: (requestId: number) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const handledRequestIdRef = useRef<number | null>(null);
  const latestRequestIdRef = useRef(input.requestId);
  latestRequestIdRef.current = input.requestId;
  const onHandledRef = useRef(input.onHandled);
  onHandledRef.current = input.onHandled;

  useLayoutEffect(() => {
    const requestId = input.requestId;
    if (requestId === null || input.sessionIndex < 0 || handledRequestIdRef.current === requestId) return;
    if (input.collapsed) {
      input.setCollapsed(false);
      return;
    }
    const row = rowRef.current;
    if (!row) return;
    const frame = window.requestAnimationFrame(() => {
      if (latestRequestIdRef.current !== requestId || rowRef.current !== row || !row.isConnected
        || handledRequestIdRef.current === requestId) return;
      handledRequestIdRef.current = requestId;
      row.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
      onHandledRef.current?.(requestId);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [input.collapsed, input.requestId, input.sessionIndex, input.setCollapsed]);

  return rowRef;
}
