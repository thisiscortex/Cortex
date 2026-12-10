'use client';

// What a chat agent did to mini apps with the mini_app_* tools, as the desktop
// app reports it. Every view that lists or shows a mini app rereads on a change,
// so it looks the same as after the matching click.

import { useEffect, useRef } from 'react';
import { installedAppsBridge } from './bridge';
import type { MiniAppAgentEvent } from './types';

export function useMiniAppAgentEvents(listener: (event: MiniAppAgentEvent) => void, enabled = true): void {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    if (!enabled) return;
    return installedAppsBridge()?.onAgentEvent?.((event) => latest.current(event));
  }, [enabled]);
}

/** `refresh` runs when the agent changed or deleted a mini app. */
export function useMiniAppAgentChanges(refresh: () => void, enabled = true): void {
  useMiniAppAgentEvents((event) => { if (event.type === 'changed' || event.type === 'removed') refresh(); }, enabled);
}
