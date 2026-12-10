'use client';

// A hosted mini app as a ProjectRunController: its preview window is the
// running app. Run opens it, Reload reloads it (opening it again reloads the
// open window), Stop closes it, Debug opens it with DevTools. Whether it is
// open is read from the main process (html-preview:status), so closing the
// window by hand turns the dot grey too.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import type { ProjectRunAction, ProjectRunController } from '../session-workspace/project-bar/projectRun';

const POLL_MS = 2_000;

function previewBridge() {
  if (typeof window === 'undefined') return null;
  const bridge = window.claudeSessions;
  return bridge?.openHtmlPreview && bridge.htmlPreviewStatus && bridge.closeHtmlPreview ? bridge : null;
}

export function useHostedPreviewRun(path: string | null, enabled: boolean): ProjectRunController {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<ProjectRunAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = enabled && !!path;
  const pathRef = useRef(path);
  pathRef.current = path;

  const refresh = useCallback(async () => {
    const bridge = previewBridge();
    const current = pathRef.current;
    if (!bridge || !current) return;
    try {
      const status = await bridge.htmlPreviewStatus!(current);
      if (pathRef.current === current) setOpen(status.open);
    } catch {
      // Keep the last known state; the next poll tries again.
    }
  }, []);

  useEffect(() => {
    setOpen(false); setError(null); setPending(null);
    if (!active) return;
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, POLL_MS);
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [active, path, refresh]);

  const act = useCallback((action: ProjectRunAction) => {
    const bridge = previewBridge();
    const current = pathRef.current;
    if (!bridge || !current) return;
    setPending(action); setError(null);
    const call = action === 'stop' ? bridge.closeHtmlPreview!(current) : bridge.openHtmlPreview!(current);
    void Promise.resolve(call)
      .then(() => { if (pathRef.current === current) setOpen(action !== 'stop'); })
      .catch((reason: unknown) => { setError(ipcErrorMessage(reason, 'The preview did not respond.')); void refresh(); })
      .finally(() => setPending(null));
  }, [refresh]);

  const debug = useCallback(() => {
    const bridge = previewBridge();
    const current = pathRef.current;
    if (!bridge?.debugHtmlPreview || !current) return;
    setError(null);
    void Promise.resolve(bridge.debugHtmlPreview(current))
      .then(() => { if (pathRef.current === current) setOpen(true); })
      .catch((reason: unknown) => setError(ipcErrorMessage(reason, 'The preview did not respond.')));
  }, []);

  const available = active && !!previewBridge();
  return {
    state: open ? 'running' : 'idle',
    pending,
    error,
    target: path,
    available,
    act,
    debug: available ? debug : null,
  };
}
