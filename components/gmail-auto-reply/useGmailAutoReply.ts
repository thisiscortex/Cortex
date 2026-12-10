'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const ENDPOINT = '/api/gmail-auto-reply';
const INTENT_HEADER = { 'x-cortex-gmail-auto-reply': '1' };
const SAVE_DELAY_MS = 650;
// The add-on's MCP can change rules, provider and on/off from a chat; the row
// should follow within seconds. A read checks the Google connection (~0.4 s),
// so this stays well above the messenger panels' 4 s.
const STATUS_POLL_MS = 15_000;

/** Providers the host can classify mail with (lib/gmail-auto-reply/worker.ts). */
export const GMAIL_PROVIDERS = ['claude', 'codex', 'grok'] as const;
export type GmailProvider = (typeof GMAIL_PROVIDERS)[number];

/** Providers whose Gmail connector answered, each with its own mailbox. */
export interface GmailAccountChoice {
  provider: GmailProvider;
  account: string;
}

export interface GmailConnectResult {
  /** An error code, or null when the account was linked or a choice is needed. */
  error: string | null;
  choices?: GmailAccountChoice[];
}

/** Where mail comes from (lib/gmail-auto-reply/worker.ts). */
export type GmailSource = 'google' | 'connector';

export interface GmailRule {
  id: string;
  text: string;
}

export interface GmailActivity {
  id?: string;
  messageId?: string;
  threadId?: string;
  subject?: string;
  status?: string;
  reason?: string;
  /** When Cortex handled the message (ms). */
  at?: number;
}

export interface GmailState {
  connection: {
    connected: boolean;
    account: string | null;
    state: 'connected' | 'available' | 'unknown' | 'unavailable';
    canSend: boolean;
    error?: string;
  };
  enabled: boolean;
  installed?: boolean;
  /** null follows Cortex's default provider. */
  provider: GmailProvider | null;
  /** Absent from hosts that predate the connector choice: google. */
  source?: GmailSource;
  /** The provider whose Gmail connector the account is linked through. */
  connectorProvider?: GmailProvider | null;
  lastCheckedAt?: number | null;
  rules: GmailRule[];
  activity: GmailActivity[];
  account?: string | null;
  error?: string | null;
}

type Action =
  | { action: 'save' | 'enable'; rules: GmailRule[] }
  | { action: 'provider'; provider: GmailProvider | null }
  | { action: 'source'; source: GmailSource }
  | { action: 'connect'; provider?: GmailProvider }
  | { action: 'disable' };

function savedRules(rules: GmailRule[]) {
  return rules.filter(rule => rule.text.trim()).map(rule => ({ ...rule, text: rule.text.trim() }));
}

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = typeof data?.error === 'string' && /^[a-z0-9_]{1,80}$/.test(data.error)
      ? data.error : 'request_failed';
    throw new Error(error);
  }
  return data as T;
}

async function submit(action: Action) {
  return readResponse<unknown>(await fetch(ENDPOINT, {
    method: 'POST',
    headers: { ...INTENT_HEADER, 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  }));
}

/**
 * Gmail Auto-Reply state for the sidebar row and its settings dialog. One
 * instance per row: the dialog receives this hook's result rather than
 * fetching again. `visible` is false while the add-on is not installed (or the
 * row is hidden), and then nothing is fetched or polled.
 */
export function useGmailAutoReply(visible = true) {
  const [state, setState] = useState<GmailState | null>(null);
  const [draft, setDraft] = useState<GmailRule[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'status' | 'save' | 'action' | null>(null);
  const active = useRef(true);
  const loadGeneration = useRef(0);
  const statusRequest = useRef<Promise<void> | null>(null);
  const operation = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<GmailRule[] | null>(null);
  const saveQueue = useRef(Promise.resolve());

  const refresh = useCallback((force = false) => {
    if (!force && statusRequest.current) return statusRequest.current;
    const generation = ++loadGeneration.current;
    const pending = (async () => {
      try {
        const next = await readResponse<GmailState>(await fetch(ENDPOINT, { cache: 'no-store', headers: INTENT_HEADER }));
        if (!active.current || generation !== loadGeneration.current) return;
        setState(next);
        setError(current => current === 'status' ? null : current);
      } catch {
        if (active.current && generation === loadGeneration.current) setError(current => current ?? 'status');
      }
    })();
    statusRequest.current = pending;
    void pending.then(() => {
      if (statusRequest.current === pending) statusRequest.current = null;
    });
    return pending;
  }, []);

  const save = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const snapshot = unsaved.current;
    if (!snapshot) return saveQueue.current;
    const work = saveQueue.current.catch(() => undefined).then(async () => {
      if (snapshot !== unsaved.current) return;
      try {
        const rules = savedRules(snapshot);
        await submit({ action: 'save', rules });
        if (snapshot !== unsaved.current) return;
        unsaved.current = null;
        if (!active.current) return;
        loadGeneration.current++;
        setState(current => current && { ...current, rules });
        setError(current => current === 'save' ? null : current);
      } catch (cause) {
        if (active.current && snapshot === unsaved.current) setError('save');
        throw cause;
      }
    });
    saveQueue.current = work;
    return work;
  }, []);

  useEffect(() => {
    active.current = true;
    if (!visible) return () => { active.current = false; };
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('cortex:google-account-changed', onFocus);
    return () => {
      active.current = false;
      loadGeneration.current++;
      statusRequest.current = null;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('cortex:google-account-changed', onFocus);
      if (saveTimer.current) void save().catch(() => undefined);
    };
  }, [visible, refresh, save]);

  useEffect(() => {
    if (!visible) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, STATUS_POLL_MS);
    return () => window.clearInterval(interval);
  }, [visible, refresh]);

  function editRules(rules: GmailRule[]) {
    setDraft(rules);
    unsaved.current = rules;
    setError(current => current === 'save' ? null : current);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void save().catch(() => undefined); }, SAVE_DELAY_MS);
  }

  async function toggle(rules: GmailRule[]) {
    if (!state || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      // Disable must be able to stop the worker even if saving edits failed.
      if (!state.enabled) await save();
      await submit(state.enabled ? { action: 'disable' } : { action: 'enable', rules: savedRules(rules) });
      await refresh(true);
    } catch {
      if (active.current) setError(current => current ?? 'action');
    } finally {
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function setProvider(provider: GmailProvider | null) {
    if (!state || operation.current || state.provider === provider) return;
    operation.current = true;
    setBusy(true);
    const previous = state.provider;
    setState(current => current && { ...current, provider });
    try {
      await submit({ action: 'provider', provider });
      await refresh(true);
    } catch {
      if (active.current) {
        setState(current => current && { ...current, provider: previous });
        setError(current => current ?? 'action');
      }
    } finally {
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function setSource(source: GmailSource) {
    if (!state || operation.current || (state.source ?? 'google') === source) return null;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      await submit({ action: 'source', source });
      await refresh(true);
      return null;
    } catch (cause) {
      return cause instanceof Error ? cause.message : 'request_failed';
    } finally {
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  /**
   * Links the Gmail connector's account. With two providers on different
   * mailboxes nothing is linked yet: the choices come back and the caller asks.
   */
  async function connect(provider?: GmailProvider): Promise<GmailConnectResult> {
    if (!state || operation.current) return { error: null };
    operation.current = true;
    setBusy(true);
    try {
      const result = await submit({ action: 'connect', ...(provider ? { provider } : {}) }) as { choices?: GmailAccountChoice[] };
      if (Array.isArray(result?.choices)) return { error: null, choices: result.choices };
      await refresh(true);
      return { error: null };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'request_failed' };
    } finally {
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  function retry() {
    if (error === 'save') {
      void save().catch(() => undefined);
      return;
    }
    if (error === 'action') setError(null);
    void refresh();
  }

  return {
    state, rules: draft ?? state?.rules ?? [], hasDraft: draft !== null, busy, error,
    editRules, toggle, setProvider, setSource, connect, retry,
  };
}
