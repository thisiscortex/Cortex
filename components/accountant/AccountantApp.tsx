'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cloud,
  FileText,
  Landmark,
  LoaderCircle,
  Play,
  QrCode,
  RefreshCw,
  Settings,
  Square,
  Users,
} from 'lucide-react';
import AccountantSettingsModal from '@/components/AccountantSettingsModal';
import WhatsAppAccountRoles from '@/components/messengers/WhatsAppAccountRoles';
import { useWhatsAppAccounts } from '@/components/messengers/hooks/useWhatsAppAccounts';
import WhatsAppProgressBar from '@/components/messengers/WhatsAppProgressBar';
import styles from './accountant-polish.module.css';
import { CompanyConversationActions } from './CompanyConversationActions';
import type { WhatsAppAgentProvider } from '@/lib/messengers/providers';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';

// W3I and Cortex share this window; name the product the user is running.
const PRODUCT_NAME = ACTIVE_PRODUCT_PROFILE.productName;

type BotState = 'stopped' | 'stopping' | 'loading' | 'qr' | 'authenticated' | 'syncing' | 'ready' | 'disconnected' | 'auth_failure';

type BotStatus = {
  running: boolean;
  state: BotState;
  linked: boolean;
  percent?: number;
  pid?: number;
  accountantEnabled?: boolean;
};

type AccountantCompany = {
  groupId: string;
  slug: string;
  companyName: string;
  language: string;
  employeePhones: string[];
  reminderCron: string;
  reminderPrompt: string;
  respondToMentions: boolean;
  reportTemplateUrl: string;
};

type ObservedGroup = {
  groupId: string;
  name: string;
  members: Array<{ phone: string; name: string }>;
  lastSeen: string | null;
  configured: boolean;
  companySlug: string | null;
};

type CompanySession = { provider: WhatsAppAgentProvider; sessionId: string; slug: string };

type AccountantSnapshot = {
  accountId?: string;
  configExists: boolean;
  companySessions?: Record<string, CompanySession>;
  companyPreviousSessions?: Record<string, CompanySession>;
  companies: AccountantCompany[];
  groups: ObservedGroup[];
  errors: string[];
  googleSheets?: {
    configured: boolean;
    connectorConnected: boolean;
    lastError: string | null;
    lastSyncedAt: string | null;
  };
  googleDrive?: {
    connectorConnected: boolean;
    uploadedReceipts: number;
    synced: number;
    needsReview?: number;
  pending: number;
    failed: number;
    lastError: string | null;
    lastSyncedAt: string | null;
  };
};

const EMPTY_SNAPSHOT: AccountantSnapshot = {
  configExists: false,
  companies: [],
  groups: [],
  errors: [],
};

const STATE_COPY: Record<BotState, { title: string; detail: string; tone: 'ready' | 'attention' | 'idle' }> = {
  stopped: { title: 'Log in to WhatsApp', detail: 'Log in to access WhatsApp groups for Accountant.', tone: 'idle' },
  stopping: { title: 'Stopping WhatsApp', detail: 'Closing the local WhatsApp session before it can be started again.', tone: 'attention' },
  loading: { title: 'Opening WhatsApp login', detail: 'Preparing the local WhatsApp Web session.', tone: 'attention' },
  qr: { title: 'Scan the QR code', detail: 'Link WhatsApp from your phone to continue.', tone: 'attention' },
  authenticated: { title: 'Authenticating', detail: 'WhatsApp was linked; waiting for the client to become ready.', tone: 'attention' },
  syncing: { title: 'Syncing WhatsApp', detail: 'Loading the linked account before Accountant becomes available.', tone: 'attention' },
  ready: { title: 'Connected', detail: 'Configured groups can now reach their Accountant workspace.', tone: 'ready' },
  disconnected: { title: 'Disconnected', detail: 'The WhatsApp client disconnected. Log in again to reconnect.', tone: 'attention' },
  auth_failure: { title: 'Authentication failed', detail: 'Log in again and scan a new QR code.', tone: 'attention' },
};

function normalizeBotState(value: unknown): BotState {
  return typeof value === 'string' && value in STATE_COPY ? value as BotState : 'stopped';
}

function readableDate(value: string | null | undefined): string {
  if (!value) return 'Not observed yet';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Recently' : date.toLocaleString();
}

function compactGroupId(value: string): string {
  return value.length <= 28 ? value : `${value.slice(0, 16)}…${value.slice(-9)}`;
}

export default function AccountantApp({ initialAccountId = 'legacy-default' }: { initialAccountId?: string }) {
  const locale = useLocale();
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('accountant');
  const roles = useTranslations('whatsappRoles');
  const whatsappAccounts = useWhatsAppAccounts(initialAccountId);
  const [snapshot, setSnapshot] = useState<AccountantSnapshot>(EMPTY_SNAPSHOT);
  const [bot, setBot] = useState<BotStatus>({ running: false, state: 'stopped', linked: false });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [fetchingGroups, setFetchingGroups] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<'companies' | 'google' | 'skill'>('companies');
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);

  const currentAccount = useRef(whatsappAccounts.selectedId);
  useEffect(() => {
    currentAccount.current = whatsappAccounts.selectedId;
    setSnapshot(EMPTY_SNAPSHOT);
    setSelectedSlug(null);
    setBot({ running: false, state: 'stopped', linked: false, accountantEnabled: false });
    setError(null);
    setSettingsOpen(false);
  }, [whatsappAccounts.selectedId]);

  // Opened on a number that does not do accounting: show the one that does.
  const roleChecked = useRef(false);
  const { accounts, select } = whatsappAccounts;
  useEffect(() => {
    if (roleChecked.current || !accounts.length) return;
    roleChecked.current = true;
    if (accounts.find((account) => account.id === initialAccountId)?.accountant !== false) return;
    const used = accounts.find((account) => account.accountant);
    if (used) select(used.id);
  }, [accounts, initialAccountId, select]);

  // A reconnect or reopening Accountant need not wait for the background scan.
  const connected = snapshot.accountId === whatsappAccounts.selectedId && snapshot.googleDrive?.connectorConnected;
  useEffect(() => {
    if (!connected) return;
    const retry = () => {
      void fetch('/api/accountant/google-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: whatsappAccounts.selectedId }),
      }).catch(() => { /* the server retries even when this window is closed */ });
    };
    retry();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [connected, whatsappAccounts.selectedId]);

  // Background polling clears only an error that polling itself raised, so an
  // action error (Start, Fetch groups, Open in Cortex) stays readable.
  const refreshErrorRef = useRef<string | null>(null);
  const refresh = useCallback(async ({ background = false } = {}) => {
    if (!background) setRefreshing(true);
    try {
      const [botResponse, accountantResponse] = await Promise.all([
        fetch(`/api/bot?accountId=${encodeURIComponent(whatsappAccounts.selectedId)}`, { cache: 'no-store' }),
        fetch(`/api/accountant?accountId=${encodeURIComponent(whatsappAccounts.selectedId)}`, { cache: 'no-store' }),
      ]);
      const botPayload = await botResponse.json().catch(() => ({}));
      const accountantPayload = await accountantResponse.json().catch(() => ({}));
      if (currentAccount.current !== whatsappAccounts.selectedId) return;
      if (!botResponse.ok) throw new Error(botPayload.error || 'Could not read the WhatsApp connection state.');
      if (!accountantResponse.ok) throw new Error(accountantPayload.error || 'Could not read Accountant configuration.');
      const accountBot = botPayload.account && typeof botPayload.account === 'object' ? botPayload.account : botPayload;
      const nextBot: BotStatus = {
        running: accountBot.running === true,
        state: normalizeBotState(accountBot.state),
        linked: accountBot.linked === true,
        accountantEnabled: accountBot.accountantEnabled === true,
        ...(typeof accountBot.percent === 'number' ? { percent: accountBot.percent } : {}),
        ...(typeof accountBot.pid === 'number' ? { pid: accountBot.pid } : {}),
      };
      setBot(nextBot);
      setSnapshot({ ...EMPTY_SNAPSHOT, ...accountantPayload });
      setSelectedSlug((current) => current && accountantPayload.companies?.some((company: AccountantCompany) => company.slug === current)
        ? current
        : accountantPayload.companies?.[0]?.slug || null);
      const staleRefreshError = refreshErrorRef.current;
      refreshErrorRef.current = null;
      setError((current) => (!background || current === staleRefreshError ? null : current));
    } catch (refreshError) {
      if (currentAccount.current !== whatsappAccounts.selectedId) return;
      const message = refreshError instanceof Error ? refreshError.message : 'Could not load Accountant status.';
      refreshErrorRef.current = message;
      setError(message);
    } finally {
      setLoading(false);
      if (!background) setRefreshing(false);
    }
  }, [whatsappAccounts.selectedId]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh({ background: true }), 2_500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (bot.state !== 'qr') {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    const readQr = async () => {
      try {
        const response = await fetch(`/api/bot/qr?accountId=${encodeURIComponent(whatsappAccounts.selectedId)}`, { cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (!cancelled) setQrDataUrl(typeof payload.dataUrl === 'string' ? payload.dataUrl : null);
      } catch {
        if (!cancelled) setQrDataUrl(null);
      }
    };
    void readQr();
    const timer = window.setInterval(() => void readQr(), 1_500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bot.state, whatsappAccounts.selectedId]);

  const toggleBot = async () => {
    setActioning(true);
    setError(null);
    try {
      const response = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: bot.running ? 'stop' : 'start', accountId: whatsappAccounts.selectedId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.error || 'Could not update the WhatsApp bot.');
      await refresh({ background: true });
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Could not update the WhatsApp bot.');
    } finally {
      setActioning(false);
    }
  };

  const fetchGroups = async () => {
    setFetchingGroups(true);
    setError(null);
    try {
      const response = await fetch('/api/accountant/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: whatsappAccounts.selectedId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.error || 'Could not fetch WhatsApp groups.');
      await refresh({ background: true });
      setSettingsView('companies');
      setSettingsOpen(true);
    } catch (groupError) {
      setError(groupError instanceof Error ? groupError.message : 'Could not fetch WhatsApp groups.');
    } finally {
      setFetchingGroups(false);
    }
  };

  const openGoogleSettings = () => {
    setSettingsView('google');
    setSettingsOpen(true);
  };

  const openSessionInCortex = typeof window === 'undefined' ? undefined : (window as Window & {
    claudeSessions?: { accountant?: { openSession?: (identity: CompanySession) => Promise<{ opened: true }> } };
  }).claudeSessions?.accountant?.openSession;
  const openCompanySession = async (session: CompanySession) => {
    if (!openSessionInCortex) return;
    setError(null);
    try {
      await openSessionInCortex(session);
    } catch (openError) {
      const message = openError instanceof Error ? openError.message : '';
      setError(/No handler registered/.test(message)
        ? `Open in ${PRODUCT_NAME} needs a ${PRODUCT_NAME} restart to finish updating.`
        : `Could not open the conversation in ${PRODUCT_NAME}.`);
    }
  };

  const selectedCompany = useMemo(
    () => snapshot.companies.find((company) => company.slug === selectedSlug) || null,
    [selectedSlug, snapshot.companies],
  );
  const selectedGroup = useMemo(
    () => selectedCompany ? snapshot.groups.find((group) => group.groupId === selectedCompany.groupId) || null : null,
    [selectedCompany, snapshot.groups],
  );
  const notUsed = whatsappAccounts.selected?.accountant === false;
  const stateCopy = loading
    ? { title: ui('loadingWhatsAppAccount'), detail: 'Reading its linked and connection state.', tone: 'idle' as const }
    : notUsed && (bot.state === 'ready' || !bot.running)
    ? { title: roles('notUsedTitle'), detail: roles('notUsedDetail'), tone: 'idle' as const }
    : bot.state === 'ready' && bot.accountantEnabled === false
    ? { title: ui('whatsAppConnectedAccountantUnavailable'), detail: 'Stop and start this account after confirming the App Store subscription.', tone: 'attention' as const }
    : !bot.running && bot.linked && (bot.state === 'stopped' || bot.state === 'disconnected')
      ? { title: ui('whatsAppIsStopped'), detail: 'This account is still linked. Start WhatsApp to access its groups.', tone: 'idle' as const }
    : STATE_COPY[bot.state];
  const connectorError = snapshot.googleSheets?.lastError || snapshot.googleDrive?.lastError || null;
  const canFetchGroups = bot.state === 'ready' && bot.accountantEnabled !== false;
  const connectionProgress = actioning && !bot.running
    ? null
    : ['loading', 'authenticated', 'syncing'].includes(bot.state)
      ? bot.state === 'syncing' && typeof bot.percent === 'number' ? bot.percent : null
      : undefined;
  const connectionProgressLabel = actioning && !bot.running ? 'Starting WhatsApp' : stateCopy.title;
  const schedule = selectedCompany?.reminderCron ?? '';
  const dated = /^(once|daily|weekly|monthly):(.*)$/.exec(schedule);
  const showReminderMessage = schedule !== 'off'
    && (dated?.[1] !== 'once' || new Date(dated[2]).getTime() > Date.now());
  const reminder = dated
    ? [ui(dated[1] === 'daily' ? 'reminderDaily' : dated[1] === 'weekly' ? 'reminderWeekly'
      : dated[1] === 'monthly' ? 'reminderMonthly' : 'reminderOnce'),
      new Date(dated[2]).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })].join(' · ')
    : schedule === 'off' ? ui('reminderOff') : schedule;
  const companyWorkspacePrefix = whatsappAccounts.selectedId === 'legacy-default'
    ? 'whatsapp-autoreply/companies'
    : `whatsapp-accounts/${whatsappAccounts.selectedId}/whatsapp-autoreply/companies`;

  return (
    <main className="accountant-app-shell">
      <header className="accountant-app-header">
        <div className="accountant-app-brand">
          <span className="accountant-app-brand-icon"><Landmark size={22} strokeWidth={2.1} /></span>
          <div>
            <h1>{t("cortexAccountant")}</h1>
            <p>{t("accountantDescription")}</p>
          </div>
        </div>
        <div className="accountant-app-header-actions">
          <button type="button" className="accountant-app-button subtle" onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? 'spin' : ''} /> {ui('refresh')}
          </button>
          <button type="button" className="accountant-app-button subtle" onClick={() => { setSettingsView('companies'); setSettingsOpen(true); }}>
            <Settings size={15} /> {ui('manageCompanies')}
          </button>
        </div>
      </header>

      <WhatsAppAccountRoles
        accounts={whatsappAccounts.accounts}
        selectedId={whatsappAccounts.selectedId}
        onSelect={whatsappAccounts.select}
        onChanged={async () => { await whatsappAccounts.refresh().catch(() => {}); await refresh({ background: true }); }}
      />

      <div>
      <section className={`accountant-connection-card ${stateCopy.tone}`} aria-live="polite">
        <span className="accountant-connection-icon">
          {stateCopy.tone === 'ready' ? <CheckCircle2 size={22} /> : bot.state === 'qr' ? <QrCode size={22} /> : <AlertTriangle size={22} />}
        </span>
        <div className="accountant-connection-copy">
          <strong>{stateCopy.title}</strong>
          <span>{stateCopy.detail}</span>
        </div>
        <div className="accountant-connection-actions">
          {bot.state === 'qr' && <span className="accountant-connection-hint">{t("scanBelowToFinish")}</span>}
          <button type="button" className={`accountant-app-button ${bot.running ? 'danger' : 'primary'}`} onClick={() => void toggleBot()} disabled={loading || actioning || bot.state === 'stopping'}>
            {actioning ? <LoaderCircle size={15} className="spin" /> : bot.running ? <Square size={14} /> : <Play size={15} />}
            {loading ? ui('loading') : actioning ? ui('working') : bot.state === 'stopping' ? ui('stoppingWhatsApp') : bot.running ? ui('stopWhatsApp') : bot.linked ? ui('startWhatsApp') : ui('logInToWhatsApp')}
          </button>
        </div>
        {connectionProgress !== undefined && (
          <div className={styles.progressWrap}>
            <WhatsAppProgressBar label={connectionProgressLabel} progress={connectionProgress} />
          </div>
        )}
      </section>

      {error && <div className="accountant-app-alert error"><AlertTriangle size={16} /> {error}</div>}
      {snapshot.errors.map((item) => <div className="accountant-app-alert error" key={item}><AlertTriangle size={16} /> {item}</div>)}
      {connectorError && <div className="accountant-app-alert warning"><Cloud size={16} /> Google Account attention: {connectorError}</div>}

      {bot.state === 'qr' && (
        <section className="accountant-qr-card">
          <div>
            <h2>{t("linkWhatsapp")}</h2>
            <p>{t("linkWhatsappInstructions")}</p>
          </div>
          <div className="accountant-qr-image-wrap">
            {qrDataUrl ? <img src={qrDataUrl} alt={ui('whatsAppConnectionQRCode')} className="accountant-qr-image" /> : <LoaderCircle className="spin" aria-label={t("loadingQrCode")} />}
          </div>
        </section>
      )}

      <section className={`accountant-summary-grid ${styles.summaryRow}`} aria-label={t("accountantOverview")}>
        <article><Building2 size={18} /><div><span>{t("configuredCompanies")}</span><strong>{snapshot.companies.length}</strong><small>{snapshot.companies.length ? t('eachHasIsolatedWorkspace') : t('configureFirstGroup')}</small></div></article>
        <article><Users size={18} /><div><span>{t("observedGroups")}</span><strong>{snapshot.groups.length}</strong><small>{t("notYetConfigured", { count: snapshot.groups.filter((group) => !group.configured).length })}</small></div></article>
        <article>
          <Cloud size={18} />
          <div>
            <span>{t("receiptSync")}</span>
            <strong>{ui('receiptsSynced', { count: snapshot.googleDrive?.synced ?? 0 })}</strong>
            <small>{ui('receiptsWaiting', { review: snapshot.googleDrive?.needsReview ?? 0, pending: snapshot.googleDrive?.pending ?? 0, failed: snapshot.googleDrive?.failed ?? 0 })}</small>
          </div>
        </article>
        <article>
          <FileText size={18} />
          <div>
            <span>{ui('googleAccount')}</span>
            <strong>{snapshot.googleSheets?.connectorConnected ? ui('connected') : ui('notConnected')}</strong>
            <small>{snapshot.googleSheets?.connectorConnected ? 'Drive and Sheets are available' : 'Required for receipt and report sync'}</small>
            {!snapshot.googleSheets?.connectorConnected && (
              <button type="button" className={styles.summaryAction} onClick={openGoogleSettings}>{ui('connectGoogle')}</button>
            )}
          </div>
        </article>
      </section>

      <section className={`accountant-workspace-grid${snapshot.companies.length ? '' : ` ${styles.emptyWorkspace}`}`}>
        <aside className="accountant-company-panel">
          <div className="accountant-panel-heading">
            <div><h2>{t("companies")}</h2><span>{t("configuredGroupWorkspaces")}</span></div>
          </div>
          {loading ? (
            <div className="accountant-panel-empty"><LoaderCircle className="spin" size={18} /> {t("loadingAccountant")}</div>
          ) : snapshot.companies.length === 0 ? (
            <div className="accountant-panel-empty">
              <Building2 size={22} />
              <strong>{t("noCompanyConfigured")}</strong>
              <span>{notUsed ? roles('notUsedDetail') : bot.state === 'ready' && bot.accountantEnabled === false ? t('accountantUnavailableForGroups') : canFetchGroups ? t('fetchGroupsToConfigure') : bot.running ? t('connectingToDiscoverGroups') : bot.linked ? t('startToDiscoverGroups') : t('loginToConfigure')}</span>
              <button
                type="button"
                className={`accountant-app-button ${canFetchGroups ? 'primary' : 'subtle'}`}
                onClick={() => canFetchGroups ? void fetchGroups() : !bot.running ? void toggleBot() : undefined}
                disabled={actioning || fetchingGroups || bot.state === 'stopping' || (bot.running && !canFetchGroups)}
              >
                {fetchingGroups ? ui('fetching') : actioning ? t('working') : canFetchGroups ? t('fetchWhatsappGroups') : bot.state === 'ready' ? t('accountantUnavailable') : bot.running ? t('connecting') : bot.linked ? t('startWhatsapp') : t('loginWhatsapp')}
              </button>
              {fetchingGroups && <div className={styles.progressWrap}><WhatsAppProgressBar label={ui('fetchingWhatsAppGroups')} progress={null} /></div>}
            </div>
          ) : (
            <div className="accountant-company-list-native">
              {snapshot.companies.map((company) => {
                const group = snapshot.groups.find((item) => item.groupId === company.groupId);
                return (
                  <button key={company.slug} type="button" className={`accountant-company-row-native${company.slug === selectedSlug ? ' active' : ''}`} onClick={() => setSelectedSlug(company.slug)}>
                    <span className="accountant-company-avatar"><Building2 size={16} /></span>
                    <span><strong>{company.companyName}</strong><small>{group?.lastSeen ? t('seen', { date: readableDate(group.lastSeen) }) : t('waitingForGroupActivity')}</small></span>
                    {group?.lastSeen && <i aria-label={t("observed")} />}
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <section className="accountant-company-detail">
          {selectedCompany ? (
            <>
              <div className="accountant-panel-heading">
                <div><h2>{selectedCompany.companyName}</h2><span>{t('replies', { language: selectedCompany.language.toUpperCase(), status: selectedCompany.respondToMentions ? t('respondsToMentions') : t('accountingOnlyReplies') })}</span></div>
                <div className={styles.headingActions}>
                  <CompanyConversationActions
                    key={`${whatsappAccounts.selectedId}:${selectedCompany.groupId}`}
                    accountId={whatsappAccounts.selectedId}
                    groupId={selectedCompany.groupId}
                    current={snapshot.companySessions?.[selectedCompany.slug]}
                    previous={snapshot.companyPreviousSessions?.[selectedCompany.slug]}
                    productName={PRODUCT_NAME}
                    open={openSessionInCortex ? openCompanySession : undefined}
                    onChanged={() => refresh({ background: true })}
                  />
                  <button type="button" className="accountant-app-button subtle" onClick={() => { setSettingsView('companies'); setSettingsOpen(true); }}><Settings size={14} /> {t("edit")}</button>
                </div>
              </div>
              <div className="accountant-detail-cards">
                <div><span>{t("whatsappGroup")}</span><code title={selectedCompany.groupId}>{compactGroupId(selectedCompany.groupId)}</code><small>{selectedGroup?.lastSeen ? t('lastObserved', { date: readableDate(selectedGroup.lastSeen) }) : t('sendGroupidToIdentify')}</small></div>
                <div><span>{t("reminder")}</span><strong>{reminder}</strong>{showReminderMessage && <small>{selectedCompany.reminderPrompt}</small>}</div>
                <div><span>{t("companyWorkspace")}</span><code>{companyWorkspacePrefix}/{selectedCompany.slug}</code><small>{t("isolatedHere")}</small></div>
                <div><span>{t("agentContext")}</span><strong>{t('employeePhones', { count: selectedCompany.employeePhones.length, plural: selectedCompany.employeePhones.length === 1 ? '' : 's' })}</strong><small>{t("contextHelp")}</small></div>
              </div>
              <div className="accountant-guardrail"><AlertTriangle size={16} /><span>{t("guardrail")}</span></div>
            </>
          ) : (
            <div className="accountant-panel-empty detail"><Landmark size={28} /><strong>{t("chooseCompany")}</strong><span>{t("selectConfiguredGroup")}</span></div>
          )}
        </section>
      </section>

      {snapshot.companies.length > 0 && (
      <section className="accountant-next-step">
        <div><strong>{notUsed ? roles('notUsedTitle') : bot.state === 'ready' ? t('readyForGroupAccounting') : t('recommendedSetupPath')}</strong><span>{notUsed ? roles('notUsedDetail') : bot.state === 'ready' ? t('readyDescription') : bot.linked ? t('startSetupDescription') : t('setupDescription')}</span></div>
        <button type="button" className="accountant-app-button subtle" onClick={() => { setSettingsView('companies'); setSettingsOpen(true); }}>{snapshot.companies.length ? t('reviewSettings') : t('configureAccountantBtn')}</button>
      </section>
      )}
      </div>

      <AccountantSettingsModal
        key={whatsappAccounts.selectedId}
        open={settingsOpen}
        onClose={() => { setSettingsOpen(false); void refresh({ background: true }); }}
        initialView={settingsView}
        accountId={whatsappAccounts.selectedId}
        accountLabel={whatsappAccounts.selected?.label || 'Personal'}
      />
    </main>
  );
}
