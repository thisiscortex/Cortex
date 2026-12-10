'use client';

import { subscribeSessionRuntime } from '../session-workspace/sessionRuntimePoller';
import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import type { PendingApprovalShape } from '@/lib/session-stream-events';
import { applySessionStreamEvent, createInitialSessionStreamState } from '@/lib/session-stream-reducer';

/** Read back pending approvals even when the turn belongs to another window. */
export function useSessionApprovalSync(
  sessionUrl: string | null,
  provider: EngineKind | undefined,
  approval: PendingApprovalShape | null,
  setApproval: Dispatch<SetStateAction<PendingApprovalShape | null>>,
) {
  const current = useRef(approval);
  current.current = approval;
  useEffect(() => {
    if (!sessionUrl || !provider) return;
    const url = new URL(sessionUrl, 'http://cortex.local');
    url.searchParams.set('provider', provider);
    url.searchParams.set('runtime', '1');
    let cancelled = false;
    const unsubscribe = subscribeSessionRuntime(url.pathname + url.search, 1000, () => {
      const before = current.current;
      return data => {
        if (cancelled || !Object.hasOwn(data, 'pendingApproval')) return;
        const next = data.pendingApproval
          ? applySessionStreamEvent(createInitialSessionStreamState(), data.pendingApproval, sessionUrl).state.pendingApproval
          : null;
        if (before?.id === next?.id) return;
        setApproval(value => cancelled || value !== before ? value : value?.id === next?.id ? value : next);
      };
    }, { notifyOnValidation: true });
    return () => { cancelled = true; unsubscribe(); };
  }, [sessionUrl, provider, setApproval]);
}
