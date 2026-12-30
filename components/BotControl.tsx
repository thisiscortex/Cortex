'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSubscriberStatus } from './session-workspace/hooks/useSubscriberStatus';
import { refreshSubscriberNow } from './session-workspace/subscriberPoller';
import { useTranslations } from 'next-intl';
import type { Project, ProjectSession } from '@/lib/types';
import { copyTextToClipboard, openClaudeDesktopAction } from '@/lib/browser-actions';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Landmark,
  QrCode,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import AccountantSettingsModal from './AccountantSettingsModal';
import { AppOverlay } from './NativeViewOcclusion';
import { buildResumeWebhookDetails, RESUME_WEBHOOK_URL, type ResumeWebhookDetails } from '@/lib/reflex-webhook';
import { InboundCallAssistantControl } from './local-concierge/LocalConciergeRealtimeSupervisor';
import MessengerAutoReplySection from './messengers/MessengerAutoReplySection';
import GmailAutoReplyControl from './gmail-auto-reply/GmailAutoReplyControl';
import WhatsAppAccountSection from './messengers/WhatsAppAccountSection';
import WhatsAppAccountRoles from './messengers/WhatsAppAccountRoles';
import WhatsAppRunControl from './messengers/WhatsAppRunControl';
import AutoReplySettings from './messengers/AutoReplySettings';
import SettingsSection from './messengers/SettingsSection';
import { ReflexWorkspaceButton } from './reflex-workspace/ReflexWorkspaceButton';
import { ReflexAccessPanel } from './reflex-workspace/ReflexAccessPanel';
import MessengerRow from './messengers/MessengerRow';
import { SectionFeatureIcon, featuredSection } from './sidebar-section/SectionFeatureIcon';
import messengerStyles from './messengers/messengers.module.css';
import TelegramBotControl from './telegram/TelegramBotControl';
import { WhatsAppAccountTabs } from './messengers/WhatsAppAccountTabs';
import { useWhatsAppAccounts } from './messengers/hooks/useWhatsAppAccounts';
import { OPEN_PROVIDER_SIGN_IN_EVENT } from './provider-signout/events';
import { isClaudeDesktopRequiredCode } from './provider-onboarding/cliErrorPredicates';
import {
  isProvider,
  PROVIDERS,
  providerControlLabel,
  providerMark,
  UNATTENDED_PROVIDERS,
} from './session-workspace/providerInfo';
import type { ActiveLocalSession, Provider } from './session-workspace/types';
import { whatsappAgentProviderLabel, type WhatsAppAgentProvider } from '@/lib/messengers/providers';

const WORKSPACE_PROVIDERS = ['claude', 'codex', 'local'] as const;

const REFLEX_FEATURE = featuredSection('#8B7BFF');

// ── Cortex Reflex alerts (sound + desktop notification) ────

// Short two-tone chime via WebAudio so we don't need to ship an audio asset.
function playResumeChime() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + i * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.16);
    });
    setTimeout(() => ctx.close().catch(() => { }), 800);
  } catch {
    // Audio is best-effort; never let it break polling.
  }
}

function notifyResume(event: { event: string; session_id?: string | null; reason?: string | null }) {
  playResumeChime();

  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const session = event.session_id ? event.session_id.slice(0, 8) : 'unknown';
  const title =
    event.event === 'resume_done'
      ? 'Resume completed'
      : event.event === 'resume_failed'
        ? 'Resume failed'
        : 'Resuming session';
  const body =
    event.event === 'resume_failed'
      ? `Session ${session}: ${event.reason || 'error'}`
      : `Session ${session}`;
  try {
    new Notification(title, { body, tag: 'claude-resume' });
  } catch {
    // ignore notification failures
  }
}

// ── App Store ──────────────────────────────────────────────

// ── Sidebar controls (WhatsApp bot + Cortex Reflex) ────────

type BotState = 'stopped' | 'stopping' | 'loading' | 'qr' | 'authenticated' | 'syncing' | 'ready' | 'disconnected' | 'auth_failure';
type AutoReplyMode = 'off' | WhatsAppAgentProvider;
const BOT_STATE_LABEL: Record<BotState, { text: string; color: string }> = {
  stopped: { text: 'Not running', color: '#555' },
  stopping: { text: 'Stopping…', color: '#f5a623' },
  loading: { text: 'Starting…', color: '#f5a623' },
  qr: { text: 'Scan QR code', color: '#f5a623' },
  authenticated: { text: 'Connecting…', color: '#f5a623' },
  syncing: { text: 'Syncing chats…', color: '#f5a623' },
  ready: { text: 'Connected', color: '#22c55e' },
  disconnected: { text: 'Disconnected', color: '#f87171' },
  auth_failure: { text: 'Auth failed', color: '#f87171' },
};

function modeFromProviders(providers: Record<Provider, boolean>): AutoReplyMode {
  if (providers.claude) return 'claude';
  if (providers.codex) return 'codex';
  if (providers.grok) return 'grok';
  if (providers.antigravity) return 'antigravity';
  if (providers.meta) return 'meta';
  return 'off';
}

function activeLocalSessionFromKey(activeKey: string | null): ActiveLocalSession | null {
  if (!activeKey) return null;
  const parts = activeKey.split(':');
  const activeProvider = parts[0];
  if (!isProvider(activeProvider) || parts[1] !== 'local') return null;
  const sessionId = parts.at(-1);
  return sessionId ? { provider: activeProvider, sessionId } : null;
}

export default function BotControl({
  whatsappVisible,
  accountantInstalled,
  telegramVisible,
  gmailVisible,
  remoteResumeVisible,
  activeLocalSession,
  accountRefreshSignal,
}: {
  whatsappVisible: boolean;
  accountantInstalled: boolean;
  telegramVisible: boolean;
  /** The Gmail Auto-Reply add-on is installed. */
  gmailVisible: boolean;
  remoteResumeVisible: boolean;
  activeLocalSession: ActiveLocalSession | null;
  accountRefreshSignal: number;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('botControl');
  const whatsappAccounts = useWhatsAppAccounts();
  const [botState, setBotState] = useState<BotState>('stopped');
  const [botRunning, setBotRunning] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [botError, setBotError] = useState('');
  const [botNotice, setBotNotice] = useState('');
  const [providerRequiredOpen, setProviderRequiredOpen] = useState(false);
  const [providerSignInFor, setProviderSignInFor] = useState<WhatsAppAgentProvider | null>(null);
  const closeProviderSignIn = () => {
    const target = providerSignInFor;
    setProviderSignInFor(null);
    if (target) window.dispatchEvent(new CustomEvent(OPEN_PROVIDER_SIGN_IN_EVENT, { detail: { provider: target } }));
  };

  const [autoReplyMode, setAutoReplyMode] = useState<AutoReplyMode>('off');
  const [savingReply, setSavingReply] = useState(false);
  // The persona/system prompt the WhatsApp bot answers with (its "soul"). Edited
  // as free text and saved on blur rather than per-keystroke.
  const [personaDraft, setPersonaDraft] = useState('');
  const [personaSaving, setPersonaSaving] = useState(false);
  const [personaSaved, setPersonaSaved] = useState(false);
  const { remoteResume, setRemoteResume, resumeError, setResumeError, resumeAction, setResumeAction, resumeEmail, setResumeEmail } = useSubscriberStatus(notifyResume);
  const [savingResume, setSavingResume] = useState(false);
  // Collapsed by default so the section is a single summary row; the per-provider
  // toggles and webhook details only take space once the user expands it.
  const [resumeExpanded, setResumeExpanded] = useState(false);
  // Surface a resume error even if the section is collapsed — it shouldn't be
  // silently hidden behind the summary row.
  useEffect(() => {
    if (resumeError) setResumeExpanded(true);
  }, [resumeError]);
  // Per-provider account emails (Claude / Codex), resolved on app open. The two
  // accounts can differ, so the webhook info shows each independently.
  const [accountEmails, setAccountEmails] = useState<Partial<Record<Provider, string>>>({});
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [webhookDetails, setWebhookDetails] = useState<ResumeWebhookDetails<Provider> | null>(null);
  const [webhookLoading, setWebhookLoading] = useState(false);
  // Local CLI session picker inside the webhook modal, so the session_id can be
  // filled from a real local session instead of the placeholder.
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [localSessions, setLocalSessions] = useState<ProjectSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  // Which provider's local CLI sessions the picker is currently listing. Lets
  // the user browse either list regardless of the webhook's current provider;
  // picking a session switches the payload to that provider.
  const [pickerProvider, setPickerProvider] = useState<Provider>('claude');

  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [botLogs, setBotLogs] = useState<string>('');
  const [logsLoading, setLogsLoading] = useState(false);
  const logsRequestRef = useRef(0);
  const selectedWhatsAppAccountIdRef = useRef(whatsappAccounts.selectedId);
  selectedWhatsAppAccountIdRef.current = whatsappAccounts.selectedId;
  const [accountantSettingsOpen, setAccountantSettingsOpen] = useState(false);

  useEffect(() => {
    const close = () => setSettingsModalOpen(false);
    window.addEventListener('cortex:whatsapp-settings-close', close);
    return () => window.removeEventListener('cortex:whatsapp-settings-close', close);
  }, []);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [whatsappLinked, setWhatsappLinked] = useState(false);
  // Previous polled bot state, so the QR overlay opens on the transition into
  // 'qr' rather than on every poll while it stays in 'qr'.
  const prevBotStateRef = useRef<BotState>('stopped');
  // Lets toggleBot() force an immediate re-poll after start/stop instead of
  // waiting for the (possibly 20s, when idle) next scheduled tick.
  const pollBotRef = useRef<() => void>(() => { });


  // Bounded retry counter for re-resolving a still-missing account email (see
  // the effect below). Reset whenever an explicit refresh is requested.
  const missingEmailRetriesRef = useRef(0);

  const applyAccountEmailResults = useCallback((results: unknown) => {
    const next: Partial<Record<Provider, string>> = {};
    for (const r of Array.isArray(results) ? results : []) {
      if (!r || typeof r !== 'object') continue;
      const result = r as { provider?: unknown; ok?: unknown; email?: unknown };
      if (!isProvider(result.provider)) continue;
      if (result.ok && typeof result.email === 'string' && result.email) {
        next[result.provider] = result.email;
      }
    }
    setAccountEmails(next);
  }, []);

  // One hook polls every account in one request. Mirror only the selected
  // account into the existing controls so the rest of this coordinator remains
  // unchanged while account ownership stays in feature components.
  useEffect(() => {
    const account = whatsappAccounts.selected;
    if (!account) return;
    setBotRunning(account.running);
    setBotState(account.state);
    setWhatsappLinked(account.linked);
    if (account.error) setBotError(account.error);
    else if (account.running) setBotError('');
    setBotNotice(account.running && account.notice ? account.notice : '');
    const prev = prevBotStateRef.current;
    if (account.state === 'qr' && prev !== 'qr') setShowQr(true);
    else if (account.state === 'ready' || account.state === 'stopped' || account.state === 'stopping') setShowQr(false);
    prevBotStateRef.current = account.state;
  }, [whatsappAccounts.selected]);

  useEffect(() => { pollBotRef.current = () => { void whatsappAccounts.refresh(); }; }, [whatsappAccounts.refresh]);

  // Poll QR image when in qr state.
  useEffect(() => {
    if (botState !== 'qr') { setQrDataUrl(null); return; }
    let cancelled = false;
    const poll = () =>
      fetch(`/api/bot/qr?accountId=${encodeURIComponent(whatsappAccounts.selectedId)}`)
        .then((r) => r.json())
        .then((d) => { if (!cancelled) setQrDataUrl(d.dataUrl); })
        .catch(() => { });
    poll();
    const id = setInterval(poll, 3000);
    return () => { cancelled = true; clearInterval(id); };
  }, [botState, whatsappAccounts.selectedId]);

  // Load the auto-reply setting, and re-read it while the panel is open: an
  // agent (or another window) can change the provider or persona, and the
  // panel must not keep showing the value it read at mount.
  const personaServerRef = useRef('');
  const personaDraftRef = useRef('');
  personaDraftRef.current = personaDraft;
  useEffect(() => {
    // Invalidate an in-flight log request from the account we just left. A
    // slow response must never paint that account's logs into the new tab.
    logsRequestRef.current += 1;
    setBotError('');
    setBotNotice('');
    setBotLogs('');
    setLogsLoading(false);
    setPersonaDraft('');
    setPersonaSaved(false);
    personaServerRef.current = '';
    personaDraftRef.current = '';
    prevBotStateRef.current = whatsappAccounts.selected?.state ?? 'stopped';
    setShowQr(false);
  }, [whatsappAccounts.selectedId]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      whatsappAccounts.refreshSettings()
        .then((settings) => {
          if (cancelled) return;
          setAutoReplyMode(settings?.enabled ? settings.defaultProvider : 'off');
          const persona = settings?.systemPrompt;
          // Never overwrite text the user is typing: only follow the server
          // while the draft still equals the last value the server had.
          if (typeof persona === 'string' && persona !== personaServerRef.current) {
            if (personaDraftRef.current === personaServerRef.current) setPersonaDraft(persona);
            personaServerRef.current = persona;
          }
        })
        .catch(() => { });
    };
    load();
    const id = window.setInterval(load, 5000);
    window.addEventListener('focus', load);
    return () => { cancelled = true; window.clearInterval(id); window.removeEventListener('focus', load); };
  }, [whatsappAccounts.refreshSettings, whatsappAccounts.selectedId]);

  // Report the signed-in Claude and Codex account emails once per app open,
  // independent of the resume-subscriber toggle. The server resolves and
  // registers each provider best-effort; we reuse the resolved emails to show
  // both accounts in the Cortex Reflex webhook info below.
  const refreshAccountEmails = useCallback((forceCookieRefresh = false, showLoading = true) => {
    if (showLoading) setAccountsLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    return fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceCookieRefresh }),
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((d) => {
        applyAccountEmailResults(d?.results);
      })
      .catch(() => { })
      .finally(() => {
        window.clearTimeout(timeout);
        if (showLoading) setAccountsLoading(false);
      });
  }, [applyAccountEmailResults]);

  useEffect(() => {
    refreshAccountEmails();
  }, [refreshAccountEmails]);

  // Re-resolve emails after a CLI login completes — a provider that was logged
  // out on app open (so its email was blank) now resolves without a restart.
  // Force a cookie-cache refresh so a fresh Claude login isn't read as stale.
  useEffect(() => {
    if (accountRefreshSignal > 0) {
      missingEmailRetriesRef.current = 0;
      refreshAccountEmails(true);
    }
  }, [accountRefreshSignal, refreshAccountEmails]);

  // A provider that's logged out on app open leaves its email blank. Logins that
  // don't go through the in-app CLI login card — an external `codex login`, or
  // the ChatGPT web flow — never bump accountRefreshSignal, so the email would
  // stay blank until the app is reopened. While either tracked email is still
  // missing, re-resolve on a bounded interval; stop once both resolve (or after
  // the cap) so we don't keep re-registering with the shop indefinitely.
  useEffect(() => {
    if (accountsLoading) return;
    if (accountEmails.claude && accountEmails.codex) {
      missingEmailRetriesRef.current = 0;
      return;
    }
    if (missingEmailRetriesRef.current >= 20) return;
    const id = setTimeout(() => {
      missingEmailRetriesRef.current += 1;
      refreshAccountEmails(false, false);
    }, 6000);
    return () => clearTimeout(id);
  }, [accountsLoading, accountEmails.claude, accountEmails.codex, refreshAccountEmails]);


  // Ask for desktop-notification permission when Cortex Reflex is turned on.
  useEffect(() => {
    const anyRemoteResume = PROVIDERS.some((item) => remoteResume[item]);
    if (
      anyRemoteResume &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default'
    ) {
      Notification.requestPermission().catch(() => { });
    }
  }, [remoteResume]);

  const toggleBot = async () => {
    setActioning(true);
    setBotError('');
    if (!botRunning) {
      // Start anyway (linking WhatsApp still works); just tell the user that
      // replies need at least one signed-in provider.
      fetch('/api/bot/auto-reply-default')
        .then((r) => r.json())
        .then((d) => { if (Array.isArray(d?.active) && d.active.length === 0) setProviderRequiredOpen(true); })
        .catch(() => { });
    }
    try {
      const res = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: botRunning ? 'stop' : 'start', accountId: whatsappAccounts.selectedId }),
      });
      const data = await res.json();
      if (data?.ok === false && data.error) setBotError(String(data.error));
      pollBotRef.current();
    } catch {
      setBotError(t('whatsappUnreachable'));
    } finally {
      setActioning(false);
    }
  };

  const refreshBotLogs = useCallback(async () => {
    const accountId = whatsappAccounts.selectedId;
    const requestId = ++logsRequestRef.current;
    setLogsLoading(true);
    try {
      const res = await fetch(`/api/bot/logs?accountId=${encodeURIComponent(accountId)}`);
      const data = await res.json();
      if (requestId !== logsRequestRef.current || selectedWhatsAppAccountIdRef.current !== accountId) return;
      setBotLogs(typeof data.logs === 'string' ? data.logs : '');
    } catch {
      if (requestId !== logsRequestRef.current || selectedWhatsAppAccountIdRef.current !== accountId) return;
      setBotLogs('');
    } finally {
      if (requestId === logsRequestRef.current && selectedWhatsAppAccountIdRef.current === accountId) {
        setLogsLoading(false);
      }
    }
  }, [whatsappAccounts.selectedId]);

  useEffect(() => {
    if (settingsModalOpen) void refreshBotLogs();
  }, [refreshBotLogs, settingsModalOpen, whatsappAccounts.selectedId]);

  const openBotSettings = () => {
    setSettingsModalOpen(true);
    void refreshBotLogs();
  };

  const addWhatsAppAccount = async () => {
    setActioning(true);
    setBotError('');
    try {
      await whatsappAccounts.create();
      setSettingsModalOpen(false);
      setShowQr(true);
    } catch (error) {
      setBotError(error instanceof Error ? error.message : 'Could not add a WhatsApp account.');
    } finally { setActioning(false); }
  };

  const renameWhatsAppAccount = async (label: string) => {
    await whatsappAccounts.mutate({ action: 'rename', accountId: whatsappAccounts.selectedId, label });
  };

  const removeSelectedWhatsAppAccount = async () => {
    await whatsappAccounts.mutate({ action: 'remove', accountId: whatsappAccounts.selectedId, confirm: true });
  };

  const cancelNewAccountLinking = async () => {
    setActioning(true);
    try {
      await removeSelectedWhatsAppAccount();
      setShowQr(false);
    } catch (error) {
      setBotError(error instanceof Error ? error.message : 'Could not cancel WhatsApp linking.');
    } finally { setActioning(false); }
  };

  // Accountant opens on its own number, which need not be the one selected for auto-reply.
  const accountantAccount = whatsappAccounts.selected?.accountant
    ? whatsappAccounts.selected
    : whatsappAccounts.accounts.find((account) => account.accountant) ?? whatsappAccounts.selected;
  const accountantAccountId = accountantAccount?.id ?? whatsappAccounts.selectedId;

  const openAccountant = () => {
    const openNativeWindow = window.claudeSessions?.accountant?.open;
    if (!openNativeWindow) {
      setAccountantSettingsOpen(true);
      return;
    }
    void openNativeWindow(accountantAccountId).catch(() => {
      // The regular web/dev fallback remains available if Electron cannot open
      // the dedicated surface.
      setAccountantSettingsOpen(true);
    });
  };

  const setAutoReplySelection = async (mode: AutoReplyMode) => {
    const previous = autoReplyMode;
    setSavingReply(true);
    if (mode !== 'off') {
      // A signed-out provider cannot answer, so don't save it: explain, then
      // open that provider's sign-in when the user dismisses the alert.
      let active: unknown = null;
      try {
        const res = await fetch('/api/bot/auto-reply-default');
        active = (await res.json())?.active;
      } catch { /* unknown: let the save below decide */ }
      if (Array.isArray(active) && !active.includes(mode)) {
        setProviderSignInFor(mode);
        setSavingReply(false);
        return;
      }
    }
    setAutoReplyMode(mode);
    try {
      const res = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_settings',
          accountId: whatsappAccounts.selectedId,
          enabled: mode !== 'off',
          ...(mode !== 'off' ? { defaultProvider: mode } : {}),
        }),
      });
      if (!res.ok) throw new Error();
      const s = await res.json();
      setAutoReplyMode(s.settings?.enabled ? s.settings.defaultProvider : 'off');
    } catch {
      setAutoReplyMode(previous);
    } finally {
      setSavingReply(false);
    }
  };

  const savePersona = async () => {
    const trimmed = personaDraft.trim();
    if (!trimmed) return;
    setPersonaSaving(true);
    setPersonaSaved(false);
    try {
      const res = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_settings', accountId: whatsappAccounts.selectedId, systemPrompt: trimmed }),
      });
      if (!res.ok) throw new Error();
      const s = await res.json();
      if (typeof s.settings?.systemPrompt === 'string') {
        personaServerRef.current = s.settings.systemPrompt;
        setPersonaDraft(s.settings.systemPrompt);
      }
      setPersonaSaved(true);
    } catch {
      // leave the draft as typed; the user can retry the blur/save
    } finally {
      setPersonaSaving(false);
    }
  };

  const toggleRemoteResumeProvider = async (provider: Provider, next: boolean) => {
    const previous = remoteResume;
    const providers = { ...remoteResume, [provider]: next };
    setSavingResume(true);
    setRemoteResume(providers);
    setResumeError(null);
    setResumeAction(null);
    try {
      const res = await fetch('/api/subscriber', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-providers', providers }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        if (isClaudeDesktopRequiredCode(data.code)) {
          setResumeAction({
            code: data.code,
            actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
            actionLabel: typeof data.actionLabel === 'string' ? data.actionLabel : undefined,
            actionKind: typeof data.actionKind === 'string' ? data.actionKind : undefined,
          });
        }
        throw new Error(data.error || 'Could not update Cortex Reflex');
      }
      setRemoteResume({
        claude: data.providers?.claude === true,
        codex: data.providers?.codex === true,
        meta: false,
        local: data.providers?.local === true,
        antigravity: false,
        grok: false,
        kimi: false,
      });
      if (data.email) setResumeEmail(data.email);
      applyAccountEmailResults(data.accounts);
      await refreshAccountEmails(true);
      void refreshSubscriberNow(true);
    } catch (err) {
      setRemoteResume(previous);
      const message = err instanceof Error ? err.message : 'Could not update Cortex Reflex';
      setResumeError(message);
    } finally {
      setSavingResume(false);
    }
  };

  const recheckRemoteResume = async () => {
    setSavingResume(true);
    setResumeError(null);
    setResumeAction(null);
    try {
      const res = await fetch('/api/subscriber', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-providers', providers: remoteResume, forceCookieRefresh: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        if (isClaudeDesktopRequiredCode(data.code)) {
          setResumeAction({
            code: data.code,
            actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
            actionLabel: typeof data.actionLabel === 'string' ? data.actionLabel : undefined,
            actionKind: typeof data.actionKind === 'string' ? data.actionKind : undefined,
          });
        }
        throw new Error(data.error || 'Could not recheck Claude Desktop status');
      }
      setRemoteResume({
        claude: data.providers?.claude === true,
        codex: data.providers?.codex === true,
        meta: false,
        local: data.providers?.local === true,
        antigravity: false,
        grok: false,
        kimi: false,
      });
      if (data.email) setResumeEmail(data.email);
      applyAccountEmailResults(data.accounts);
      await refreshAccountEmails(true);
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : 'Could not recheck Claude Desktop status');
    } finally {
      setSavingResume(false);
    }
  };

  const selectedResumeProvider = (): Provider => {
    if (activeLocalSession) return activeLocalSession.provider;
    if (remoteResume.local && !remoteResume.claude && !remoteResume.codex) return 'local';
    if (remoteResume.codex && !remoteResume.claude) return 'codex';
    return 'claude';
  };

  const resolveResumeEmail = async () => {
    const provider = selectedResumeProvider();

    const res = await fetch('/api/subscriber', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve-email', provider, forceCookieRefresh: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false || !data.email) {
      if (isClaudeDesktopRequiredCode(data.code)) {
        setResumeAction({
          code: data.code,
          actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
          actionLabel: typeof data.actionLabel === 'string' ? data.actionLabel : undefined,
          actionKind: typeof data.actionKind === 'string' ? data.actionKind : undefined,
        });
      }
      throw new Error(data.error || 'Could not resolve resume account email');
    }
    setResumeEmail(data.email);
    return { email: data.email as string, provider: (data.provider || provider) as Provider };
  };

  const openResumeCurl = async () => {
    setCopyState('idle');
    setResumeError(null);
    setWebhookDetails(null);
    setSessionPickerOpen(false);
    setWebhookModalOpen(true);
    setWebhookLoading(true);
    try {
      const { email, provider } = await resolveResumeEmail();
      const sessionId = activeLocalSession?.provider === provider ? activeLocalSession.sessionId : null;
      setWebhookDetails(buildResumeWebhookDetails(email, provider, sessionId));
    } catch (err) {
      setCopyState('error');
      setResumeError(err instanceof Error ? err.message : 'Could not load curl details');
      setWebhookModalOpen(false);
    } finally {
      setWebhookLoading(false);
    }
  };

  // Fetch the local CLI sessions for the modal's provider, newest first and
  // de-duped by id, so the picker can offer real session ids.
  const loadLocalSessions = useCallback(async (provider: Provider) => {
    setSessionsLoading(true);
    try {
      const res = await fetch(`/api/projects?provider=${provider}`);
      const projects = (await res.json()) as Project[];
      const flat = Array.isArray(projects) ? projects.flatMap((p) => p.sessions || []) : [];
      const seen = new Set<string>();
      const unique = flat
        .slice()
        .sort((a, b) => b.mtime - a.mtime)
        .filter((s) => (seen.has(s.sessionId) ? false : (seen.add(s.sessionId), true)));
      setLocalSessions(unique);
    } catch {
      setLocalSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const toggleSessionPicker = () => {
    const next = !sessionPickerOpen;
    setSessionPickerOpen(next);
    if (next && webhookDetails) {
      const p = webhookDetails.payload.provider;
      setPickerProvider(p);
      void loadLocalSessions(p);
    }
  };

  const switchPickerProvider = (provider: Provider) => {
    if (provider === pickerProvider) return;
    setPickerProvider(provider);
    void loadLocalSessions(provider);
  };

  const selectResumeSession = (sessionId: string) => {
    if (!webhookDetails) return;
    // Picking a session also commits its provider; use that provider's account
    // email so the payload stays internally consistent.
    const email = accountEmails[pickerProvider] ?? webhookDetails.payload.email;
    setWebhookDetails(buildResumeWebhookDetails(email, pickerProvider, sessionId));
    setSessionPickerOpen(false);
  };

  const copyResumeCurl = async () => {
    if (!webhookDetails) return;
    setCopyState('idle');
    setResumeError(null);
    try {
      await copyTextToClipboard(webhookDetails.curl);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 1600);
    } catch (err) {
      setCopyState('error');
      setResumeError(err instanceof Error ? err.message : 'Could not copy curl');
    }
  };

  // A running bot can report a slower startup step, such as a Chrome repair.
  const stateInfo = botNotice && botState === 'loading'
    ? { text: 'Reinstalling Chrome…', color: '#f5a623' }
    : botState === 'syncing' && typeof whatsappAccounts.selected?.percent === 'number'
      ? { ...BOT_STATE_LABEL.syncing, text: `${BOT_STATE_LABEL.syncing.text} ${whatsappAccounts.selected.percent}%` }
      : BOT_STATE_LABEL[botState];

  return (
    <>
      {/* QR overlay */}
      {showQr && (
        <AppOverlay className="qr-overlay" onClick={() => setShowQr(false)}>
          <div className="qr-card" onClick={(e) => e.stopPropagation()}>
            <div className="qr-title">{t("scanWithWhatsapp")}</div>
            <div className="qr-subtitle">
              Open WhatsApp › Settings › Linked Devices › Link a Device
            </div>
            {qrDataUrl
              ? <img src={qrDataUrl} alt={ui('whatsAppQRCode')} className="qr-image" />
              : <div className="qr-placeholder">{t("generatingQr")}</div>
            }
            <button className="qr-dismiss" onClick={() => setShowQr(false)}>{t("dismiss")}</button>
            {whatsappAccounts.selectedId !== 'legacy-default' && !whatsappLinked ? (
              <button className="qr-dismiss" disabled={actioning} onClick={() => void cancelNewAccountLinking()}>{t('cancelLinking')}</button>
            ) : null}
          </div>
        </AppOverlay>
      )}

      {providerSignInFor && (
        <AppOverlay className="qr-overlay" onClick={closeProviderSignIn}>
          <div
            className="qr-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="provider-sign-in-title"
            aria-describedby="provider-sign-in-body"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qr-title" id="provider-sign-in-title">
              {t("providerSignInRequiredTitle", { provider: whatsappAgentProviderLabel(providerSignInFor) })}
            </div>
            <div className="qr-subtitle" id="provider-sign-in-body">
              {t("providerSignInRequiredBody", { provider: whatsappAgentProviderLabel(providerSignInFor) })}
            </div>
            <button className="qr-dismiss" autoFocus onClick={closeProviderSignIn}>
              {t("providerRequiredOk")}
            </button>
          </div>
        </AppOverlay>
      )}

      {/* Rendered after the QR overlay so it stays on top when both open. */}
      {providerRequiredOpen && (
        <AppOverlay className="qr-overlay" onClick={() => setProviderRequiredOpen(false)}>
          <div
            className="qr-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="provider-required-title"
            aria-describedby="provider-required-body"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qr-title" id="provider-required-title">{t("providerRequiredTitle")}</div>
            <div className="qr-subtitle" id="provider-required-body">{t("providerRequiredBody")}</div>
            <button className="qr-dismiss" autoFocus onClick={() => setProviderRequiredOpen(false)}>
              {t("providerRequiredOk")}
            </button>
          </div>
        </AppOverlay>
      )}

      {webhookModalOpen && (
        <AppOverlay className="webhook-modal-overlay" onClick={() => setWebhookModalOpen(false)} role="presentation">
          <div
            className="webhook-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("webhookCurlDetails")}
          >
            <div className="webhook-modal-head">
              <div>
                <div className="webhook-modal-title">{t("curl")}</div>
                <div className="webhook-modal-subtitle">{t("remoteResumeWebhook")}</div>
              </div>
              <button
                className="webhook-modal-close"
                onClick={() => setWebhookModalOpen(false)}
                type="button"
                aria-label={t("close")}
              >
                <X size={15} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>

            {webhookLoading || !webhookDetails ? (
              <div className="webhook-modal-loading">{t("loading")}</div>
            ) : (
              <>
                <div className="webhook-detail-block">
                  <div className="webhook-detail-label">{t("url")}</div>
                  <code>{webhookDetails.url}</code>
                </div>
                <div className="webhook-detail-block">
                  <div className="webhook-detail-label">{t("session")}</div>
                  <div className="session-picker">
                    <button
                      type="button"
                      className="session-picker-trigger"
                      onClick={toggleSessionPicker}
                      aria-expanded={sessionPickerOpen}
                      aria-haspopup="listbox"
                    >
                      <span className="session-picker-value">{webhookDetails.payload.session_id}</span>
                      <ChevronDown size={14} strokeWidth={2.3} aria-hidden="true" />
                    </button>
                    {sessionPickerOpen && (
                      <div className="session-picker-menu" aria-label={t("localCliSessions")}>
                        <div className="session-picker-tabs" role="tablist">
                          {UNATTENDED_PROVIDERS.map((p) => (
                            <button
                              key={p}
                              type="button"
                              role="tab"
                              aria-selected={pickerProvider === p}
                              className={pickerProvider === p ? 'active' : ''}
                              title={providerControlLabel(p)}
                              aria-label={providerControlLabel(p)}
                              onClick={() => switchPickerProvider(p)}
                            >
                              {providerMark(p)}
                            </button>
                          ))}
                        </div>
                        <div className="session-picker-list" role="listbox">
                          {sessionsLoading ? (
                            <div className="session-picker-empty">{t("loading")}</div>
                          ) : localSessions.length === 0 ? (
                            <div className="session-picker-empty">{t("noLocalSessionsFound")}</div>
                          ) : (
                            localSessions.map((s) => {
                              const selected =
                                s.sessionId === webhookDetails.payload.session_id &&
                                pickerProvider === webhookDetails.payload.provider;
                              return (
                                <button
                                  key={s.sessionId}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  className={`session-picker-option${selected ? ' selected' : ''}`}
                                  onClick={() => selectResumeSession(s.sessionId)}
                                >
                                  <span className="session-picker-option-text">
                                    <span className="session-picker-option-title">{s.title}</span>
                                    <span className="session-picker-option-id">{s.sessionId}</span>
                                  </span>
                                  {selected && <Check size={13} strokeWidth={2.6} aria-hidden="true" />}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="webhook-detail-block">
                  <div className="webhook-detail-label">{t("payload")}</div>
                  <pre>{JSON.stringify(webhookDetails.payload, null, 2)}</pre>
                </div>
                <div className="webhook-modal-actions">
                  <button className="webhook-copy-btn" onClick={copyResumeCurl} type="button">
                    {copyState === 'copied' ? ui('copied') : ui('copy')}
                  </button>
                </div>
              </>
            )}
          </div>
        </AppOverlay>
      )}

      {settingsModalOpen && (
        <AppOverlay className="webhook-modal-overlay" onClick={() => setSettingsModalOpen(false)} role="presentation">
          <div
            className={`webhook-modal ${messengerStyles.settingsModal}`}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("whatsappBotSettings")}
          >
            <div className="webhook-modal-head">
              <div>
                <div className="webhook-modal-title">{t("settings")}</div>
                <div className="webhook-modal-subtitle">{t("whatsappBot")}</div>
              </div>
              <div className="bot-actions">
                <button
                  className="webhook-modal-close"
                  onClick={() => setSettingsModalOpen(false)}
                  type="button"
                  aria-label={t("close")}
                >
                  <X size={15} strokeWidth={2.4} aria-hidden="true" />
                </button>
              </div>
            </div>

            <WhatsAppAccountTabs
              accounts={whatsappAccounts.accounts}
              selectedId={whatsappAccounts.selectedId}
              busy={actioning}
              onSelect={whatsappAccounts.select}
              onAdd={() => void addWhatsAppAccount()}
            />

            <div
              id="whatsapp-account-panel"
              role="tabpanel"
              aria-labelledby={`whatsapp-account-tab-${whatsappAccounts.selectedId}`}
            >
            {accountantInstalled ? (
              <WhatsAppAccountRoles
                accounts={whatsappAccounts.accounts}
                selectedId={whatsappAccounts.selectedId}
                onChanged={async () => {
                  await whatsappAccounts.refresh().catch(() => {});
                  // The provider picker below mirrors the same setting.
                  const next = await whatsappAccounts.refreshSettings().catch(() => null);
                  if (next) setAutoReplyMode(next.enabled ? next.defaultProvider : 'off');
                }}
              />
            ) : null}

            <SettingsSection title={t("connection")} step={1} divided>
              <WhatsAppRunControl
                state={stateInfo}
                running={botRunning}
                busy={actioning}
                stopping={botState === 'stopping'}
                qrWaiting={botState === 'qr'}
                progress={botState === 'syncing'
                  ? whatsappAccounts.selected?.percent ?? 0
                  : (botState === 'loading' || botState === 'authenticated' || botState === 'qr' || botState === 'stopping') ? null : undefined}
                onToggle={() => void toggleBot()}
                onShowQr={() => { setSettingsModalOpen(false); setShowQr(true); }}
              />
              <div className="control-row stacked">
                <span className="control-label">{t('defaultProvider')}</span>
                <div className="auto-reply-selector labeled" role="radiogroup" aria-label={t('defaultProvider')}>
                  <button type="button" className={autoReplyMode === 'off' ? 'active' : ''} disabled={savingReply} onClick={() => void setAutoReplySelection('off')}>{t('providerOff')}</button>
                  {(['claude', 'codex', 'grok', 'antigravity', 'meta'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={autoReplyMode === mode ? 'active' : ''}
                      disabled={savingReply}
                      title={whatsappAgentProviderLabel(mode)}
                      aria-label={whatsappAgentProviderLabel(mode)}
                      onClick={() => void setAutoReplySelection(mode)}
                    >
                      {providerMark(mode)}
                      <span>{whatsappAgentProviderLabel(mode)}</span>
                    </button>
                  ))}
                </div>
                <span className={messengerStyles.note}>{t('defaultProviderForNewContacts')}</span>
                {botState === 'ready' && autoReplyMode === 'off' ? <span className={messengerStyles.notice}>{t('autoReplyOffHint')}</span> : null}
              </div>
              {botError ? <div className="bot-error" role="alert">{botError}</div> : null}
            </SettingsSection>

            <AutoReplySettings
              key={whatsappAccounts.selectedId}
              platform="whatsapp"
              accountId={whatsappAccounts.selectedId}
              collapseAdvanced
              advancedExtra={(
                <>
                  <SettingsSection flat title={t("account")}>
                    <WhatsAppAccountSection
                      key={whatsappAccounts.selectedId}
                      accountId={whatsappAccounts.selectedId}
                      label={whatsappAccounts.selected?.label || ui('personal')}
                      linkedNumber={whatsappAccounts.selected?.linkedNumber || null}
                      linked={whatsappLinked}
                      onChanged={() => pollBotRef.current()}
                      onRename={renameWhatsAppAccount}
                      onRemove={removeSelectedWhatsAppAccount}
                    />
                  </SettingsSection>
                  <SettingsSection
                    flat
                    title={t("logs")}
                    action={(
                      <button
                        className="bot-logs-btn"
                        onClick={() => void refreshBotLogs()}
                        type="button"
                        title={t("refreshLogs")}
                        aria-label={t("refreshLogs")}
                        disabled={logsLoading}
                      >
                        <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    )}
                  >
                    {logsLoading && !botLogs ? (
                      <div className="bot-logs-empty">{t("loading")}</div>
                    ) : botLogs ? (
                      <pre className="bot-logs-output">{botLogs}</pre>
                    ) : (
                      <div className="bot-logs-empty">{t("noLogsYet")}</div>
                    )}
                  </SettingsSection>
                </>
              )}
              persona={(
                <div className="control-row stacked">
                  <textarea
                    className="whatsapp-persona-input"
                    value={personaDraft}
                    placeholder={t("personaPlaceholder")}
                    aria-label={t("persona")}
                    rows={4}
                    maxLength={4000}
                    onChange={(e) => { setPersonaDraft(e.target.value); setPersonaSaved(false); }}
                    onBlur={savePersona}
                  />
                  <div className="whatsapp-persona-status">
                    {personaSaving ? ui('saving') : personaSaved ? ui('saved') : ''}
                  </div>
                </div>
              )}
            />

            </div>
          </div>
        </AppOverlay>
      )}

      <AccountantSettingsModal
        key={accountantAccountId}
        open={accountantSettingsOpen}
        onClose={() => setAccountantSettingsOpen(false)}
        accountId={accountantAccountId}
        accountLabel={accountantAccount?.label || 'Personal'}
      />

      <div className="sidebar-controls">
        {/* One card for every messenger. Each keeps its own lifecycle controls
            and its own provider selector — a session is pinned per messenger —
            but they no longer repeat the card chrome and the "Auto-reply"
            label, which cost real height in this column. */}
        {(whatsappVisible || telegramVisible || gmailVisible) && (
          <MessengerAutoReplySection>
            {whatsappVisible && (
              <MessengerRow
                name={whatsappAccounts.accounts.length > 1 && whatsappAccounts.selected
                  ? `WhatsApp · ${whatsappAccounts.selected.label}` : 'WhatsApp'}
                state={stateInfo}
                running={botRunning}
                connected={botState === 'ready'}
                busy={actioning}
                stopping={botState === 'stopping'}
                onToggle={toggleBot}
                stateAction={botState === 'qr' ? (
                  <button className="qr-show-btn" onClick={() => setShowQr(true)}>
                    <QrCode size={13} strokeWidth={2.3} aria-hidden="true" />
                    {ui('showQR')}
                  </button>
                ) : null}
                actions={(
                  <>
                    {accountantInstalled && (
                      <button
                        className="bot-logs-btn"
                        onClick={openAccountant}
                        type="button"
                        title={t("openAccountant")}
                        aria-label={t("openAccountant")}
                      >
                        <Landmark size={14} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      className="bot-logs-btn"
                      onClick={openBotSettings}
                      type="button"
                      title={ui('whatsAppBotSettings')}
                      aria-label={t("whatsappBotSettings")}
                    >
                      <Settings size={14} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </>
                )}
                autoReplyMode={autoReplyMode}
                providers={['claude', 'codex', 'grok', 'antigravity', 'meta']}
                onAutoReplyChange={(mode) => { if (mode === 'off' || mode === 'claude' || mode === 'codex' || mode === 'grok' || mode === 'antigravity' || mode === 'meta') void setAutoReplySelection(mode); }}
                autoReplyDisabled={savingReply || !botRunning}
                note={<>
                  {botError ? <div className={messengerStyles.error} role="alert">{botError}</div>
                    : botNotice ? <div className={messengerStyles.notice} role="status">{botNotice}</div> : null}
                </>}
              />
            )}
            <TelegramBotControl visible={telegramVisible} />
            <GmailAutoReplyControl visible={gmailVisible} />
          </MessengerAutoReplySection>
        )}

        <InboundCallAssistantControl />

        {remoteResumeVisible && (
          <section className={`control-section collapsible ${REFLEX_FEATURE.className}${resumeExpanded ? ' expanded' : ''}`} style={REFLEX_FEATURE.style}>
            <button
              type="button"
              className="control-section-top control-section-toggle"
              onClick={() => setResumeExpanded((v) => !v)}
              aria-expanded={resumeExpanded}
            >
              <SectionFeatureIcon src="/appstore-icons/cortex-reflex.png" />
              <div className="control-copy">
                <div className="control-title">{t("remoteResume")}</div>
                <div className="control-state" data-active={PROVIDERS.some((item) => remoteResume[item]) ? 'true' : undefined}>
                  {accountsLoading && <span className="tiny-spinner" aria-hidden="true" />}
                  <span className="control-state-text">
                    {PROVIDERS.some((item) => remoteResume[item]) ? ui('subscriberActive') : ui('subscriberOff')}
                  </span>
                </div>
              </div>
              <ChevronDown className="control-section-arrow" size={14} strokeWidth={2.3} aria-hidden="true" />
            </button>

            {resumeExpanded && (
              <>
                <ReflexWorkspaceButton providers={WORKSPACE_PROVIDERS.filter((item) => remoteResume[item])} />
                <ReflexAccessPanel />
                <div className="control-row">
                  <span className="control-label">Claude</span>
                  <label className="switch" title={t("claudeTooltip")}>
                    <input
                      type="checkbox"
                      checked={remoteResume.claude}
                      disabled={savingResume}
                      onChange={(e) => toggleRemoteResumeProvider('claude', e.target.checked)}
                    />
                    <span className="switch-slider" />
                  </label>
                </div>

                <div className="control-row">
                  <span className="control-label">Codex</span>
                  <label className="switch" title={t("codexTooltip")}>
                    <input
                      type="checkbox"
                      checked={remoteResume.codex}
                      disabled={savingResume}
                      onChange={(e) => toggleRemoteResumeProvider('codex', e.target.checked)}
                    />
                    <span className="switch-slider" />
                  </label>
                </div>

                <div className="control-row">
                  <span className="control-label">Local</span>
                  <label className="switch" title={t("localTooltip")}>
                    <input
                      type="checkbox"
                      checked={remoteResume.local}
                      disabled={savingResume}
                      onChange={(e) => toggleRemoteResumeProvider('local', e.target.checked)}
                    />
                    <span className="switch-slider" />
                  </label>
                </div>

                <div className="webhook-info">
                  <div className="webhook-heading">
                    <div className="webhook-label">{t("webhook")}</div>
                    <button className="copy-curl-btn" onClick={openResumeCurl} type="button">
                      <Copy size={12} strokeWidth={2.3} aria-hidden="true" />
                      curl
                    </button>
                  </div>
                  <code>POST {RESUME_WEBHOOK_URL}</code>
                  <div className="webhook-fields">
                    {(() => {
                      if (accountsLoading) {
                        return (
                          <>
                            <div className="webhook-field-loading"><span className="tiny-spinner" aria-hidden="true" /> {ui('claudeChecking')}</div>
                            <div className="webhook-field-loading"><span className="tiny-spinner" aria-hidden="true" /> {ui('codexChecking')}</div>
                          </>
                        );
                      }
                      const rows = ([
                        ['Claude', accountEmails.claude],
                        ['Codex', accountEmails.codex],
                      ] as const).map(([label, email]) => {
                        if (email) return <div key={label}>{`${label}: ${email}`}</div>;
                        return null;
                      }).filter(Boolean);
                      if (rows.length === 0) return 'session_id · email · message';
                      return rows;
                    })()}
                  </div>
                </div>
                {resumeError && (
                  <div className="bot-error">
                    <div>{resumeError}</div>
                    {resumeAction && (
                      <div className="desktop-action-row">
                        <button
                          type="button"
                          className="desktop-action-btn"
                          onClick={() => openClaudeDesktopAction(resumeAction)}
                        >
                          <ExternalLink size={13} strokeWidth={2.3} />
                          {resumeAction.actionLabel || ui('downloadClaude')}
                        </button>
                        <button
                          type="button"
                          className="desktop-action-btn"
                          onClick={recheckRemoteResume}
                          disabled={savingResume}
                        >
                          <RefreshCw size={13} strokeWidth={2.3} />
                          {ui('recheck')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </>
  );
}
