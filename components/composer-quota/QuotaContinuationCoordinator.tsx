'use client';

import { useEffect, useRef } from 'react';
import { getChatPopupMainBridge } from '@/lib/chat-popup';
import type { PreparedContinuation } from '@/components/session-continue/ContinueSessionDialog';
import { prepareQuotaContinuation } from './prepareQuotaContinuation';

/** Main workspace owns opening drafts; popup IPC carries identities, never transcript bytes. */
export default function QuotaContinuationCoordinator({ onPrepared, busy, conversationKey }: {
  onPrepared: (draft: PreparedContinuation) => void; busy: boolean; conversationKey: string | null;
}) {
  const current = useRef({ onPrepared, busy, conversationKey });
  current.current = { onPrepared, busy, conversationKey };
  useEffect(() => {
    const bridge = getChatPopupMainBridge();
    if (!bridge?.onContinueRequest || !bridge.continueActive || !bridge.resolveContinue) return;
    let operation: AbortController | null = null;
    const unsubscribe = bridge.onContinueRequest((request) => {
      void (async () => {
        if (current.current.busy || operation) { await bridge.resolveContinue!(request.requestId, { ok: false, code: 'switchSourceBusy' }); return; }
        const controller = new AbortController(); operation = controller;
        const initialKey = current.current.conversationKey;
        try {
          const draft = await prepareQuotaContinuation(request.source, request.targetProvider, controller.signal);
          if (controller.signal.aborted || !await bridge.continueActive!(request.requestId)) return;
          if (current.current.busy || current.current.conversationKey !== initialKey) throw new Error('The workspace changed.');
          current.current.onPrepared(draft);
          await bridge.resolveContinue!(request.requestId, { ok: true });
        } catch (reason) {
          if (!controller.signal.aborted) await bridge.resolveContinue!(request.requestId, { ok: false, code: String((reason as { code?: string })?.code || 'switchFailed') });
        } finally { if (operation === controller) operation = null; }
      })().catch(() => {});
    });
    return () => { unsubscribe(); operation?.abort(); };
  }, []);
  return null;
}
