'use client';

import { useCallback } from 'react';
import { getChatPopupMainBridge, type ChatPopupTarget } from '@/lib/chat-popup';

/** Opens a durable local session in its one-per-identity native popup. */
export function useOpenChatPopup(): (target: ChatPopupTarget) => void {
  return useCallback((target) => {
    void getChatPopupMainBridge()?.open(target).catch(() => {
      // Electron main owns target/sender validation; absence outside desktop is a no-op.
    });
  }, []);
}
