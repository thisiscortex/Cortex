import { guardTemplateChange } from './accountant-template/guard';
import fs from 'fs';
import path from 'path';
import { datedReminder, validateCronExpression } from '../bot/accountant/cron';
import { normalizeCurrency } from '../bot/accountant/currencies';
import { accountantScope } from './accountant-scope';
import { LEGACY_WHATSAPP_ACCOUNT_ID } from './messengers/whatsapp-accounts';
import { isWhatsAppAgentProvider, type WhatsAppAgentProvider } from './messengers/providers';

const REQUIRED_HEADERS = [
  'group_id',
  'company_slug',
  'company_name',
  'language',
  'employees',
  'reminder_cron',
  'reminder_prompt',
] as const;
const HEADERS = [...REQUIRED_HEADERS, 'respond_to_mentions', 'report_template_url', 'provider', 'currency', 'account_codes_url', 'auto_correct_old_records'] as const;

/** Agent CLI for a company's group conversation; '' keeps the account default. */
export type AccountantCompanyProvider = '' | WhatsAppAgentProvider;

const DEFAULT_REMINDER_PROMPT = 'Ask the group if anyone has new bills or receipts to submit';
const MAX_EVENT_LOG_BYTES = 2 * 1024 * 1024;

export interface AccountantCompany {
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
  provider: AccountantCompanyProvider;
  /** ISO 4217 code used when a receipt prints none; '' when unset. */
  currency: string;
}

export interface ObservedWhatsAppGroup {
  groupId: string;
  name: string;
  members: ObservedWhatsAppMember[];
  lastSeen: string | null;
  configured: boolean;
  companySlug: string | null;
}

export interface ObservedWhatsAppMember {
  phone: string;
  name: string;
}

export interface AccountantConfigSnapshot {
  accountId: string;
  accountLabel: string;
  configExists: boolean;
  companies: AccountantCompany[];
  groups: ObservedWhatsAppGroup[];
  errors: string[];
}

export interface AccountantCompanyInput {
  groupId?: unknown;
  slug?: unknown;
  companyName?: unknown;
  language?: unknown;
  employeePhones?: unknown;
  reminderCron?: unknown;
  reminderPrompt?: unknown;
  respondToMentions?: unknown;
  autoCorrectOldRecords?: unknown;
  reportTemplateUrl?: unknown;
  accountCodesUrl?: unknown;
  provider?: unknown;
  currency?: unknown;
}

type ReadResult = {
  exists: boolean;
  companies: AccountantCompany[];
  errors: string[];
};

export function getAccountantConfigSnapshot(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): AccountantConfigSnapshot {
  const scope = accountantScope(accountId);
  const config = readAccountantCompanies(scope.configFile);
  return {
    accountId: scope.accountId,
    accountLabel: scope.accountLabel,
    configExists: config.exists,
    companies: config.companies,
    groups: readObservedGroups(config.companies, scope.eventLogFile),
    errors: config.errors,
  };
}

export function upsertAccountantCompany(
  input: AccountantCompanyInput,
  originalGroupId?: unknown,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): AccountantConfigSnapshot {
  const scope = accountantScope(accountId);
  const current = readAccountantCompanies(scope.configFile);
  assertEditable(current.errors);

  const company = normalizeCompany(input);
  const original = typeof originalGroupId === 'string' ? originalGroupId.trim() : company.groupId;
  const existingIndex = current.companies.findIndex((item) => item.groupId === original);
  const dated = datedReminder(company.reminderCron);
  if (dated && company.reminderCron !== current.companies[existingIndex]?.reminderCron && dated.start <= new Date()) {
    throw new Error('Choose a future start date and time for the reminder.');
  }
  // A caller that does not know the field must not erase it.
  if (input.currency === undefined) company.currency = current.companies[existingIndex]?.currency || '';
  if (input.autoCorrectOldRecords === undefined) {
    company.autoCorrectOldRecords = current.companies[existingIndex]?.autoCorrectOldRecords ?? true;
  }
  const next = current.companies.slice();

  const duplicateGroup = next.find(
    (item, index) => item.groupId === company.groupId && index !== existingIndex,
  );
  if (duplicateGroup) throw new Error('That WhatsApp group is already configured.');

  const duplicateSlug = next.find(
    (item, index) => item.slug === company.slug && index !== existingIndex,
  );
  if (duplicateSlug) throw new Error('Company slug must be unique.');

  guardTemplateChange(scope.accountId,current.companies[existingIndex],company);
  if (existingIndex >= 0) next[existingIndex] = company;
  else next.push(company);

  writeCompanies(next, scope.configFile);
  return getAccountantConfigSnapshot(scope.accountId);
}

export function deleteAccountantCompany(groupId: unknown, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): AccountantConfigSnapshot {
  const scope = accountantScope(accountId);
  const normalizedGroupId = requiredString(groupId, 'Group');
  const current = readAccountantCompanies(scope.configFile);
  assertEditable(current.errors);
  guardTemplateChange(scope.accountId,current.companies.find(company=>company.groupId===normalizedGroupId));
  const next = current.companies.filter((company) => company.groupId !== normalizedGroupId);
  if (next.length === current.companies.length) throw new Error('Company configuration was not found.');
  writeCompanies(next, scope.configFile);
  return getAccountantConfigSnapshot(scope.accountId);
}

export function readAccountantCompanies(configFile: string): ReadResult {
  let text: string;
  try {
    text = fs.readFileSync(configFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { exists: false, companies: [], errors: [] };
    }
    return { exists: false, companies: [], errors: [`Could not read configuration: ${errorMessage(error)}`] };
  }

  let rows: string[][];
  try {
    rows = parseCsv(text).filter((row) => row.some((cell) => cell.trim()));
  } catch (error) {
    return { exists: true, companies: [], errors: [`Invalid CSV: ${errorMessage(error)}`] };
  }
  if (rows.length === 0) return { exists: true, companies: [], errors: [] };

  const headers = rows[0].map((header) => header.replace(/^\uFEFF/, '').trim());
  const missing = REQUIRED_HEADERS.filter((header) => !headers.includes(header));
  if (missing.length) {
    return { exists: true, companies: [], errors: [`Missing columns: ${missing.join(', ')}`] };
  }

  const companies: AccountantCompany[] = [];
  const errors: string[] = [];
  rows.slice(1).forEach((row, index) => {
    const rowNumber = index + 2;
    if (row.length !== headers.length) {
      errors.push(`Row ${rowNumber} has ${row.length} columns; expected ${headers.length}.`);
      return;
    }
    const values = Object.fromEntries(headers.map((header, column) => [header, row[column]]));
    try {
      companies.push(normalizeCompany({
        groupId: values.group_id,
        slug: values.company_slug,
        companyName: values.company_name,
        language: values.language,
        employeePhones: String(values.employees || '').split(';'),
        reminderCron: values.reminder_cron,
        reminderPrompt: values.reminder_prompt,
        respondToMentions: values.respond_to_mentions,
        autoCorrectOldRecords: values.auto_correct_old_records,
        reportTemplateUrl: values.report_template_url,
        accountCodesUrl: values.account_codes_url,
        provider: values.provider,
        currency: values.currency,
      }));
    } catch (error) {
      errors.push(`Row ${rowNumber}: ${errorMessage(error)}`);
    }
  });

  const groupIds = new Set<string>();
  const slugs = new Set<string>();
  for (const company of companies) {
    if (groupIds.has(company.groupId)) errors.push(`Duplicate group: ${company.groupId}`);
    if (slugs.has(company.slug)) errors.push(`Duplicate company slug: ${company.slug}`);
    groupIds.add(company.groupId);
    slugs.add(company.slug);
  }

  return { exists: true, companies, errors };
}

/** The same validation a save applies, so a plan can be checked without writing. */
export function validateAccountantCompany(input: AccountantCompanyInput): AccountantCompany {
  return normalizeCompany(input);
}

function normalizeCompany(input: AccountantCompanyInput): AccountantCompany {
  const groupId = requiredString(input.groupId, 'Group');
  if (!groupId.endsWith('@g.us')) throw new Error('Group ID must end with @g.us.');

  const slug = requiredString(input.slug, 'Company slug').toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error('Company slug can contain lowercase letters, numbers, and hyphens only.');
  }

  const companyName = requiredString(input.companyName, 'Company name');
  const language = requiredString(input.language, 'Reply language').toLowerCase();
  if (!/^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$/.test(language)) {
    throw new Error('Reply language must be a language code such as en or vi.');
  }

  const rawPhones = Array.isArray(input.employeePhones)
    ? input.employeePhones
    : String(input.employeePhones || '').split(/[;\n]/);
  const employeePhones: string[] = [];
  for (const rawPhone of rawPhones) {
    if (!String(rawPhone || '').trim()) continue;
    const phone = normalizePhone(rawPhone);
    if (!/^\d{5,15}$/.test(phone)) throw new Error(`Invalid employee phone: ${String(rawPhone).trim()}`);
    if (!employeePhones.includes(phone)) employeePhones.push(phone);
  }

  const reminderCron = requiredString(input.reminderCron, 'Reminder schedule');
  if (!validateCronExpression(reminderCron).ok) {
    throw new Error('Invalid reminder date, time or cron expression.');
  }

  const currency = normalizeCurrency(input.currency);
  if (currency === null) throw new Error('Currency must be an ISO 4217 code such as CHF or VND.');

  const reportTemplateUrl = optionalSpreadsheetUrl(input.reportTemplateUrl);
  const accountCodes = optionalString(input.accountCodesUrl);
  if (accountCodes.startsWith('local:')) throw new Error('Account code sheet must be a Google Sheets URL.');
  const accountCodesUrl = optionalSpreadsheetUrl(accountCodes);
  if (accountCodesUrl && !reportTemplateUrl) throw new Error('An account code sheet needs an accounting template.');

  return {
    groupId,
    slug,
    companyName,
    language,
    employeePhones,
    reminderCron,
    reminderPrompt: optionalString(input.reminderPrompt) || DEFAULT_REMINDER_PROMPT,
    respondToMentions: booleanValue(input.respondToMentions, true),
    autoCorrectOldRecords: booleanValue(input.autoCorrectOldRecords, true),
    reportTemplateUrl,
    accountCodesUrl,
    provider: isWhatsAppAgentProvider(input.provider) ? input.provider : '',
    currency,
  };
}

function writeCompanies(companies: AccountantCompany[], configFile: string) {
  fs.mkdirSync(path.dirname(configFile), { recursive: true, mode: 0o700 });
  const rows = [
    HEADERS as readonly string[],
    ...companies.map((company) => [
      company.groupId,
      company.slug,
      company.companyName,
      company.language,
      company.employeePhones.join(';'),
      company.reminderCron,
      company.reminderPrompt,
      String(company.respondToMentions),
      company.reportTemplateUrl,
      company.provider,
      company.currency,
      company.accountCodesUrl,
      String(company.autoCorrectOldRecords),
    ]),
  ];
  const contents = `${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n')}\n`;
  const tempFile = `${configFile}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempFile, contents, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempFile, configFile);
    try { fs.chmodSync(configFile, 0o600); } catch { /* best effort on Windows */ }
  } catch (error) {
    try { fs.unlinkSync(tempFile); } catch { /* already absent */ }
    throw error;
  }
}

function readObservedGroups(companies: AccountantCompany[], eventLogFile: string): ObservedWhatsAppGroup[] {
  const observed = new Map<string, {
    name: string;
    members: ObservedWhatsAppMember[];
    lastSeen: string | null;
  }>();
  let text = '';
  try {
    const stat = fs.statSync(eventLogFile);
    const start = Math.max(0, stat.size - MAX_EVENT_LOG_BYTES);
    const fd = fs.openSync(eventLogFile, 'r');
    try {
      const buffer = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      text = buffer.toString('utf8');
      if (start > 0) text = text.slice(Math.max(0, text.indexOf('\n') + 1));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    text = '';
  }

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      // Logging out of WhatsApp starts a new account: its groups are not the old ones.
      if (event.event === 'account_reset') { observed.clear(); continue; }
      const groupId = typeof event.groupId === 'string' ? event.groupId : '';
      if (!groupId.endsWith('@g.us')) continue;
      const previous = observed.get(groupId);
      const name = optionalString(event.groupName) || optionalString(event.name) || previous?.name || '';
      const members = observedMembers(event.members) ?? previous?.members ?? [];
      const lastSeen = optionalString(event.ts) || previous?.lastSeen || null;
      observed.set(groupId, { name, members, lastSeen });
    } catch {
      // Ignore non-JSON console output and incomplete log lines.
    }
  }

  const byGroup = new Map(companies.map((company) => [company.groupId, company]));
  for (const company of companies) {
    if (!observed.has(company.groupId)) {
      observed.set(company.groupId, { name: company.companyName, members: [], lastSeen: null });
    }
  }

  return [...observed.entries()]
    .map(([groupId, group]) => ({
      groupId,
      name: group.name || byGroup.get(groupId)?.companyName || 'WhatsApp group',
      members: group.members,
      lastSeen: group.lastSeen,
      configured: byGroup.has(groupId),
      companySlug: byGroup.get(groupId)?.slug || null,
    }))
    .sort((left, right) => {
      if (left.configured !== right.configured) return left.configured ? -1 : 1;
      return String(right.lastSeen || '').localeCompare(String(left.lastSeen || ''));
    });
}

function observedMembers(value: unknown): ObservedWhatsAppMember[] | null {
  if (!Array.isArray(value)) return null;
  const members = new Map<string, ObservedWhatsAppMember>();
  for (const rawMember of value) {
    if (!rawMember || typeof rawMember !== 'object') continue;
    const member = rawMember as Record<string, unknown>;
    const phone = normalizePhone(member.phone);
    if (!/^\d{5,15}$/.test(phone)) continue;
    const name = optionalString(member.name) || phone;
    members.set(phone, { phone, name });
  }
  return [...members.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error('Unterminated quoted field.');
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function escapeCsvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function normalizePhone(value: unknown): string {
  return String(value || '').replace(/@c\.us$/i, '').replace(/\D/g, '');
}

function requiredString(value: unknown, label: string): string {
  const text = optionalString(value);
  if (!text) throw new Error(`${label} is required.`);
  return text;
}

function optionalString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function optionalSpreadsheetUrl(value: unknown): string {
  const raw = optionalString(value);
  if (!raw) return '';
  if (/^local:[a-f0-9]{64}$/.test(raw)) return raw;
  const spreadsheetId = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1]
    || (/^[a-zA-Z0-9_-]{20,}$/.test(raw) ? raw : '');
  if (!spreadsheetId) throw new Error('Report format link must be a Google Sheets URL.');
  const suppliedTab = raw.match(/(?:[?&#])gid=(\d+)(?:[&#]|$)/)?.[1];
  const tabId = suppliedTab === undefined ? null : Number(suppliedTab);
  if (tabId !== null && (!Number.isSafeInteger(tabId) || tabId > 2_147_483_647)) {
    throw new Error('Report format link identifies an invalid sheet tab.');
  }
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${tabId === null ? '' : `#gid=${tabId}`}`;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  const text = optionalString(value).toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'off'].includes(text)) return false;
  return fallback;
}

function assertEditable(errors: string[]) {
  if (errors.length) throw new Error(`Existing configuration is invalid: ${errors[0]}`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
