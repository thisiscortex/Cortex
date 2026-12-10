'use client';

import { useSyncExternalStore } from 'react';

function isApplePlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const subscribe = () => () => {};

/** Label a Cmd/Ctrl shortcut for the viewer's OS: `⌘F`/`⇧⌘F` or `Ctrl+F`/`Ctrl+Shift+F`. */
export function formatShortcut(key: string, { shift = false, apple }: { shift?: boolean; apple: boolean }): string {
  if (apple) return `${shift ? '⇧' : ''}⌘${key.toUpperCase()}`;
  return `Ctrl+${shift ? 'Shift+' : ''}${key.toUpperCase()}`;
}

/**
 * Hydration-safe OS-specific shortcut label. The server (and the hydrating
 * render) assume macOS, then the client corrects it on its first commit.
 */
export function usePlatformShortcut(key: string, options: { shift?: boolean } = {}): string {
  const apple = useSyncExternalStore(subscribe, isApplePlatform, () => true);
  return formatShortcut(key, { shift: options.shift, apple });
}
