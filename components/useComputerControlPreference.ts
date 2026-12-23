'use client';

import { useEffect, useRef } from 'react';
import { apiClient } from '@/lib/api-client';

/**
 * The app-wide Computer control choice, for drafts that have no stored row yet.
 * Read again on focus: the Chat HUD window can change it too.
 */
export function useComputerControlPreference(onValue: (enabled: boolean) => void) {
  const preference = useRef(false);
  const notify = useRef(onValue);
  notify.current = onValue;
  useEffect(() => {
    let active = true;
    const read = () => {
      apiClient.fetch('/api/settings')
        .then((response) => response.json())
        .then((settings) => {
          if (!active || typeof settings?.computerControl !== 'boolean') return;
          preference.current = settings.computerControl;
          notify.current(settings.computerControl);
        })
        .catch(() => { /* Keep the last known choice. */ });
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      active = false;
      window.removeEventListener('focus', read);
    };
  }, []);
  return preference;
}
