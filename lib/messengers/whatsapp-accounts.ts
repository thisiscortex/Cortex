import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BOT_EVENT_LOG_FILE,
  BOT_LOG_FILE,
  BOT_PID_FILE,
  BOT_QR_FILE,
  BOT_STATE_FILE,
  SETTINGS_FILE,
  STATE_DIR,
} from '../paths';
import {
  DEFAULT_WHATSAPP_SYSTEM_PROMPT,
  loadSettings,
  saveSettings,
} from '../settings';
import { normalizeBlacklist, normalizeReplyMode } from './contacts';
import {
  normalizeReplyLimit,
} from './reply-limit';
import { WHATSAPP_AGENT_PROVIDERS, isWhatsAppAgentProvider, type WhatsAppAgentProvider } from './providers';

export const LEGACY_WHATSAPP_ACCOUNT_ID = 'legacy-default';
export type WhatsAppProvider = WhatsAppAgentProvider;

const REGISTRY_FILE = path.join(STATE_DIR, 'whatsapp-accounts.json');
const ACCOUNTS_DIR = path.join(STATE_DIR, 'whatsapp-accounts');
const ACCOUNT_ID = /^wa_[a-f0-9]{24}$/;
const LABEL_MAX = 48;

export interface WhatsAppAccount {
  id: string;
  label: string;
  linkedNumber: string | null;
  /** Whether this number handles Accountant company groups. Auto-reply to
   *  direct messages is separate: it follows the account's own provider setting. */
  accountant: boolean;
}
interface WhatsAppAccountRegistry {
  version: 1;
  accounts: WhatsAppAccount[];
}

export interface WhatsAppAccountSettings {
  enabled: boolean;
  defaultProvider: WhatsAppProvider;
  systemPrompt: string;
  replyMode: 'all' | 'only';
  allowlist: string[];
  blacklist: string[];
  maxReplies: number;
  replyWindowMinutes: number;
}

export interface WhatsAppAccountPaths {
  accountId: string;
  accountRoot: string;
  authDir: string;
  runDir: string;
  settingsFile: string;
  sessionsFile: string;
  stateFile: string;
  qrFile: string;
  stdoutLogFile: string;
  eventLogFile: string;
  pidFile: string;
  outboundRoot: string;
}

function defaultAccount(): WhatsAppAccount {
  return { id: LEGACY_WHATSAPP_ACCOUNT_ID, label: 'Personal', linkedNumber: null, accountant: true };
}

function normalizeLabel(value: unknown, fallback: string): string {
  const label = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return (label || fallback).slice(0, LABEL_MAX);
}

function normalizeLinkedNumber(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const digits = String(value).replace(/\D/g, '');
  return /^[0-9]{5,20}$/.test(digits) ? digits : null;
}

export function isWhatsAppAccountId(value: unknown): value is string {
  return value === LEGACY_WHATSAPP_ACCOUNT_ID || (typeof value === 'string' && ACCOUNT_ID.test(value));
}

function readRegistry(): WhatsAppAccountRegistry {
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')); } catch { raw = null; }
  const input = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const rows = Array.isArray(input.accounts) ? input.accounts : [];
  const accounts: WhatsAppAccount[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const value = row as Record<string, unknown>;
    if (!isWhatsAppAccountId(value.id) || accounts.some((entry) => entry.id === value.id)) continue;
    accounts.push({
      id: value.id,
      label: normalizeLabel(value.label, value.id === LEGACY_WHATSAPP_ACCOUNT_ID ? 'Personal' : 'WhatsApp'),
      linkedNumber: normalizeLinkedNumber(value.linkedNumber),
      // Entries saved before roles existed handled Accountant groups.
      accountant: value.accountant !== false,
    });
  }
  if (!accounts.some((entry) => entry.id === LEGACY_WHATSAPP_ACCOUNT_ID)) accounts.unshift(defaultAccount());
  return { version: 1, accounts };
}

function writePrivateJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, file);
    try { fs.chmodSync(file, 0o600); } catch { /* Windows/best effort */ }
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* already renamed */ }
  }
}

function writeRegistry(registry: WhatsAppAccountRegistry): void {
  writePrivateJson(REGISTRY_FILE, registry);
}

export function listWhatsAppAccounts(): WhatsAppAccount[] {
  return readRegistry().accounts.map((account) => ({ ...account }));
}

export function getWhatsAppAccount(accountId: unknown = LEGACY_WHATSAPP_ACCOUNT_ID): WhatsAppAccount {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  const account = readRegistry().accounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('WhatsApp account was not found.');
  return { ...account };
}

function nextAccountLabel(accounts: WhatsAppAccount[]): string {
  let number = 2;
  const labels = new Set(accounts.map((account) => account.label.toLowerCase()));
  while (labels.has(`whatsapp ${number}`.toLowerCase())) number += 1;
  return `WhatsApp ${number}`;
}

export function createWhatsAppAccount(label?: unknown): WhatsAppAccount {
  const registry = readRegistry();
  const id = `wa_${crypto.randomBytes(12).toString('hex')}`;
  const account: WhatsAppAccount = {
    id,
    label: normalizeLabel(label, nextAccountLabel(registry.accounts)),
    linkedNumber: null,
    accountant: false,
  };
  registry.accounts.push(account);
  const paths = whatsappAccountPaths(id);
  fs.mkdirSync(paths.authDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(paths.runDir, 'contacts'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(paths.runDir, 'knowledge'), { recursive: true, mode: 0o700 });
  // A new number takes on no job until the owner picks one for it.
  writeWhatsAppAccountSettings(id, { ...readWhatsAppAccountSettings(LEGACY_WHATSAPP_ACCOUNT_ID), enabled: false });
  writeRegistry(registry);
  return { ...account };
}

export function renameWhatsAppAccount(accountId: unknown, label: unknown): WhatsAppAccount {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  const registry = readRegistry();
  const account = registry.accounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('WhatsApp account was not found.');
  const normalized = normalizeLabel(label, '');
  if (!normalized) throw new Error('Account name is required.');
  account.label = normalized;
  writeRegistry(registry);
  return { ...account };
}

export function setWhatsAppAccountantRole(accountId: unknown, accountant: boolean): WhatsAppAccount {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  const registry = readRegistry();
  const account = registry.accounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('WhatsApp account was not found.');
  account.accountant = accountant;
  writeRegistry(registry);
  return { ...account };
}

/** The account Accountant work goes to when the caller names none. */
export function defaultAccountantAccountId(): string {
  const accounts = readRegistry().accounts;
  const chosen = accounts.find((entry) => entry.id === LEGACY_WHATSAPP_ACCOUNT_ID && entry.accountant)
    ?? accounts.find((entry) => entry.accountant);
  return chosen?.id ?? LEGACY_WHATSAPP_ACCOUNT_ID;
}

export function updateWhatsAppLinkedNumber(accountId: unknown, linkedNumber: unknown): WhatsAppAccount {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  const normalized = normalizeLinkedNumber(linkedNumber);
  if (!normalized) throw new Error('Invalid linked WhatsApp number.');
  const registry = readRegistry();
  const account = registry.accounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('WhatsApp account was not found.');
  account.linkedNumber = normalized;
  writeRegistry(registry);
  return { ...account };
}

export function clearWhatsAppLinkedNumber(accountId: unknown): WhatsAppAccount {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  const registry = readRegistry();
  const account = registry.accounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('WhatsApp account was not found.');
  account.linkedNumber = null;
  writeRegistry(registry);
  return { ...account };
}

export function removeWhatsAppAccountRecord(accountId: unknown): void {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  if (accountId === LEGACY_WHATSAPP_ACCOUNT_ID) throw new Error('The Personal WhatsApp account cannot be removed.');
  const registry = readRegistry();
  if (!registry.accounts.some((entry) => entry.id === accountId)) throw new Error('WhatsApp account was not found.');
  const paths = whatsappAccountPaths(accountId);
  const expected = path.join(ACCOUNTS_DIR, accountId);
  if (paths.accountRoot !== expected || path.dirname(expected) !== ACCOUNTS_DIR) throw new Error('Refusing to remove an unexpected account path.');
  fs.rmSync(expected, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  registry.accounts = registry.accounts.filter((entry) => entry.id !== accountId);
  writeRegistry(registry);
}

export function whatsappAccountPaths(accountId: unknown = LEGACY_WHATSAPP_ACCOUNT_ID): WhatsAppAccountPaths {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  if (accountId === LEGACY_WHATSAPP_ACCOUNT_ID) {
    return {
      accountId,
      accountRoot: STATE_DIR,
      authDir: path.join(STATE_DIR, '.wwebjs_auth'),
      runDir: path.join(STATE_DIR, 'whatsapp-autoreply'),
      settingsFile: SETTINGS_FILE,
      sessionsFile: path.join(STATE_DIR, 'sessions.json'),
      stateFile: BOT_STATE_FILE,
      qrFile: BOT_QR_FILE,
      stdoutLogFile: BOT_LOG_FILE,
      eventLogFile: BOT_EVENT_LOG_FILE,
      pidFile: BOT_PID_FILE,
      outboundRoot: STATE_DIR,
    };
  }
  const accountRoot = path.join(ACCOUNTS_DIR, accountId);
  const runDir = path.join(accountRoot, 'whatsapp-autoreply');
  return {
    accountId,
    accountRoot,
    authDir: path.join(accountRoot, 'auth'),
    runDir,
    settingsFile: path.join(runDir, 'settings.json'),
    sessionsFile: path.join(STATE_DIR, 'sessions.json'),
    stateFile: path.join(runDir, '.bot-state.json'),
    qrFile: path.join(runDir, '.bot-qr.txt'),
    stdoutLogFile: path.join(runDir, '.bot-log.txt'),
    eventLogFile: path.join(runDir, 'bot.log'),
    pidFile: path.join(runDir, '.bot.pid'),
    outboundRoot: runDir,
  };
}

function providerFromRaw(value: unknown, fallback: WhatsAppProvider = 'claude'): WhatsAppProvider {
  return isWhatsAppAgentProvider(value) ? value : fallback;
}

function normalizeAccountSettings(raw: Record<string, unknown>): WhatsAppAccountSettings {
  const providers = raw.autoReplyProviders && typeof raw.autoReplyProviders === 'object'
    ? raw.autoReplyProviders as Record<string, unknown>
    : {};
  const selected = WHATSAPP_AGENT_PROVIDERS.find((provider) => providers[provider] === true);
  const enabled = Boolean(selected) || raw.autoReplyEnabled === true;
  const defaultProvider = selected || providerFromRaw(raw.defaultProvider);
  const prompt = typeof raw.whatsappSystemPrompt === 'string' && raw.whatsappSystemPrompt.trim()
    ? raw.whatsappSystemPrompt.trim().slice(0, 4000)
    : DEFAULT_WHATSAPP_SYSTEM_PROMPT;
  return {
    enabled,
    defaultProvider,
    systemPrompt: prompt,
    replyMode: normalizeReplyMode(raw.whatsappReplyMode),
    allowlist: normalizeBlacklist('whatsapp', raw.whatsappAllowlist),
    blacklist: normalizeBlacklist('whatsapp', raw.whatsappBlacklist),
    maxReplies: normalizeReplyLimit('maxReplies', raw.whatsappMaxReplies),
    replyWindowMinutes: normalizeReplyLimit('windowMinutes', raw.whatsappReplyWindowMinutes),
  };
}

export function readWhatsAppAccountSettings(accountId: unknown): WhatsAppAccountSettings {
  const paths = whatsappAccountPaths(accountId);
  if (paths.accountId === LEGACY_WHATSAPP_ACCOUNT_ID) {
    const settings = loadSettings();
    return normalizeAccountSettings(settings as unknown as Record<string, unknown>);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(paths.settingsFile, 'utf8'));
    return normalizeAccountSettings(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  } catch {
    return normalizeAccountSettings({});
  }
}

export function writeWhatsAppAccountSettings(accountId: unknown, value: WhatsAppAccountSettings): WhatsAppAccountSettings {
  const paths = whatsappAccountPaths(accountId);
  const normalized = normalizeAccountSettings({
    autoReplyProviders: {
      ...Object.fromEntries(WHATSAPP_AGENT_PROVIDERS.map((provider) => [provider, value.enabled && value.defaultProvider === provider])),
    },
    defaultProvider: value.defaultProvider,
    whatsappSystemPrompt: value.systemPrompt,
    whatsappReplyMode: value.replyMode,
    whatsappAllowlist: value.allowlist,
    whatsappBlacklist: value.blacklist,
    whatsappMaxReplies: value.maxReplies,
    whatsappReplyWindowMinutes: value.replyWindowMinutes,
  });
  if (paths.accountId === LEGACY_WHATSAPP_ACCOUNT_ID) {
    const current = loadSettings();
    saveSettings({
      ...current,
      defaultProvider: normalized.defaultProvider,
      autoReplyProviderChosen: true,
      autoReplyEnabled: normalized.enabled,
      autoReplyProviders: {
        ...current.autoReplyProviders,
        ...Object.fromEntries(WHATSAPP_AGENT_PROVIDERS.map((provider) => [provider, normalized.enabled && normalized.defaultProvider === provider])),
        local: false,
        kimi: false,
      },
      whatsappSystemPrompt: normalized.systemPrompt,
      whatsappReplyMode: normalized.replyMode,
      whatsappAllowlist: normalized.allowlist,
      whatsappBlacklist: normalized.blacklist,
      whatsappMaxReplies: normalized.maxReplies,
      whatsappReplyWindowMinutes: normalized.replyWindowMinutes,
    });
    return normalized;
  }
  writePrivateJson(paths.settingsFile, {
    defaultProvider: normalized.defaultProvider,
    autoReplyEnabled: normalized.enabled,
    autoReplyProviders: {
      ...Object.fromEntries(WHATSAPP_AGENT_PROVIDERS.map((provider) => [provider, normalized.enabled && normalized.defaultProvider === provider])),
      local: false,
      kimi: false,
    },
    whatsappSystemPrompt: normalized.systemPrompt,
    whatsappReplyMode: normalized.replyMode,
    whatsappAllowlist: normalized.allowlist,
    whatsappBlacklist: normalized.blacklist,
    whatsappMaxReplies: normalized.maxReplies,
    whatsappReplyWindowMinutes: normalized.replyWindowMinutes,
  });
  return normalized;
}

export function whatsappSessionKey(accountId: unknown, contactId: string): string {
  if (!isWhatsAppAccountId(accountId)) throw new Error('Invalid WhatsApp account.');
  if (!/^[0-9]+(?:-[0-9]+)?@(?:c\.us|g\.us|lid)$/.test(contactId)) throw new Error('Invalid WhatsApp contact.');
  return accountId === LEGACY_WHATSAPP_ACCOUNT_ID ? contactId : `whatsapp:${accountId}:${contactId}`;
}

export function whatsappContactIdFromSessionKey(key: string): { accountId: string; contactId: string } | null {
  if (/^[0-9]+(?:-[0-9]+)?@(?:c\.us|g\.us|lid)$/.test(key)) {
    return { accountId: LEGACY_WHATSAPP_ACCOUNT_ID, contactId: key };
  }
  const match = /^whatsapp:(wa_[a-f0-9]{24}):([0-9]+(?:-[0-9]+)?@(?:c\.us|g\.us|lid))$/.exec(key);
  return match ? { accountId: match[1], contactId: match[2] } : null;
}

export function whatsappAccountForCwd(cwd: string): WhatsAppAccount | null {
  const canonical = (value: string) => {
    try { return fs.realpathSync(value); } catch { return path.resolve(value); }
  };
  const target = canonical(cwd);
  for (const account of listWhatsAppAccounts()) {
    const runDir = canonical(whatsappAccountPaths(account.id).runDir);
    if (target === runDir || target.startsWith(`${runDir}${path.sep}`)) return account;
  }
  return null;
}

export function whatsappAccountForProjectSlug(slug: string): WhatsAppAccount | null {
  if (!slug.includes('whatsapp-autoreply')) return null;
  const accounts = listWhatsAppAccounts();
  // Provider project slugs normalize `_` in `wa_<hex>` to `-`. Match the
  // surrounding account/run-directory segments as well so a contact label or
  // unrelated path cannot impersonate an account id.
  const scoped = accounts.find((account) => account.id !== LEGACY_WHATSAPP_ACCOUNT_ID
    && slug.includes(`-whatsapp-accounts-${account.id.replaceAll('_', '-')}-whatsapp-autoreply`));
  return scoped ?? accounts.find((account) => account.id === LEGACY_WHATSAPP_ACCOUNT_ID) ?? null;
}
