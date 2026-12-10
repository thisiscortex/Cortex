import { useEffect } from 'react';

const POLL_MS = 8000;

/**
 * Keeps the renderer's App Store install state in step with the server.
 * Installs and removals are not only started from the Store panel: an agent can
 * run `appstore_install` through the Cortex MCP, and nothing tells the renderer.
 * Re-read on focus and on a slow timer while the window is visible.
 */
export function useInstalledProductsSync(refresh: () => unknown): void {
  useEffect(() => {
    const run = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    const id = window.setInterval(run, POLL_MS);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, [refresh]);
}
