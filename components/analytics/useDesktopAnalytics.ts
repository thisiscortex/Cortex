'use client';

import { useEffect } from 'react';
import { productAnalyticsEnabled, setAnalyticsBuildChannel, trackAnalyticsEvent } from '@/lib/analytics/client';
import { parseBuildChannel } from '@/lib/analytics/events';

interface DesktopLaunch {
  firstLaunch?: boolean;
  sessionStart?: boolean;
  buildChannel?: unknown;
}

interface DesktopAnalyticsBridge {
  launch?: () => Promise<DesktopLaunch>;
}

// Exists only in desktop builds whose product declares analytics
// (products/<product>/preload-extensions.js).
function desktopAnalyticsBridge(): DesktopAnalyticsBridge | undefined {
  return (window as unknown as { claudeSessions?: { analytics?: DesktopAnalyticsBridge } }).claudeSessions?.analytics;
}

/**
 * Sends launch events. Main claims launch state once per process, so a
 * renderer reload or a StrictMode double effect never double-counts a session.
 */
export function useDesktopAnalytics(): void {
  useEffect(() => {
    if (!productAnalyticsEnabled()) return;
    const bridge = desktopAnalyticsBridge();
    if (!bridge?.launch) return;
    bridge.launch()
      .then((launch) => {
        const channel = parseBuildChannel(launch?.buildChannel);
        if (channel) setAnalyticsBuildChannel(channel);
        if (launch?.firstLaunch === true) trackAnalyticsEvent('desktop_first_launch');
        if (launch?.sessionStart === true) trackAnalyticsEvent('desktop_session_start');
      })
      .catch(() => { /* analytics is best-effort */ });
  }, []);
}
