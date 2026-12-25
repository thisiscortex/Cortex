'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

export type WhatsAppBotState = 'stopped' | 'stopping' | 'loading' | 'qr' | 'authenticated' | 'syncing' | 'ready' | 'disconnected' | 'auth_failure';

export interface WhatsAppAccountView {
  id: string;
  label: string;
  linkedNumber: string | null;
  linked: boolean;
  autoReply: boolean;
  accountant: boolean;
  running: boolean;
  state: WhatsAppBotState;
  error?: string;
  notice?: string;
  percent?: number;
}
export interface WhatsAppAccountSettingsView {
  enabled: boolean;
  defaultProvider: 'claude' | 'codex';
  systemPrompt: string;
  replyMode: 'all' | 'only';
  allowlist: string[];
  blacklist: string[];
  maxReplies: number;
  replyWindowMinutes: number;
}

export function useWhatsAppAccounts(initialSelectedId = 'legacy-default') {
  const [accounts, setAccounts] = useState<WhatsAppAccountView[]>([]);
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [settings, setSettings] = useState<WhatsAppAccountSettingsView | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch('/api/bot', { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not read WhatsApp accounts.');
    const body = await response.json();
    const next = Array.isArray(body.accounts) ? body.accounts as WhatsAppAccountView[] : [];
    setAccounts(next);
    setSelectedId((current) => next.some((account) => account.id === current)
      ? current : next[0]?.id || 'legacy-default');
    return next;
  }, []);

  const refreshSettings = useCallback(async (accountId = selectedId) => {
    const response = await fetch(`/api/bot?accountId=${encodeURIComponent(accountId)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not read WhatsApp settings.');
    const body = await response.json();
    if (body.settings) setSettings(body.settings as WhatsAppAccountSettingsView);
    return body.settings as WhatsAppAccountSettingsView;
  }, [selectedId]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      try {
        const next = await refresh();
        if (cancelled) return;
        const active = next.some((account) => account.running || account.state !== 'stopped');
        timer = setTimeout(run, active ? 2_000 : 4_000);
      } catch {
        if (!cancelled) timer = setTimeout(run, 4_000);
      }
    };
    void run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [refresh]);

  useEffect(() => {
    setSettings(null);
    void refreshSettings(selectedId).catch(() => {});
  }, [selectedId, refreshSettings]);

  const mutate = useCallback(async (body: Record<string, unknown>) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok || value.ok === false) throw new Error(value.error || 'WhatsApp did not accept the change.');
    await refresh();
    return value as Record<string, unknown>;
  }, [refresh]);

  const create = useCallback(async () => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create' }),
    });
    const value = await response.json().catch(() => ({})) as Record<string, unknown>;
    const account = value.account as WhatsAppAccountView | undefined;
    if (account?.id) setSelectedId(account.id);
    if (Array.isArray(value.accounts)) setAccounts(value.accounts as WhatsAppAccountView[]);
    if (!response.ok || value.ok === false) throw new Error(typeof value.error === 'string' ? value.error : 'WhatsApp could not start this account.');
    return account;
  }, []);

  const select = useCallback((accountId: string) => setSelectedId(accountId), []);
  const selected = useMemo(
    () => accounts.find((account) => account.id === selectedId) || accounts[0] || null,
    [accounts, selectedId],
  );

  return {
    accounts,
    selected,
    selectedId,
    settings,
    select,
    create,
    mutate,
    refresh,
    refreshSettings,
  };
}
