'use client';

import { useEffect } from 'react';
import { productAnalyticsEnabled, setAnalyticsBuildChannel, trackAnalyticsEvent } from '@/lib/analytics/client';
import { parseBuildChannel, parseRelayedAnalyticsEvent } from '@/lib/analytics/events';

interface DesktopLaunch {
  firstLaunch?: boolean;
  sessionStart?: boolean;
  pending?: unknown[];
  buildChannel?: unknown;
}

interface DesktopAnalyticsBridge {
  launch?: () => Promise<DesktopLaunch>;
  onEvent?: (callback: (event: unknown) => void) => () => void;
}

// Exists only in desktop builds whose product declares analytics
// (products/<product>/preload-extensions.js).
function desktopAnalyticsBridge(): DesktopAnalyticsBridge | undefined {
  return (window as unknown as { claudeSessions?: { analytics?: DesktopAnalyticsBridge } }).claudeSessions?.analytics;
}

function relay(value: unknown): void {
  const event = parseRelayedAnalyticsEvent(value);
  if (event) trackAnalyticsEvent(event.name, event.params);
}

/**
 * Sends launch events and forwards events Electron main relays from other
 * windows. Main claims launch state once per process, so a renderer reload
 * or a StrictMode double effect never double-counts a session.
 */
export function useDesktopAnalytics(): void {
  useEffect(() => {
    if (!productAnalyticsEnabled()) return;
    const bridge = desktopAnalyticsBridge();
    if (!bridge?.launch) return;
    const unsubscribe = bridge.onEvent?.(relay);
    bridge.launch()
      .then((launch) => {
        const channel = parseBuildChannel(launch?.buildChannel);
        if (channel) setAnalyticsBuildChannel(channel);
        if (launch?.firstLaunch === true) trackAnalyticsEvent('desktop_first_launch');
        if (launch?.sessionStart === true) trackAnalyticsEvent('desktop_session_start');
        if (Array.isArray(launch?.pending)) launch.pending.forEach(relay);
      })
      .catch(() => { /* analytics is best-effort */ });
    return () => unsubscribe?.();
  }, []);
}
