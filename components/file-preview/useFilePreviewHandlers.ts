'use client';

import { useEffect } from 'react';
import { invalidateUiRead, readUiResource } from '../session-workspace/uiReadCache';
import type { FilePreviewHandler } from '@/lib/file-preview/types';
import { useAppStore } from '@/lib/stores/app-store';

let installedRevision: string | undefined;

/**
 * Keep the shared file-preview extension set in step with what is installed.
 *
 * A hook rather than a component, mounted once next to the coordinator's other
 * install-state syncs: it renders nothing, and a component that renders nothing
 * is a hook wearing a costume.
 *
 * Refetches on two signals. `installedProducts` covers install and uninstall
 * inside this window; window focus covers the same happening in another window
 * or through the CLI, which is how apps are often removed.
 */
export function useFilePreviewHandlers(): void {
  const installedProducts = useAppStore((state) => state.installedProducts);
  const setFilePreviewHandlers = useAppStore((state) => state.setFilePreviewHandlers);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const body = await readUiResource<{ handlers?: FilePreviewHandler[] }>('/api/file-preview/handlers', Infinity);
        if (cancelled || !Array.isArray(body.handlers)) return;
        if (JSON.stringify(useAppStore.getState().filePreviewHandlers) !== JSON.stringify(body.handlers)) setFilePreviewHandlers(body.handlers);
      } catch {
        // No app can preview anything is the correct degraded answer: chips
        // simply do not appear. Never surfaced as an error the user must read.
      }
    };
    const revision = JSON.stringify(installedProducts);
    if (revision !== installedRevision) { installedRevision = revision; invalidateUiRead('/api/file-preview/handlers'); }
    void load();
    const onFocus = (): void => { invalidateUiRead('/api/file-preview/handlers'); void load(); };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [installedProducts, setFilePreviewHandlers]);
}
