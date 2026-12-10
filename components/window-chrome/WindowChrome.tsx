'use client';

import { useLayoutEffect } from 'react';

/** Restore native chrome appearance after React has hydrated the root HTML. */
export function WindowChrome() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (window.claudeSessions?.windowChrome === 'integrated-macos') {
      root.setAttribute('data-cortex-titlebar', 'integrated-macos');
    } else {
      root.removeAttribute('data-cortex-titlebar');
    }
  }, []);

  return null;
}
