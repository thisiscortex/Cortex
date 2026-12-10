'use client';

import { useEffect, useRef } from 'react';

/** Focus after asynchronous history/approval rendering, without changing turn ownership. */
export function useNotificationAttentionFocus(reopenQuestion: () => void) {
  const reopen = useRef(reopenQuestion);
  reopen.current = reopenQuestion;
  useEffect(() => {
    const surface = window as unknown as {
      chatPopup?: { onFocusAttention?: (cb: (kind: string) => void) => () => void };
      chatHud?: { onFocusAttention?: (cb: (kind: string) => void) => () => void };
    };
    const bridge = surface.chatPopup || surface.chatHud || window.claudeSessions?.taskNotifications;
    let cancel = () => {};
    const unsubscribe = bridge?.onFocusAttention?.((kind: string) => {
      cancel();
      if (kind !== 'approval' && kind !== 'question') return;
      if (kind === 'question') reopen.current();
      const selector = kind === 'question'
        ? '.approval-message .aq-option, .aq-modal .aq-option'
        : '.approval-message .approval-actions button';
      const focus = () => {
        const control = document.querySelector<HTMLButtonElement>(selector);
        if (!control || !control.getClientRects().length) return false;
        control.scrollIntoView({ block: 'nearest' });
        control.focus();
        return true;
      };
      if (focus()) return;
      const observer = new MutationObserver(() => { if (focus()) cancel(); });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style'] });
      const timeout = window.setTimeout(() => cancel(), 10000);
      cancel = () => { observer.disconnect(); window.clearTimeout(timeout); };
    });
    return () => { cancel(); unsubscribe?.(); };
  }, []);
}
