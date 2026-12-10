'use client';

import { useEffect, useRef } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { clearSubagentClientCaches } from '@/components/subagents/cacheControl';

export function useChatLockSurfaceFocus(target: { provider: EngineKind; slug: string; sessionId: string } | null, onRevoked: () => void) {
  const lockIdRef = useRef<string | null>(null);
  const revokedRef = useRef(onRevoked); revokedRef.current = onRevoked;
  useEffect(() => {
    const api = window.claudeSessions?.chatLock;
    if (!api || !target) return undefined;
    let disposed = false;
    const refresh = async () => {
      const locks = await api.status().catch(() => []);
      if (disposed) return;
      const lock = locks.find((item) => item.unlockedTargets?.some((candidate) => candidate.provider === target.provider && candidate.slug === target.slug && candidate.sessionId === target.sessionId));
      if (!lock && lockIdRef.current) {
        lockIdRef.current = null;
        clearSubagentClientCaches();
        revokedRef.current();
        return;
      }
      lockIdRef.current = lock?.id ?? null;
      if (lock) void api.setFocused({ lockId: lock.id, focused: document.hasFocus() });
    };
    const focus = () => { const lockId = lockIdRef.current; if (lockId) void api.setFocused({ lockId, focused: true }); };
    const blur = () => { const lockId = lockIdRef.current; if (lockId) void api.setFocused({ lockId, focused: false }); };
    void refresh(); const unsubscribe = api.onChanged(() => void refresh());
    window.addEventListener('focus', focus); window.addEventListener('blur', blur);
    return () => { disposed = true; const lockId = lockIdRef.current; if (lockId) void api.setFocused({ lockId, focused: false }); unsubscribe(); window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); };
  }, [target?.provider, target?.slug, target?.sessionId]);
}
