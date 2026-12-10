'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ConnectStatus, type CopilotkitProject, type OpStatus } from './openbot-api';

/**
 * The guided CopilotKit sign-in, and turning the app on afterwards.
 *
 * Extracted because there are now two places a person can do this: the setup
 * flow they land in after choosing Copilot, and the settings page they come
 * back to later. Upstream's own instructions are three CLI commands and two
 * secrets to copy by hand; all of that lives behind this, and two copies of it
 * would be two things to keep in step.
 *
 * NO KEY EVER PASSES THROUGH HERE. The server runs the CLI, saves what comes
 * back, and reports only whether each secret arrived — `ConnectStatus` carries
 * booleans, never values.
 */
export function useCopilotkit(onChanged: () => Promise<void>) {
  const [connect, setConnect] = useState<ConnectStatus | null>(null);
  const [op, setOp] = useState<OpStatus | null>(null);
  const [projects, setProjects] = useState<CopilotkitProject[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const connecting = connect?.state === 'signing-in' || connect?.state === 'fetching';
  const running = op?.state === 'running';

  const connectApi = useCallback(async (action: 'connect' | 'cancel' | 'status', force = false) => {
    const body = await api<{ status: ConnectStatus }>('/api/openbot/copilotkit', {
      method: 'POST',
      body: JSON.stringify({ action, ...(force ? { force: true } : {}) }),
    });
    setConnect(body.status);
    return body.status;
  }, []);

  // A sign-in happens in a browser this app does not control, so the only way
  // to know it landed is to ask.
  useEffect(() => {
    if (!connecting) return;
    const timer = setInterval(async () => {
      try {
        const status = await connectApi('status');
        if (status.state === 'success') await onChanged();
      } catch {
        // The next tick is a second away.
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [connecting, connectApi, onChanged]);

  /*
   * Opening the sign-in page for them is the whole point: `copilotkit login
   * --json` deliberately does NOT open a browser, precisely so that a window
   * like this one can.
   */
  const openedAuthUrl = useRef<string | null>(null);
  useEffect(() => {
    const url = connect?.authUrl;
    if (!url || openedAuthUrl.current === url) return;
    openedAuthUrl.current = url;
    window.open(url, '_blank', 'noopener');
  }, [connect?.authUrl]);

  // `copilotkit project select` refuses to run without a terminal, so the
  // picker it would have shown is drawn by the caller from this list.
  useEffect(() => {
    if (!connect?.needsProject) return;
    void api<{ projects: CopilotkitProject[] }>('/api/openbot/copilotkit', {
      method: 'POST',
      body: JSON.stringify({ action: 'projects' }),
    })
      .then((body) => setProjects(body.projects))
      .catch(() => setProjects([]));
  }, [connect?.needsProject]);

  const chooseProject = useCallback(async (
    action: 'use-project' | 'create-project',
    payload: Record<string, string>,
  ) => {
    setBusy(true);
    setMessage(null);
    try {
      const body = await api<{ status: ConnectStatus }>('/api/openbot/copilotkit', {
        method: 'POST',
        body: JSON.stringify({ action, ...payload }),
      });
      setConnect(body.status);
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not set that project up');
    } finally {
      setBusy(false);
    }
  }, [onChanged]);

  /*
   * Saving a key somebody already holds, rather than minting a second one.
   *
   * CopilotKit never shows an existing key again, so "connect again" quietly
   * leaves a dead key in their dashboard. This is the way out of that.
   */
  const saveExistingKey = useCallback(async (key: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/appstore/openbot-config', {
        method: 'PUT',
        body: JSON.stringify({ intelligence: { apiKey: key.trim() } }),
      });
      setConnect(null);
      setMessage('Saved.');
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not save that key');
    } finally {
      setBusy(false);
    }
  }, [onChanged]);

  // The first build is around five gigabytes and takes minutes, so the phase
  // and the percentage are polled — a control that says only "working" for
  // that long is indistinguishable from a hang, and was reported as one.
  useEffect(() => {
    if (!op || op.state !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
          method: 'POST',
          body: JSON.stringify({ action: 'op-status' }),
        });
        setOp(body.status);
        if (body.status.state !== 'running') await onChanged();
      } catch {
        // The next tick is seconds away.
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [op, onChanged]);

  const runOp = useCallback(async (action: 'intelligence-up' | 'intelligence-down') => {
    setBusy(true);
    setMessage(null);
    try {
      const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setOp(body.status);
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'That did not start');
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    busy,
    chooseProject,
    connect,
    connectApi,
    connecting,
    message,
    op,
    projects,
    running,
    runOp,
    saveExistingKey,
    setConnect,
    setMessage,
  };
}
