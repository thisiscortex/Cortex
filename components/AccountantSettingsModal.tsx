'use client';

import TemplateProgressPanel from './accountant/TemplateProgressPanel';
import {progressMime, readTemplateResult, type TemplateProgress} from '@/lib/accountant-template/progress';
import TemplateReview from './accountant/TemplateReview';
import { useLocale, useTranslations } from 'next-intl';
import { CURRENCY_CODES } from '@/bot/accountant/currencies';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Building2,
  Check,
  CloudUpload,
  ExternalLink,
  FileText,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Table2,
  Trash2,
  Unlink,
  Users,
  X,
} from 'lucide-react';
import { AppOverlay } from './NativeViewOcclusion';
import AccountantReminderSchedule, { REMINDER_OPTIONS } from './accountant/AccountantReminderSchedule';
import { useAccountantProviders } from './accountant/hooks/useAccountantProviders';
import AccountantPhoneChips from './accountant/AccountantPhoneChips';
import GoogleAccountSection from './google-account/GoogleAccountSection';
import WhatsAppProgressBar from './messengers/WhatsAppProgressBar';
import polishStyles from './accountant/accountant-polish.module.css';

type AccountantCompany = {
  groupId: string;
  slug: string;
  companyName: string;
  language: string;
  employeePhones: string[];
  reminderCron: string;
  reminderPrompt: string;
  respondToMentions: boolean;
  autoCorrectOldRecords: boolean;
  reportTemplateUrl: string;
  accountCodesUrl: string;
  currency: string;
  /** '' keeps the account default; set explicitly once saved here. */
  provider?: '' | 'claude' | 'codex' | 'grok' | 'antigravity' | 'meta';
};

type CompanyProvider = 'claude' | 'codex' | 'grok' | 'antigravity' | 'meta';

const PROVIDER_OPTIONS: ReadonlyArray<{ value: CompanyProvider; label: string }> = [
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'Codex' },
  { value: 'grok', label: 'Grok' },
  { value: 'antigravity', label: 'Antigravity' },
  { value: 'meta', label: 'Muse' },
];

type ObservedGroup = {
  groupId: string;
  name: string;
  members: ObservedGroupMember[];
  lastSeen: string | null;
  configured: boolean;
  companySlug: string | null;
};

type ObservedGroupMember = {
  phone: string;
  name: string;
};

type GoogleSheetsStatus = {
  configured: boolean;
  spreadsheetId: string | null;
  spreadsheetUrl: string;
  sheetName: string;
  connectorPluginId: string;
  connectorConnected: boolean;
  connectorError: string | null;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type GoogleDriveReceiptStatus = {
  rootFolderName: string;
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  connectorConnected: boolean;
  connectorError: string | null;
  uploadedReceipts: number;
  synced: number;
  needsReview?: number;
  pending: number;
  failed: number;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type CompanyReportStatus = {
  companySlug: string;
  spreadsheetUrl: string;
  sheetName: string;
  syncedReceipts: number;
  templateUrl: string | null;
  learnedColumns: string[];
  learnedRules: string[];
};

type AccountantSkill = {
  path: string;
  content: string;
  size: number;
  updatedAt: string | null;
  companyCopiesUpdated?: number;
};

type AccountantSnapshot = {
  accountId?: string;
  accountLabel?: string;
  configExists: boolean;
  companies: AccountantCompany[];
  groups: ObservedGroup[];
  errors: string[];
  companySessions?: Record<string, { provider: CompanyProvider }>;
  googleSheets: GoogleSheetsStatus;
  googleDrive: GoogleDriveReceiptStatus;
  googleReports: CompanyReportStatus[];
};

type CompanyDraft = AccountantCompany & { employeeText: string; provider: CompanyProvider };

const DEFAULT_REMINDER_PROMPT = 'Ask the group if anyone has new bills or receipts to submit';
const EMPTY_GOOGLE_SHEETS_STATUS: GoogleSheetsStatus = {
  configured: false,
  spreadsheetId: null,
  spreadsheetUrl: '',
  sheetName: 'Cortex Config',
  connectorPluginId: 'cortex-google',
  connectorConnected: false,
  connectorError: null,
  lastAttemptAt: null,
  lastSyncedAt: null,
  lastError: null,
};
const EMPTY_GOOGLE_DRIVE_STATUS: GoogleDriveReceiptStatus = {
  rootFolderName: 'Cortex Accountant',
  rootFolderId: null,
  rootFolderUrl: null,
  connectorConnected: false,
  connectorError: null,
  uploadedReceipts: 0,
  synced: 0, pending: 0, failed: 0,
  lastAttemptAt: null,
  lastSyncedAt: null,
  lastError: null,
};
const EMPTY_SNAPSHOT: AccountantSnapshot = {
  configExists: false,
  companies: [],
  groups: [],
  errors: [],
  googleSheets: EMPTY_GOOGLE_SHEETS_STATUS,
  googleDrive: EMPTY_GOOGLE_DRIVE_STATUS,
  googleReports: [],
};

const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'vi', label: 'Vietnamese' },
  { value: 'de', label: 'German' },
  { value: 'fr', label: 'French' },
  { value: 'es', label: 'Spanish' },
];

function draftForGroup(group?: ObservedGroup): CompanyDraft {
  const companyName = group?.name && group.name !== 'WhatsApp group' ? group.name : '';
  return {
    groupId: group?.groupId || '',
    slug: slugify(companyName),
    companyName,
    language: 'en',
    employeePhones: [],
    employeeText: '',
    reminderCron: REMINDER_OPTIONS[0].value,
    reminderPrompt: DEFAULT_REMINDER_PROMPT,
    respondToMentions: true,
    autoCorrectOldRecords: true,
    reportTemplateUrl: '',
    accountCodesUrl: '',
    currency: '',
    provider: 'claude',
  };
}

function draftForCompany(company: AccountantCompany, sessionProvider?: CompanyProvider): CompanyDraft {
  return {
    ...company,
    employeeText: company.employeePhones.join('\n'),
    // Show what the group actually uses today so saving never switches it.
    provider: company.provider || sessionProvider || 'claude',
  };
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function employeePhonesFromText(value: string): string[] {
  const phones: string[] = [];
  for (const rawValue of value.split(/[;\n]/)) {
    const phone = rawValue.replace(/\D/g, '');
    if (/^\d{5,15}$/.test(phone) && !phones.includes(phone)) phones.push(phone);
  }
  return phones;
}

export default function AccountantSettingsModal({
  open,
  onClose,
  accountId = 'legacy-default',
  accountLabel = 'Personal',
  initialView = 'companies',
}: {
  open: boolean;
  onClose: () => void;
  accountId?: string;
  accountLabel?: string;
  initialView?: 'companies' | 'google' | 'skill';
}) {
  const ui = useTranslations('interfaceLabels');
  const locale = useLocale();
  const currencyOptions = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'currency' });
    return CURRENCY_CODES.map((value) => ({ value, label: `${value} · ${names.of(value) ?? value}` }));
  }, [locale]);
  const [snapshot, setSnapshot] = useState<AccountantSnapshot>(EMPTY_SNAPSHOT);
  const [activeView, setActiveView] = useState<'companies' | 'google' | 'skill'>('companies');
  const [draft, setDraft] = useState<CompanyDraft>(() => draftForGroup());
  const languageOptions = useMemo(() => {
    const options = [...LANGUAGE_OPTIONS];
    if (!options.some(({ value }) => value === draft.language)) {
      options.push({ value: draft.language, label: draft.language });
    }
    return options.sort((a, b) => a.label.localeCompare(b.label, 'en'));
  }, [draft.language]);
  const [selectedKey, setSelectedKey] = useState('');
  const [originalGroupId, setOriginalGroupId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshingGroups, setRefreshingGroups] = useState(false);
  const [saving, setSaving] = useState(false);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [saveProgress, setSaveProgress] = useState<TemplateProgress>();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [sheetUrl, setSheetUrl] = useState('');
  const [sheetName, setSheetName] = useState('Cortex Config');
  const [sheetSaving, setSheetSaving] = useState(false);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetDisconnecting, setSheetDisconnecting] = useState(false);
  const [receiptSyncing, setReceiptSyncing] = useState(false);
  const [sheetMessage, setSheetMessage] = useState<string | null>(null);
  const [sheetMessageTone, setSheetMessageTone] = useState<'success' | 'error'>('success');
  const [skillContent, setSkillContent] = useState('');
  const [skillOriginal, setSkillOriginal] = useState('');
  const [skillUpdatedAt, setSkillUpdatedAt] = useState<string | null>(null);
  const [skillLoading, setSkillLoading] = useState(false);
  const [skillSaving, setSkillSaving] = useState(false);
  const [skillMessage, setSkillMessage] = useState<string | null>(null);
  const [skillMessageTone, setSkillMessageTone] = useState<'success' | 'error'>('success');
  const accountUrl = useCallback((pathname: string) => `${pathname}?accountId=${encodeURIComponent(accountId)}`, [accountId]);
  // In the Electron Accountant window the Google consent page opens in the
  // main Cortex window's Internal Browser; elsewhere the section's default
  // (same-window Internal Browser event) applies.
  const openGoogleConsent = typeof window === 'undefined' ? undefined : (window as Window & {
    claudeSessions?: { accountant?: { openGoogleConsent?: (url: string) => Promise<{ opened: true }> } };
  }).claudeSessions?.accountant?.openGoogleConsent;
  const openConsentInMainWindow = useMemo(
    () => openGoogleConsent ? async (url: string) => { await openGoogleConsent(url); } : undefined,
    [openGoogleConsent],
  );

  const selectGroup = useCallback((data: AccountantSnapshot, groupId: string) => {
    const company = data.companies.find((item) => item.groupId === groupId);
    const group = data.groups.find((item) => item.groupId === groupId);
    setSelectedKey(groupId);
    setOriginalGroupId(company?.groupId || null);
    setDraft(company ? draftForCompany(company, data.companySessions?.[company.slug]?.provider) : draftForGroup(group));
    setError(null);
    setSaved(false);
  }, []);

  const applySnapshot = useCallback((data: AccountantSnapshot, preferredGroupId?: string) => {
    const normalized = {
      ...data,
      googleSheets: data.googleSheets || EMPTY_GOOGLE_SHEETS_STATUS,
      googleDrive: data.googleDrive || EMPTY_GOOGLE_DRIVE_STATUS,
      googleReports: data.googleReports || [],
    };
    setSnapshot(normalized);
    setSheetUrl(normalized.googleSheets.spreadsheetUrl);
    setSheetName(normalized.googleSheets.sheetName || 'Cortex Config');
    const selected = preferredGroupId && (
      data.companies.some((item) => item.groupId === preferredGroupId)
      || data.groups.some((item) => item.groupId === preferredGroupId)
    )
      ? preferredGroupId
      : data.companies[0]?.groupId || data.groups[0]?.groupId || '';
    if (selected) selectGroup(data, selected);
    else {
      setSelectedKey('__new__');
      setOriginalGroupId(null);
      setDraft(draftForGroup());
    }
  }, [selectGroup]);

  const load = useCallback(async (preferredGroupId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(accountUrl('/api/accountant'), { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not load accountant settings.');
      applySnapshot(data as AccountantSnapshot, preferredGroupId);
    } catch (loadError) {
      setError(errorText(loadError));
    } finally {
      setLoading(false);
    }
  }, [accountUrl, applySnapshot]);

  const refreshGroups = useCallback(async () => {
    setRefreshingGroups(true);
    setError(null);
    try {
      const response = await fetch('/api/accountant/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'Could not fetch WhatsApp groups.');
      await load(draft.groupId);
    } catch (refreshError) {
      setError(errorText(refreshError));
    } finally {
      setRefreshingGroups(false);
    }
  }, [accountId, draft.groupId, load]);

  const applySkill = useCallback((data: AccountantSkill) => {
    setSkillContent(data.content || '');
    setSkillOriginal(data.content || '');
    setSkillUpdatedAt(data.updatedAt || null);
  }, []);

  const loadSkill = useCallback(async () => {
    setSkillLoading(true);
    setSkillMessage(null);
    try {
      const response = await fetch('/api/accountant/skill', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not load Accountant instructions.');
      applySkill(data as AccountantSkill);
    } catch (loadError) {
      setSkillMessageTone('error');
      setSkillMessage(errorText(loadError));
    } finally {
      setSkillLoading(false);
    }
  }, [applySkill]);

  useEffect(() => {
    if (!open) return;
    setActiveView(initialView);
    void load();
    void loadSkill();
  }, [initialView, load, loadSkill, open]);

  useEffect(() => {
    if (!open) return;
    const onGoogleChanged = () => {
      void fetch(accountUrl('/api/accountant'), { cache: 'no-store' }).then(async response => {
        if (!response.ok) return;
        const value = await response.json() as AccountantSnapshot;
        // Preserve a company's unsaved edits when Google connects.
        setSnapshot(current => ({ ...current, googleSheets: value.googleSheets, googleDrive: value.googleDrive }));
      }).catch(() => {});
    };
    window.addEventListener('cortex:google-account-changed', onGoogleChanged);
    return () => window.removeEventListener('cortex:google-account-changed', onGoogleChanged);
  }, [accountUrl, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  const configured = originalGroupId !== null;
  const providers = useAccountantProviders(open && activeView === 'companies');
  const savedCompany = snapshot.companies.find((item) => item.groupId === originalGroupId);
  const savedProvider = savedCompany && draftForCompany(savedCompany, snapshot.companySessions?.[savedCompany.slug]?.provider).provider;
  const providerChanged = draft.provider !== savedProvider;
  const providerReady = providers.active.includes(draft.provider);
  const needsProvider = !configured && !providerReady;
  const canSaveProvider = !providerChanged || providerReady;
  const providerHint = providers.status === 'checking' ? ui('checkingAgentProviders')
    : providers.status === 'unavailable' ? ui('agentProvidersUnavailable')
    : !providers.active.length ? ui('agentProviderLoginRequired')
    : !providerReady ? ui('chooseSignedInProvider') : null;
  const groupOptions = useMemo(() => {
    const groups = snapshot.groups.slice();
    if (draft.groupId && !groups.some((group) => group.groupId === draft.groupId)) {
      groups.push({
        groupId: draft.groupId,
        name: draft.companyName || 'WhatsApp group',
        members: [],
        lastSeen: null,
        configured,
        companySlug: configured ? draft.slug : null,
      });
    }
    return groups;
  }, [configured, draft.companyName, draft.groupId, draft.slug, snapshot.groups]);

  const selectedGroup = useMemo(
    () => snapshot.groups.find((group) => group.groupId === draft.groupId) || null,
    [draft.groupId, snapshot.groups],
  );
  const selectedEmployeePhones = useMemo(
    () => new Set(employeePhonesFromText(draft.employeeText)),
    [draft.employeeText],
  );

  const setMemberSelected = (phone: string, selected: boolean) => {
    setDraft((current) => {
      const phones = employeePhonesFromText(current.employeeText);
      const nextPhones = selected
        ? phones.includes(phone) ? phones : [...phones, phone]
        : phones.filter((currentPhone) => currentPhone !== phone);
      return { ...current, employeePhones: nextPhones, employeeText: nextPhones.join('\n') };
    });
  };

  const startNew = () => {
    setActiveView('companies');
    setSelectedKey('__new__');
    setOriginalGroupId(null);
    setDraft(draftForGroup());
    setError(null);
    setSaved(false);
  };

  const changeGroup = (groupId: string) => {
    const existing = snapshot.companies.find((company) => company.groupId === groupId);
    if (existing) {
      setActiveView('companies');
      selectGroup(snapshot, groupId);
      return;
    }
    const group = snapshot.groups.find((item) => item.groupId === groupId);
    setDraft((current) => {
      if (!group) return { ...current, groupId };
      const companyName = current.companyName || group.name;
      return {
        ...current,
        groupId,
        companyName,
        slug: slugify(companyName),
      };
    });
    setSelectedKey(groupId || '__new__');
    setOriginalGroupId(null);
    setError(null);
    setSaved(false);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSaveProvider || saving || loading || templateBusy) return;
    setSaving(true);
    const withTemplate = !!draft.reportTemplateUrl.trim();
    if (withTemplate) setSaveProgress({stage:'save'});
    setError(null);
    setSaved(false);
    try {
      if (providerChanged && !(await providers.refresh()).includes(draft.provider)) return;
      const response = await fetch('/api/accountant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: withTemplate ? progressMime : 'application/json' },
        body: JSON.stringify({
          accountId,
          originalGroupId,
          company: {
            ...draft,
            accountCodesUrl: withTemplate ? draft.accountCodesUrl : '',
            provider: providerChanged ? draft.provider : savedCompany?.provider,
            employeePhones: employeePhonesFromText(draft.employeeText),
          },
        }),
      });
      const data = await readTemplateResult(response, setSaveProgress);
      if (!response.ok || data.error) throw new Error(data.error || 'Could not save company.');
      applySnapshot(data as AccountantSnapshot, draft.groupId);
      if (data.reportTemplateError) {
        setError(`Saved locally. Report format: ${data.reportTemplateError}`);
      } else if (data.googleSheets?.lastError) {
        setError(`Saved locally. Google Sheets: ${data.googleSheets.lastError}`);
      } else {
        setSaved(true);
        window.setTimeout(() => setSaved(false), 1800);
      }
    } catch (saveError) {
      setError(errorText(saveError));
    } finally {
      setSaveProgress(undefined);
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!originalGroupId || !window.confirm(ui('removeValueFromTheAccountant', { value: draft.companyName || ui('thisCompany') }))) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch('/api/accountant', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, groupId: originalGroupId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not remove company.');
      applySnapshot(data as AccountantSnapshot);
      if (data.googleSheets?.lastError) {
        setError(`Removed locally. Google Sheets: ${data.googleSheets.lastError}`);
      }
    } catch (removeError) {
      setError(errorText(removeError));
    } finally {
      setDeleting(false);
    }
  };

  const updateGoogleStatus = (status: GoogleSheetsStatus) => {
    setSnapshot((current) => ({ ...current, googleSheets: status }));
    setSheetUrl(status.spreadsheetUrl);
    setSheetName(status.sheetName || 'Cortex Config');
  };

  const connectGoogleSheets = async (event: FormEvent) => {
    event.preventDefault();
    setSheetSaving(true);
    setSheetMessage(null);
    try {
      const response = await fetch(accountUrl('/api/accountant/google-sheets'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, spreadsheetUrl: sheetUrl, sheetName }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not connect Google Sheets.');
      updateGoogleStatus(data as GoogleSheetsStatus);
      setSheetMessageTone(data.lastError ? 'error' : 'success');
      setSheetMessage(data.lastError || 'Configuration synced to Google Sheets.');
    } catch (connectError) {
      setSheetMessageTone('error');
      setSheetMessage(errorText(connectError));
    } finally {
      setSheetSaving(false);
    }
  };

  const syncGoogleSheets = async () => {
    setSheetSyncing(true);
    setSheetMessage(null);
    try {
      const response = await fetch(accountUrl('/api/accountant/google-sheets'), { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not sync Google Sheets.');
      updateGoogleStatus(data as GoogleSheetsStatus);
      setSheetMessageTone(data.lastError ? 'error' : 'success');
      setSheetMessage(data.lastError || 'Configuration synced to Google Sheets.');
    } catch (syncError) {
      setSheetMessageTone('error');
      setSheetMessage(errorText(syncError));
    } finally {
      setSheetSyncing(false);
    }
  };

  const disconnectGoogleSheets = async () => {
    if (!window.confirm(ui('disconnectGoogleSheetsSync'))) return;
    setSheetDisconnecting(true);
    setSheetMessage(null);
    try {
      const response = await fetch(accountUrl('/api/accountant/google-sheets'), { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not disconnect Google Sheets.');
      updateGoogleStatus(data as GoogleSheetsStatus);
      setSheetMessageTone('success');
      setSheetMessage('Google Sheets disconnected.');
    } catch (disconnectError) {
      setSheetMessageTone('error');
      setSheetMessage(errorText(disconnectError));
    } finally {
      setSheetDisconnecting(false);
    }
  };

  const syncRecordedReceipts = async () => {
    setReceiptSyncing(true);
    setSheetMessage(null);
    try {
      const response = await fetch(accountUrl('/api/accountant/google-drive'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.googleDrive) setSnapshot(current => ({
        ...current, googleDrive: data.googleDrive, googleReports: data.googleReports ?? current.googleReports,
      }));
      if (data.googleDrive?.lastError && data.error === data.googleDrive.lastError) return;
      if (!response.ok || data.error) throw new Error(data.error || 'Could not sync recorded receipts.');
      setSheetMessageTone('success');
      setSheetMessage(
        data.synced
          ? `${data.synced} recorded receipt${data.synced === 1 ? '' : 's'} synced to Drive and Sheets.`
          : data.alreadySynced
            ? 'All recorded receipts are already synced to Drive and Sheets.'
            : 'No recorded receipts are waiting to sync.',
      );
    } catch (syncError) {
      setSheetMessageTone('error');
      setSheetMessage(errorText(syncError));
    } finally {
      setReceiptSyncing(false);
    }
  };

  const saveSkill = async (event: FormEvent) => {
    event.preventDefault();
    setSkillSaving(true);
    setSkillMessage(null);
    try {
      const response = await fetch('/api/accountant/skill', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: skillContent }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'Could not save Accountant instructions.');
      applySkill(data as AccountantSkill);
      setSkillMessageTone('success');
      setSkillMessage(
        typeof data.companyCopiesUpdated === 'number'
          ? `Accountant instructions saved. Updated ${data.companyCopiesUpdated} company workspace${data.companyCopiesUpdated === 1 ? '' : 's'}.`
          : 'Accountant instructions saved.',
      );
    } catch (saveError) {
      setSkillMessageTone('error');
      setSkillMessage(errorText(saveError));
    } finally {
      setSkillSaving(false);
    }
  };

  if (!open) return null;

  const skillDirty = skillContent !== skillOriginal;

  return (
    <AppOverlay className="accountant-settings-overlay" onClick={onClose} role="presentation">
      <div
        className="accountant-settings-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="accountant-settings-title"
      >
        <header className="accountant-settings-head">
          <div>
            <div id="accountant-settings-title" className="accountant-settings-title">
              <Building2 size={18} strokeWidth={2.2} aria-hidden="true" />
              WhatsApp Accountant
            </div>
            <div className="accountant-settings-subtitle">
              {accountLabel} · {ui('accountantTotals', { companies: snapshot.companies.length, groups: snapshot.groups.length })}
            </div>
          </div>
          <div className="accountant-settings-head-actions">
            <button
              type="button"
              className="accountant-icon-btn"
              onClick={onClose}
              title={ui('close')}
              aria-label={ui('closeAccountantSettings')}
            >
              <X size={16} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>
        </header>
        {refreshingGroups && (
          <div className={polishStyles.modalProgress}>
            <WhatsAppProgressBar label={ui('fetchingWhatsAppGroups')} progress={null} />
          </div>
        )}

        <div className="accountant-settings-body">
          <aside className="accountant-company-nav" aria-label={ui('whatsAppGroups')}>
            <div className="accountant-company-nav-head">
              <span>{ui('companies')}</span>
              <button type="button" onClick={startNew} title={ui('addCompany')} aria-label={ui('addCompany')}>
                <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
            <div className="accountant-company-list">
              {loading && snapshot.groups.length === 0 ? (
                <div className="accountant-empty">Loading groups…</div>
              ) : groupOptions.length === 0 ? (
                <div className="accountant-empty">No groups observed yet.</div>
              ) : groupOptions.map((group) => (
                <button
                  key={group.groupId}
                  type="button"
                  className={`accountant-company-item${activeView === 'companies' && selectedKey === group.groupId ? ' active' : ''}`}
                  onClick={() => { setActiveView('companies'); selectGroup(snapshot, group.groupId); }}
                >
                  <span className="accountant-company-icon" aria-hidden="true">
                    <Users size={15} strokeWidth={2.2} />
                  </span>
                  <span className="accountant-company-copy">
                    <strong>{group.name}</strong>
                    <small>{group.configured ? ui('configured') : ui('available')}</small>
                  </span>
                  {group.configured && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                </button>
              ))}
              {activeView === 'companies' && selectedKey === '__new__' && (
                <button type="button" className="accountant-company-item active">
                  <span className="accountant-company-icon" aria-hidden="true">
                    <Plus size={15} strokeWidth={2.2} />
                  </span>
                  <span className="accountant-company-copy">
                    <strong>{ui('newCompany')}</strong>
                    <small>{ui('notSaved')}</small>
                  </span>
                </button>
              )}
            </div>
            <button
              type="button"
              className={`accountant-google-nav${activeView === 'google' ? ' active' : ''}`}
              onClick={() => {
                setActiveView('google');
                setError(null);
                setSheetMessage(null);
              }}
            >
              <span className="accountant-company-icon" aria-hidden="true">
                <Table2 size={15} strokeWidth={2.2} />
              </span>
              <span className="accountant-company-copy">
                <strong>Google Sheets</strong>
                <small>{snapshot.googleSheets.configured ? ui('connected') : ui('notConnected')}</small>
              </span>
              {snapshot.googleSheets.configured && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`accountant-google-nav${activeView === 'skill' ? ' active' : ''}`}
              onClick={() => {
                setActiveView('skill');
                setError(null);
                setSkillMessage(null);
              }}
            >
              <span className="accountant-company-icon" aria-hidden="true">
                <FileText size={15} strokeWidth={2.2} />
              </span>
              <span className="accountant-company-copy">
                <strong>{ui('accountantInstructions')}</strong>
                <small>{skillDirty ? ui('unsavedChanges') : ui('sharedAcrossAccounts')}</small>
              </span>
              {skillDirty ? null : <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
            </button>
          </aside>

          {activeView === 'google' ? (
            <form className="accountant-company-form accountant-google-form" onSubmit={connectGoogleSheets}>
              <div className="accountant-form-heading">
                <div>
                  <h2>Google Sheets sync</h2>
                  <span>{snapshot.companies.length} company configuration rows</span>
                </div>
                <span className={`accountant-config-state${snapshot.googleSheets.configured ? ' configured' : ''}`}>
                  {snapshot.googleSheets.configured ? ui('connected') : ui('notConnected')}
                </span>
              </div>

              <div className={`accountant-google-access${snapshot.googleSheets.connectorConnected ? ' connected' : ''}`}>
                <div className="accountant-google-access-main">
                  <div>
                    <span>{ui('googleAccount2')}</span>
                  </div>
                  <span className={`accountant-connector-state${snapshot.googleSheets.connectorConnected ? ' connected' : ''}`}>
                    {snapshot.googleSheets.connectorConnected
                      ? <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                      : <Plug size={13} strokeWidth={2.2} aria-hidden="true" />}
                    {snapshot.googleSheets.connectorConnected ? ui('connected') : 'Required'}
                  </span>
                </div>
                <small>
                  {snapshot.googleSheets.connectorConnected
                    ? 'Accountant uses your Google connection on this device.'
                    : 'Connect Google or allow Drive and Sheets before syncing.'}
                </small>
              </div>
              {!snapshot.googleSheets.connectorConnected && (
                <GoogleAccountSection onOpenInternalBrowser={openConsentInMainWindow} />
              )}

              <div className="accountant-form-grid">
                <label className="accountant-field wide">
                  <span>{ui('googleSheetURL')}</span>
                  <input
                    type="url"
                    value={sheetUrl}
                    onChange={(event) => setSheetUrl(event.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/…/edit"
                    autoComplete="url"
                  />
                </label>

                <label className="accountant-field wide">
                  <span>{ui('configurationTab')}</span>
                  <input
                    value={sheetName}
                    onChange={(event) => setSheetName(event.target.value)}
                    placeholder="Cortex Config"
                  />
                </label>

              </div>

              {snapshot.googleSheets.configured && (
                <div className="accountant-google-sync-state">
                  <CloudUpload size={16} strokeWidth={2.1} aria-hidden="true" />
                  <div>
                    <strong>{snapshot.googleSheets.lastSyncedAt ? 'Automatic sync active' : 'Waiting for first sync'}</strong>
                    <span>
                      {snapshot.googleSheets.lastSyncedAt
                        ? `Last synced ${new Date(snapshot.googleSheets.lastSyncedAt).toLocaleString()}`
                        : `Target tab: ${snapshot.googleSheets.sheetName}`}
                    </span>
                  </div>
                </div>
              )}

              <div className={`accountant-google-sync-state${snapshot.googleDrive.lastError ? ' accountant-drive-error' : ''}`}>
                <CloudUpload size={16} strokeWidth={2.1} aria-hidden="true" />
                <div>
                  <strong>Receipt storage</strong>
                  <span>
                    {ui('receiptsSynced', { count: snapshot.googleDrive.synced })} · {ui('receiptsWaiting', {
                      review: snapshot.googleDrive.needsReview ?? 0, pending: snapshot.googleDrive.pending, failed: snapshot.googleDrive.failed,
                    })}
                  </span>
                  <span>
                    {snapshot.googleDrive.lastError
                      ? snapshot.googleDrive.lastError
                      : snapshot.googleDrive.rootFolderUrl
                        ? `${snapshot.googleDrive.uploadedReceipts} receipt${snapshot.googleDrive.uploadedReceipts === 1 ? '' : 's'} stored in ${snapshot.googleDrive.rootFolderName}`
                        : `New receipts will create ${snapshot.googleDrive.rootFolderName}/${accountLabel}/company/year/month/date in Google Drive.`}
                  </span>
                </div>
              </div>

              {snapshot.googleReports.map((report) => {
                const company = snapshot.companies.find((item) => item.slug === report.companySlug);
                return (
                  <div key={report.companySlug} className="accountant-google-sync-state">
                    <Table2 size={16} strokeWidth={2.1} aria-hidden="true" />
                    <div>
                      <strong>{company?.companyName || report.companySlug} report</strong>
                      <span>
                        {report.templateUrl && report.learnedColumns.length > 0
                          ? `${report.learnedColumns.length} columns learned, ${report.syncedReceipts} receipt${report.syncedReceipts === 1 ? '' : 's'} in ${report.sheetName}`
                          : `${report.syncedReceipts} receipt${report.syncedReceipts === 1 ? '' : 's'} in ${report.sheetName}`}
                      </span>
                    </div>
                    <a
                      className="accountant-secondary-btn"
                      href={report.spreadsheetUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
                      {ui('openReport')}
                    </a>
                  </div>
                );
              })}

              {(sheetMessage || snapshot.googleSheets.lastError) && (
                <div className={`accountant-form-message ${sheetMessage ? sheetMessageTone : 'error'}`}>
                  {sheetMessage || snapshot.googleSheets.lastError}
                </div>
              )}

              <div className="accountant-form-actions accountant-google-actions">
                {snapshot.googleSheets.configured && (
                  <>
                    <button
                      type="button"
                      className="accountant-delete-btn"
                      onClick={() => void disconnectGoogleSheets()}
                      disabled={sheetDisconnecting || sheetSaving || sheetSyncing || receiptSyncing}
                    >
                      <Unlink size={14} strokeWidth={2.2} aria-hidden="true" />
                      {sheetDisconnecting ? ui('disconnecting') : ui('disconnect')}
                    </button>
                    <span className="accountant-form-action-spacer" />
                    <a
                      className="accountant-secondary-btn"
                      href={snapshot.googleSheets.spreadsheetUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
                      {ui('openSheet')}
                    </a>
                    {snapshot.googleDrive.rootFolderUrl && (
                      <a
                        className="accountant-secondary-btn"
                        href={snapshot.googleDrive.rootFolderUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
                        {ui('openReceipts')}
                      </a>
                    )}
                    <button
                      type="button"
                      className="accountant-secondary-btn"
                      onClick={() => void syncGoogleSheets()}
                      disabled={sheetSyncing || sheetSaving || sheetDisconnecting || receiptSyncing}
                    >
                      <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
                      {sheetSyncing ? ui('syncing') : ui('syncNow')}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="accountant-secondary-btn"
                  onClick={() => void syncRecordedReceipts()}
                  disabled={receiptSyncing || sheetSaving || sheetSyncing || sheetDisconnecting}
                >
                  <CloudUpload size={14} strokeWidth={2.2} aria-hidden="true" />
                  {receiptSyncing ? ui('uploading') : ui('syncReceipts')}
                </button>
                <button
                  type="submit"
                  className="accountant-save-btn"
                  disabled={sheetSaving || sheetSyncing || sheetDisconnecting || receiptSyncing}
                >
                  <CloudUpload size={15} strokeWidth={2.3} aria-hidden="true" />
                  {sheetSaving ? ui('connecting') : snapshot.googleSheets.configured ? ui('saveSync') : ui('connectSync')}
                </button>
              </div>
            </form>
          ) : activeView === 'skill' ? (
            <form className="accountant-company-form accountant-skill-form" onSubmit={saveSkill}>
              <div className="accountant-form-heading">
                <div>
                  <h2>{ui('accountantInstructions')}</h2>
                  <span>Shared policy across WhatsApp accounts</span>
                </div>
                <span className={`accountant-config-state${skillDirty ? '' : ' configured'}`}>
                  {skillDirty ? 'Unsaved' : ui('saved')}
                </span>
              </div>

              <label className="accountant-field wide accountant-skill-editor">
                <span>{ui('markdownInstructions')}</span>
                <textarea
                  value={skillContent}
                  onChange={(event) => setSkillContent(event.target.value)}
                  spellCheck={false}
                  disabled={skillLoading}
                />
              </label>

              {skillUpdatedAt && (
                <div className="accountant-google-sync-state">
                  <FileText size={16} strokeWidth={2.1} aria-hidden="true" />
                  <div>
                    <strong>Shared instruction source</strong>
                    <span>Last updated {new Date(skillUpdatedAt).toLocaleString()}</span>
                  </div>
                </div>
              )}

              {skillMessage && (
                <div className={`accountant-form-message ${skillMessageTone}`}>
                  {skillMessageTone === 'success' && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                  {skillMessage}
                </div>
              )}

              <div className="accountant-form-actions">
                <button
                  type="button"
                  className="accountant-secondary-btn"
                  onClick={() => void loadSkill()}
                  disabled={skillLoading || skillSaving}
                >
                  <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
                  {skillLoading ? ui('loading') : ui('reload')}
                </button>
                <button type="submit" className="accountant-save-btn" disabled={skillLoading || skillSaving || !skillDirty}>
                  <Save size={15} strokeWidth={2.3} aria-hidden="true" />
                  {skillSaving ? ui('saving') : ui('saveInstructions')}
                </button>
              </div>
            </form>
          ) : (
          <form className="accountant-company-form" onSubmit={save}>
            <div className="accountant-form-heading">
              <div>
                <h2>{configured ? draft.companyName || 'Company settings' : 'Configure company'}</h2>
                <span>{configured ? 'Active configuration' : 'New accountant workspace'}</span>
              </div>
              <span className={`accountant-config-state${configured ? ' configured' : ''}`}>
                {configured ? ui('configured') : ui('draft')}
              </span>
            </div>

            <div className="accountant-form-grid">
              <label className="accountant-field wide">
                <span>{ui('whatsAppGroup')}</span>
                <select
                  value={draft.groupId}
                  onChange={(event) => changeGroup(event.target.value)}
                >
                  <option value="">{ui('selectAWhatsAppGroup')}</option>
                  {groupOptions.map((group) => (
                    <option key={group.groupId} value={group.groupId}>{group.name}</option>
                  ))}
                </select>
              </label>

              <label className="accountant-field">
                <span>{ui('companyName')}</span>
                <input
                  value={draft.companyName}
                  onChange={(event) => {
                    const companyName = event.target.value;
                    setDraft((current) => ({
                      ...current,
                      companyName,
                      slug: configured ? current.slug : slugify(companyName),
                    }));
                  }}
                  placeholder="ACME Trading"
                  autoComplete="organization"
                />
              </label>

              <label className="accountant-field">
                <span>{ui('agentProvider')}</span>
                <select
                  aria-label={ui('agentProvider')}
                  value={needsProvider ? '' : draft.provider}
                  disabled={!providers.active.length || saving || loading}
                  onChange={(event) => {
                    const provider = event.target.value as CompanyProvider;
                    if (providers.active.includes(provider)) setDraft((current) => ({ ...current, provider }));
                  }}
                >
                  {needsProvider && <option value="" disabled hidden>{ui('selectAgentProvider')}</option>}
                  {PROVIDER_OPTIONS.map(({ value, label }) => (
                    <option key={value} value={value} disabled={!providers.active.includes(value)}>
                      {label}{Array.isArray(providers.status) && !providers.active.includes(value) ? ` — ${ui('agentProviderSignedOut')}` : ''}
                    </option>
                  ))}
                </select>
                {providerHint && <small role="status">{providerHint}</small>}
              </label>

              <label className="accountant-field">
                <span>{ui('replyLanguage')}</span>
                <select
                  value={draft.language}
                  onChange={(event) => setDraft((current) => ({ ...current, language: event.target.value }))}
                >
                  {languageOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="accountant-field">
                <span>{ui('companyCurrency')}</span>
                <select
                  value={draft.currency}
                  onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value }))}
                >
                  <option value="">{ui('currencyNotSet')}</option>
                  {currencyOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              {selectedKey && !loading && (
                <AccountantReminderSchedule
                  value={draft.reminderCron}
                  message={draft.reminderPrompt}
                  onMessageChange={(reminderPrompt) => setDraft((current) => ({ ...current, reminderPrompt }))}
                  onChange={(reminderCron) => setDraft((current) => ({ ...current, reminderCron }))}
                />
              )}

              {selectedGroup?.members.length ? (
                <fieldset className="accountant-member-picker wide">
                  <legend>Group members</legend>
                  <p>Select the employees who should be available to this Accountant workspace.</p>
                  <div className="accountant-member-list">
                    {selectedGroup.members.map((member) => (
                      <label className="accountant-member-option" key={member.phone}>
                        <input
                          type="checkbox"
                          checked={selectedEmployeePhones.has(member.phone)}
                          onChange={(event) => setMemberSelected(member.phone, event.target.checked)}
                        />
                        <span>
                          <strong>{member.name}</strong>
                          <small>+{member.phone}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <div className={`accountant-member-empty wide ${polishStyles.memberHint}`}>
                  <span>{draft.groupId ? 'Fetch current WhatsApp groups to load this group’s members.' : 'Fetch current WhatsApp groups to choose a group by name.'}</span>
                  <button
                    type="button"
                    className="accountant-secondary-btn"
                    onClick={() => void refreshGroups()}
                    disabled={loading || refreshingGroups}
                  >
                    <RefreshCw size={14} strokeWidth={2.2} className={refreshingGroups ? 'spin' : ''} aria-hidden="true" />
                    {refreshingGroups ? ui('fetching') : ui('fetchGroups')}
                  </button>
                </div>
              )}

              <label className="accountant-field wide">
                <span>{ui('additionalEmployeePhoneNumbers')}</span>
                <AccountantPhoneChips
                  phones={employeePhonesFromText(draft.employeeText)}
                  onChange={(phones) => {
                    setDraft((current) => ({
                      ...current,
                      employeeText: phones.join('\n'),
                      employeePhones: phones,
                    }));
                  }}
                />
              </label>

              <label className="accountant-field wide accountant-mention-toggle">
                <span>{ui('replyWhenBotIsMentioned')}</span>
                <input
                  type="checkbox"
                  checked={draft.respondToMentions}
                  onChange={(event) => setDraft((current) => ({ ...current, respondToMentions: event.target.checked }))}
                />
              </label>

              <label className="accountant-field wide accountant-mention-toggle">
                <span>{ui('autoCorrectOldRecords')}</span>
                <input
                  type="checkbox"
                  checked={draft.autoCorrectOldRecords}
                  onChange={(event) => setDraft((current) => ({ ...current, autoCorrectOldRecords: event.target.checked }))}
                />
              </label>

              <label className="accountant-field wide">
                <span>Accounting template</span>
                <input
                  type="text"
                  value={draft.reportTemplateUrl}
                  onChange={(event) => setDraft((current) => ({ ...current, reportTemplateUrl: event.target.value }))}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  autoComplete="url"
                />
              </label>
              {!!draft.reportTemplateUrl.trim() && (
                <label className="accountant-field wide">
                  <span>{ui('accountCodesSheet')}</span>
                  <input
                    type="text"
                    value={draft.accountCodesUrl}
                    onChange={(event) => setDraft((current) => ({ ...current, accountCodesUrl: event.target.value }))}
                    placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                    autoComplete="url"
                  />
                  <small>{ui('accountCodesSheetHint')}</small>
                </label>
              )}
              {saveProgress && <div className="accountant-field wide"><TemplateProgressPanel progress={saveProgress}/></div>}
              <TemplateReview saving={saving} onBusy={setTemplateBusy} key={JSON.stringify([accountId,draft.provider,draft.groupId,draft.slug,draft.reportTemplateUrl,savedCompany?.reportTemplateUrl,draft.accountCodesUrl,savedCompany?.accountCodesUrl])}
                accountId={accountId} groupId={draft.groupId} slug={draft.slug} needsProvider={needsProvider} provider={draft.provider} url={draft.reportTemplateUrl} accountCodesUrl={draft.reportTemplateUrl.trim() ? draft.accountCodesUrl : ''}
                onSource={reportTemplateUrl=>setDraft(current=>({...current,reportTemplateUrl}))} />
            </div>

            {(error || snapshot.errors[0]) && (
              <div className="accountant-form-message error">{error || snapshot.errors[0]}</div>
            )}
            {saved && (
              <div className="accountant-form-message success">
                <Check size={14} strokeWidth={2.5} aria-hidden="true" /> Configuration saved
              </div>
            )}

            <div className="accountant-form-actions">
              {configured && (
                <button
                  type="button"
                  className="accountant-delete-btn"
                  onClick={() => void remove()}
                  disabled={deleting || saving || templateBusy}
                >
                  <Trash2 size={14} strokeWidth={2.2} aria-hidden="true" />
                  {deleting ? ui('removing') : ui('remove')}
                </button>
              )}
              <button type="submit" className="accountant-save-btn" disabled={saving || deleting || loading || templateBusy || !canSaveProvider}>
                <Save size={15} strokeWidth={2.3} aria-hidden="true" />
                {saving ? ui('saving') : ui('saveCompany')}
              </button>
            </div>
          </form>
          )}
        </div>
      </div>
    </AppOverlay>
  );
}
