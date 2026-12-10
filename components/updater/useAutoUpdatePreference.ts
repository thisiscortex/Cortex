'use client';

import { useEffect, useState } from 'react';
import { AUTO_UPDATE_PREFERENCE_CHANGED } from './autoUpdatePreference';

/** Keep the running workspace in sync with the separate native About window. */
export function useAutoUpdatePreference(initialEnabled: boolean): boolean {
  const [enabled, setEnabled] = useState(initialEnabled);

  useEffect(() => { setEnabled(initialEnabled); }, [initialEnabled]);

  useEffect(() => {
    let disposed = false;
    let pending: AbortController | null = null;
    const refresh = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch('/api/settings', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const settings = await response.json();
        if (!disposed && !controller.signal.aborted && typeof settings.autoUpdateEnabled === 'boolean') {
          setEnabled(settings.autoUpdateEnabled);
        }
      } catch {
        // A failed preference read must not erase the last known choice.
      } finally {
        clearTimeout(timeout);
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const channel = typeof BroadcastChannel === 'undefined'
      ? null : new BroadcastChannel(AUTO_UPDATE_PREFERENCE_CHANGED);
    if (channel) channel.onmessage = () => { void refresh(); };
    window.addEventListener(AUTO_UPDATE_PREFERENCE_CHANGED, refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
    return () => {
      disposed = true;
      pending?.abort();
      channel?.close();
      window.removeEventListener(AUTO_UPDATE_PREFERENCE_CHANGED, refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return enabled;
}
