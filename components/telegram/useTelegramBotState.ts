'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type TelegramBotState =
  | 'stopped'
  | 'stopping'
  | 'loading'
  | 'qr'
  | 'password'
  | 'authenticated'
  | 'ready'
  | 'disconnected'
  | 'auth_failure'
  | 'needs_credentials'
  | 'missing_dependency';

export type TelegramAutoReplyMode = 'off' | 'claude' | 'codex';

export interface TelegramCredentialsView {
  apiId: number | null;
  apiHashConfigured: boolean;
  configured: boolean;
  linked: boolean;
}

export const TELEGRAM_STATE_LABEL: Record<TelegramBotState, { text: string; color: string }> = {
  stopped: { text: 'Not running', color: '#555' },
  stopping: { text: 'Stopping…', color: '#f5a623' },
  loading: { text: 'Starting…', color: '#f5a623' },
  qr: { text: 'Scan QR code', color: '#f5a623' },
  password: { text: 'Password needed', color: '#f5a623' },
  authenticated: { text: 'Connecting…', color: '#f5a623' },
  ready: { text: 'Connected', color: '#22c55e' },
  disconnected: { text: 'Disconnected', color: '#f87171' },
  auth_failure: { text: 'Login failed', color: '#f87171' },
  needs_credentials: { text: 'Needs api_id', color: '#f87171' },
  missing_dependency: { text: 'Not installed', color: '#f87171' },
};

const IDLE_POLL_MS = 4000;

/** States that mean the sidecar is mid-transition and still worth polling. */
const TRANSIENT: ReadonlySet<TelegramBotState> = new Set([
  'loading', 'qr', 'password', 'authenticated', 'stopping',
]);

function modeFromProviders(providers: Partial<Record<'claude' | 'codex' | 'local', boolean>>): TelegramAutoReplyMode {
  if (providers.claude) return 'claude';
  if (providers.codex) return 'codex';
  return 'off';
}

/**
 * Owns everything the Telegram panel needs: sidecar status polling, the QR
 * image, logs, the persona draft, the api_id/api_hash form, and the two-step
 * verification password.
 *
 * Polling mirrors the WhatsApp control: every 2s while the sidecar is running
 * or mid-transition, then idle, so an unused add-on does not hammer the route.
 */
export function useTelegramBotState(visible: boolean) {
  const [state, setState] = useState<TelegramBotState>('stopped');
  const [running, setRunning] = useState(false);
  const [passwordHint, setPasswordHint] = useState<string | undefined>(undefined);
  const [credentials, setCredentials] = useState<TelegramCredentialsView | null>(null);
  const [actioning, setActioning] = useState(false);
  const [error, setError] = useState('');

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  // Open the QR overlay only on the transition INTO the qr state, so dismissing
  // it does not immediately reopen on the next poll.
  const previousState = useRef<TelegramBotState>('stopped');

  const [logs, setLogs] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  const [autoReplyMode, setAutoReplyMode] = useState<TelegramAutoReplyMode>('off');
  const [savingReply, setSavingReply] = useState(false);
  const [personaDraft, setPersonaDraft] = useState('');
  const [personaSaving, setPersonaSaving] = useState(false);
  const [personaSaved, setPersonaSaved] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/telegram-bot');
      const data = await res.json();
      setRunning(data.running === true);
      setState((data.state as TelegramBotState) || 'stopped');
      setPasswordHint(typeof data.passwordHint === 'string' ? data.passwordHint : undefined);
      setCredentials((current) => (current
        ? { ...current, configured: data.credentialsConfigured === true }
        : current));
    } catch {
      // A transient fetch failure must not wipe the panel; the next poll retries.
    }
  }, []);

  // Provider choice and persona live in the server's settings and can change
  // outside this panel (an agent, another window), so they are re-read, not
  // read once. /api/status carries them under `settings`.
  const personaServerRef = useRef('');
  const personaDraftRef = useRef('');
  personaDraftRef.current = personaDraft;
  const refreshSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      const providers = data?.settings?.telegramAutoReplyProviders;
      if (providers) setAutoReplyMode(modeFromProviders(providers));
      const persona = data?.settings?.telegramSystemPrompt;
      // Never overwrite text the user is typing: follow the server only while
      // the draft still equals the last value the server had.
      if (typeof persona === 'string' && persona !== personaServerRef.current) {
        if (personaDraftRef.current === personaServerRef.current) setPersonaDraft(persona);
        personaServerRef.current = persona;
      }
    } catch {
      // Defaults stay; the panel is still usable.
    }
  }, []);

  const refreshCredentials = useCallback(async () => {
    try {
      const res = await fetch('/api/telegram-bot/credentials');
      const data = await res.json();
      if (data?.credentials) setCredentials(data.credentials as TelegramCredentialsView);
    } catch {
      // Leave the last known view in place.
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    void refreshStatus();
    void refreshCredentials();
    void refreshSettings();
  }, [visible, refreshStatus, refreshCredentials, refreshSettings]);

  // Linking finishes after the panel opened (QR scan, 2FA), and the status poll
  // only carries `configured`, so re-read `linked` when the sidecar becomes ready.
  useEffect(() => {
    if (visible && state === 'ready') void refreshCredentials();
  }, [visible, state, refreshCredentials]);

  useEffect(() => {
    if (!visible) return;
    // Keep a slow poll while idle: an agent can start the sidecar through the
    // Cortex MCP, and the QR pop-up must appear without the user touching the
    // panel. Polling quickly only while the sidecar is active.
    const active = running || TRANSIENT.has(state);
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void refreshStatus();
    }, active ? 2000 : IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [visible, running, state, refreshStatus]);

  useEffect(() => {
    if (!visible) return;
    const run = () => { if (document.visibilityState !== 'hidden') void refreshSettings(); };
    const timer = setInterval(run, 5000);
    window.addEventListener('focus', run);
    return () => { clearInterval(timer); window.removeEventListener('focus', run); };
  }, [visible, refreshSettings]);

  useEffect(() => {
    if (state === 'qr' && previousState.current !== 'qr') setShowQr(true);
    if (state !== 'qr') setShowQr(false);
    previousState.current = state;
  }, [state]);

  useEffect(() => {
    if (state !== 'qr') { setQrDataUrl(null); return; }
    let cancelled = false;
    const load = () => {
      void fetch('/api/telegram-bot/qr')
        .then((r) => r.json())
        .then((d) => { if (!cancelled) setQrDataUrl(d.dataUrl || null); })
        .catch(() => { /* the next tick retries */ });
    };
    load();
    // Telegram's login token expires and the sidecar writes a fresh one, so the
    // image has to be re-read rather than fetched once.
    const timer = setInterval(load, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [state]);

  const toggle = useCallback(async () => {
    setActioning(true);
    setError('');
    try {
      const res = await fetch('/api/telegram-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: running ? 'stop' : 'start' }),
      });
      const data = await res.json();
      if (data?.ok === false && data.error) setError(String(data.error));
      await refreshStatus();
    } catch {
      setError('Could not reach Telegram. Try again.');
    } finally {
      setActioning(false);
    }
  }, [running, refreshStatus]);

  const refreshLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await fetch('/api/telegram-bot/logs');
      const data = await res.json();
      setLogs(typeof data.logs === 'string' ? data.logs : '');
    } catch {
      setLogs('');
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const saveCredentials = useCallback(async (apiId: string, apiHash: string) => {
    setError('');
    try {
      const res = await fetch('/api/telegram-bot/credentials', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiId: Number(apiId), apiHash }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(String(data?.error || 'Could not save the credentials.'));
        return false;
      }
      setCredentials(data.credentials as TelegramCredentialsView);
      await refreshStatus();
      return true;
    } catch {
      setError('Could not save the credentials.');
      return false;
    }
  }, [refreshStatus]);

  const unlink = useCallback(async (revokeCredentials: boolean) => {
    setError('');
    try {
      const res = await fetch('/api/telegram-bot/credentials', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revokeCredentials }),
      });
      const data = await res.json();
      if (data?.credentials) setCredentials(data.credentials as TelegramCredentialsView);
      await refreshStatus();
    } catch {
      setError('Could not unlink the account.');
    }
  }, [refreshStatus]);

  const submitPassword = useCallback(async (password: string) => {
    setError('');
    try {
      const res = await fetch('/api/telegram-bot/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || data?.ok === false) {
        setError(String(data?.error || 'Telegram did not accept the password.'));
        return false;
      }
      await refreshStatus();
      return true;
    } catch {
      setError('Could not submit the password.');
      return false;
    }
  }, [refreshStatus]);

  const setAutoReply = useCallback(async (mode: TelegramAutoReplyMode) => {
    setSavingReply(true);
    const previous = autoReplyMode;
    setAutoReplyMode(mode);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramAutoReplyProviders: {
            claude: mode === 'claude',
            codex: mode === 'codex',
            local: false,
          },
        }),
      });
      if (!res.ok) setAutoReplyMode(previous);
    } catch {
      setAutoReplyMode(previous);
    } finally {
      setSavingReply(false);
    }
  }, [autoReplyMode]);

  const savePersona = useCallback(async () => {
    const trimmed = personaDraft.trim();
    if (!trimmed) return;
    setPersonaSaving(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegramSystemPrompt: trimmed }),
      });
      const data = await res.json();
      // PATCH /api/settings answers with the settings object itself.
      if (typeof data?.telegramSystemPrompt === 'string') {
        personaServerRef.current = data.telegramSystemPrompt;
        setPersonaDraft(data.telegramSystemPrompt);
      }
      setPersonaSaved(res.ok);
    } catch {
      setPersonaSaved(false);
    } finally {
      setPersonaSaving(false);
    }
  }, [personaDraft]);

  return {
    state,
    running,
    passwordHint,
    credentials,
    actioning,
    error,
    qrDataUrl,
    showQr,
    setShowQr,
    logs,
    logsLoading,
    autoReplyMode,
    savingReply,
    personaDraft,
    setPersonaDraft,
    personaSaving,
    personaSaved,
    setPersonaSaved,
    toggle,
    refreshLogs,
    saveCredentials,
    unlink,
    submitPassword,
    setAutoReply,
    savePersona,
  };
}
