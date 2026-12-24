'use client';

import { useCallback, useEffect, useState } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';

/** Whether the HUD is folded into its dot; the main process owns the window and says so. */
export function useJarvisCollapsed(inCall: boolean) {
  const [collapsed, setCollapsed] = useState(false);
  // At the top edge of a screen the bar is at the top and the rest grows downward.
  const [anchor, setAnchor] = useState<'top' | 'bottom'>('bottom');
  useEffect(() => getChatHudWindowBridge()?.onAnchor?.(setAnchor), []);
  useEffect(() => getChatHudWindowBridge()?.onCollapsed?.(setCollapsed), []);
  const expand = useCallback(() => { void getChatHudWindowBridge()?.setCollapsed?.(false); }, []);
  // The dot stands for a running call: once it ends, show what happened.
  useEffect(() => { if (collapsed && !inCall) expand(); }, [collapsed, inCall, expand]);
  return { collapsed, expand, anchor };
}
