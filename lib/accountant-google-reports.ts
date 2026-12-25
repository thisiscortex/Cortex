import fs from 'fs';
import path from 'path';
import { getGoogleDriveConnectorState } from './accountant-google-sheets';
import { accountantScope } from './accountant-scope';
import type { AccountantCompany } from './accountant-config';
import { LEGACY_WHATSAPP_ACCOUNT_ID } from './messengers/whatsapp-accounts';
import {
  appendLedgerRowUsingLearnedFormat,
  learnReportFormat,
  REPORT_FIELDS,
  type LearnedReportFormat,
  type LedgerReportRow,
} from './accountant-report-template';
import {
  AccountantGoogleError, DRIVE_FIELDS, GOOGLE_DRIVE_SHEET, accountantDriveKey, createDriveFile,
  findDriveFile, jsonGoogle, openAccountantGoogle, sheetRange, sheetTabs, sheetValues, spreadsheetPath,
  withAccountantSheetLock, type DriveFile,
} from './accountant-google-api';

const HEADERS = [
  'recorded_at',
  'receipt_file',
  'receipt_url',
  'vendor',
  'description',
  'amount',
  'currency',
  'bill_date',
  'submitted_by',
  'status',
];
const MAX_REPORT_ROWS = 5_000;
const shared = globalThis as typeof globalThis & { accountantReports?: Map<string, Promise<unknown>> };
const reportQueues = shared.accountantReports ??= new Map();

type StoredReport = {
  spreadsheetId: string;
  spreadsheetUrl: string;
  sheetName: string;
  folderId?: string;
  templateUrl?: string;
  format?: LearnedReportFormat;
  rows: Record<string, { receiptUrl: string; syncedAt: string }>;
};

type ReportSyncOptions = {
  companyFolderId?: string;
};

type StoredReports = {
  version: 1;
  companies: Record<string, StoredReport>;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type LedgerReceipt = {
  recordedAt: string;
  receiptFile: string;
  vendor: string;
  description: string;
  amount: string;
  currency: string;
  billDate: string;
  submittedBy: string;
  status: string;
};

export type ReceiptReportSyncResult = {
  ok: boolean;
  cached: boolean;
  appended: boolean;
  error: string | null;
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
};

export type CompanyReportStatus = {
  companySlug: string;
  spreadsheetUrl: string;
  sheetName: string;
  syncedReceipts: number;
  templateUrl: string | null;
  learnedColumns: string[];
  learnedRules: string[];
};

export function reportedReceipts(accountId: string) {
  const { companies } = readStoredReports(accountId);
  return (company: AccountantCompany, file: string, url: string) => {
    const report = companies[company.slug];
    return !!report && (!company.reportTemplateUrl || report.templateUrl === company.reportTemplateUrl)
      && report.rows[file]?.receiptUrl === url;
  };
}

export function getCompanyReportStatuses(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): CompanyReportStatus[] {
  const stored = readStoredReports(accountId);
  return Object.entries(stored.companies).map(([companySlug, report]) => ({
    companySlug,
    spreadsheetUrl: report.spreadsheetUrl,
    sheetName: report.sheetName,
    syncedReceipts: Object.keys(report.rows).length,
    templateUrl: report.templateUrl || null,
    learnedColumns: report.format?.columns
      .filter((column) => column.field)
      .map((column) => `${column.header} -> ${column.field}`) || [],
    learnedRules: report.format?.rules || [],
  }));
}

export async function configureCompanyReportTemplate(company: AccountantCompany, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): Promise<void> {
  return withReportState(accountId, () => configureTemplate(company, accountId));
}

async function configureTemplate(company: AccountantCompany, accountId: string): Promise<void> {
  if (!company.reportTemplateUrl) return;
  const connector = await getGoogleDriveConnectorState(true);
  if (!connector.connected) {
    throw new Error(connector.error || 'Connect Google Drive before learning a report format.');
  }
  const stored = readStoredReports(accountId);
  const existing = stored.companies[company.slug];
  if (existing?.templateUrl === company.reportTemplateUrl && existing.format) return;
  const format = await learnReportFormat(company.reportTemplateUrl);
  stored.companies[company.slug] = reportFromLearnedFormat(format);
  stored.lastError = null;
  writeStoredReports(stored, accountId);
}

export async function syncReceiptToCompanyReport(
  company: AccountantCompany,
  receiptFile: string,
  receiptUrl: string,
  options: ReportSyncOptions = {},
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<ReceiptReportSyncResult> {
  return withReportState(accountId, () => syncOneReceiptToCompanyReport(company, receiptFile, receiptUrl, options, accountId));
}

function withReportState<T>(accountId: string, run: () => Promise<T>): Promise<T> {
  const current = (reportQueues.get(accountId) ?? Promise.resolve()).catch(() => {}).then(run);
  reportQueues.set(accountId, current);
  return current;
}

async function syncOneReceiptToCompanyReport(
  company: AccountantCompany,
  receiptFile: string,
  receiptUrl: string,
  options: ReportSyncOptions,
  accountId: string,
): Promise<ReceiptReportSyncResult> {
  const normalizedReceiptFile = normalizeReceiptFile(receiptFile);
  const ledgerReceipt = findLedgerReceipt(company.slug, normalizedReceiptFile, accountId);
  const stored = readStoredReports(accountId);
  stored.lastAttemptAt = new Date().toISOString();
  stored.lastError = null;
  writeStoredReports(stored, accountId);

  const connector = await getGoogleDriveConnectorState(true);
  if (!connector.connected) {
    stored.lastError = connector.error || 'Connect Google Drive in Cortex before syncing receipt reports.';
    writeStoredReports(stored, accountId);
    return reportFailure(stored.lastError);
  }

  try {
    let report = stored.companies[company.slug];
    if (company.reportTemplateUrl && (!report || report.templateUrl !== company.reportTemplateUrl || !report.format)) {
      const format = await learnReportFormat(company.reportTemplateUrl);
      report = reportFromLearnedFormat(format);
      stored.companies[company.slug] = report;
      writeStoredReports(stored, accountId);
    } else if (!report) {
      report = await ensureCompanyReport(company, options.companyFolderId, accountId);
      stored.companies[company.slug] = report;
      writeStoredReports(stored, accountId);
    }

    if (!report.templateUrl && options.companyFolderId && report.folderId !== options.companyFolderId) {
      if (await placeReportInCompanyFolder(report.spreadsheetId, options.companyFolderId)) {
        report.folderId = options.companyFolderId;
        writeStoredReports(stored, accountId);
      }
    }

    if (report.rows[normalizedReceiptFile]?.receiptUrl === receiptUrl) {
      return {
        ok: true,
        cached: true,
        appended: false,
        error: null,
        spreadsheetId: report.spreadsheetId,
        spreadsheetUrl: report.spreadsheetUrl,
      };
    }

    const appended = report.format
      ? await appendLedgerRowUsingLearnedFormat(report.format, reportTemplateRow(ledgerReceipt, receiptUrl))
      : await appendReceiptRow(report, reportRow(ledgerReceipt, receiptUrl));
    report.rows[normalizedReceiptFile] = { receiptUrl, syncedAt: new Date().toISOString() };
    stored.lastSyncedAt = new Date().toISOString();
    stored.lastError = null;
    writeStoredReports(stored, accountId);
    return {
      ok: true,
      cached: !appended.appended,
      appended: appended.appended,
      error: null,
      spreadsheetId: report.spreadsheetId,
      spreadsheetUrl: report.spreadsheetUrl,
    };
  } catch (error) {
    stored.lastError = friendlyError(error);
    writeStoredReports(stored, accountId);
    return reportFailure(stored.lastError);
  }
}

async function ensureCompanyReport(company: AccountantCompany, parent: string | undefined, accountId: string): Promise<StoredReport> {
  const google = await openAccountantGoogle();
  const title = reportTitle(company.companyName);
  const key = accountantDriveKey('report', accountId, company.slug);
  const mimeType = GOOGLE_DRIVE_SHEET;
  const found = await findDriveFile(google, { key, mimeType });
  const file = found ?? await createDriveFile(google, { name: title, mimeType, parent, key });
  if (!file.id || file.mimeType !== mimeType || file.appProperties?.cortexAccountant !== key) {
    throw new Error('Google Drive did not confirm the company report.');
  }
  return withAccountantSheetLock(file.id, async () => {
    const [tab, extra] = await sheetTabs(google, file.id);
    if (!tab?.gridProperties || extra || tab.gridProperties.columnCount < HEADERS.length) {
      throw new Error('The company report does not have the expected sheet layout.');
    }
    const range = sheetRange(tab.title, 'A1:J2');
    const existing = await sheetValues(google, file.id, range);
    if (!existing.length) {
      await google.sheets(
        `${spreadsheetPath(file.id)}/values/${encodeURIComponent(sheetRange(tab.title, 'A1:J1'))}?valueInputOption=RAW`,
        jsonGoogle('PUT', { values: [HEADERS], majorDimension: 'ROWS' }),
      );
    }
    const [header = []] = existing.length
      ? existing : await sheetValues(google, file.id, sheetRange(tab.title, 'A1:J1'));
    if (!HEADERS.every((value, index) => header[index] === value)) {
      throw new Error('The company report no longer has the expected header.');
    }
    return {
      spreadsheetId: file.id,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(file.id)}/edit`,
      sheetName: tab.title,
      folderId: parent && file.parents?.includes(parent) ? parent : undefined,
      rows: {},
    };
  });
}

async function appendReceiptRow(report: StoredReport, values: string[]): Promise<{ appended: boolean }> {
  return withAccountantSheetLock(report.spreadsheetId, async () => {
    const google = await openAccountantGoogle('sheets');
    const tab = (await sheetTabs(google, report.spreadsheetId)).find(item => item.title === report.sheetName);
    if (!tab?.gridProperties || tab.gridProperties.columnCount < HEADERS.length) throw new Error('The company report tab is unavailable.');
    const rowCount = tab.gridProperties.rowCount;
    const range = sheetRange(report.sheetName, `A1:J${Math.min(rowCount, MAX_REPORT_ROWS)}`);
    const existing = await sheetValues(google, report.spreadsheetId, range);
    if (!HEADERS.every((header, index) => existing[0]?.[index] === header)) {
      throw new Error('The company report no longer has the expected header.');
    }
    if (existing.slice(1).some(row => row[1] === values[1] || row[2] === values[2])) return { appended: false };
    if (existing.length >= MAX_REPORT_ROWS) throw new Error('The company report exceeded the row limit for duplicate checks.');
    const index = existing.length;
    await google.sheets(`${spreadsheetPath(report.spreadsheetId)}:batchUpdate`, jsonGoogle('POST', {
      requests: [
        ...(index >= rowCount ? [{ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: index + 1 - rowCount } }] : []),
        { updateCells: {
          start: { sheetId: tab.sheetId, rowIndex: index, columnIndex: 0 },
          rows: [{ values: values.map(stringValue => ({ userEnteredValue: { stringValue } })) }],
          fields: 'userEnteredValue',
        } },
      ],
    }));
    const [verified] = await sheetValues(google, report.spreadsheetId, sheetRange(report.sheetName, `A${index + 1}:J${index + 1}`));
    if (values.some((value, column) => value !== (verified?.[column] ?? ''))) {
      throw new Error('Google Sheets did not confirm the receipt row.');
    }
    return { appended: true };
  });
}

async function placeReportInCompanyFolder(spreadsheetId: string, companyFolderId: string): Promise<boolean> {
  const google = await openAccountantGoogle('drive');
  const filePath = `/files/${encodeURIComponent(spreadsheetId)}`;
  const metadataPath = `${filePath}?fields=${encodeURIComponent(DRIVE_FIELDS)}`;
  let current: DriveFile;
  try {
    current = await google.drive<DriveFile>(metadataPath);
  } catch (error) {
    // A report previously created by the Codex connector can still be edited
    // through Sheets but is not owned by the new per-file Drive grant.
    if (error instanceof AccountantGoogleError && [403, 404].includes(error.status ?? 0)) return false;
    throw error;
  }
  if (current.id !== spreadsheetId || current.mimeType !== GOOGLE_DRIVE_SHEET) throw new Error('Google Drive could not verify the company report.');
  if (current.parents?.includes(companyFolderId)) return true;
  const query = new URLSearchParams({ addParents: companyFolderId, fields: 'id,parents' });
  if (current.parents?.length) query.set('removeParents', current.parents.join(','));
  await google.drive(`${filePath}?${query}`, jsonGoogle('PATCH', {}));
  const verified = await google.drive<DriveFile>(metadataPath);
  if (verified.id !== spreadsheetId || !verified.parents?.includes(companyFolderId)) {
    throw new Error('Google Drive could not verify the report folder.');
  }
  return true;
}

function findLedgerReceipt(companySlug: string, receiptFile: string, accountId: string): LedgerReceipt {
  const ledgerPath = path.join(companyWorkspace(companySlug, accountId), 'ledger.csv');
  let rows: string[][];
  try {
    rows = parseCsv(fs.readFileSync(ledgerPath, 'utf8'));
  } catch {
    throw new Error('The local accountant ledger is unavailable for this receipt.');
  }
  const headers = rows.shift()?.map((value) => value.trim()) || [];
  const fileIndex = headers.indexOf('receipt_file');
  const row = rows.find((values) => values[fileIndex] === receiptFile);
  if (!row) throw new Error('No accountant ledger row was found for this receipt.');
  const read = (name: string) => row[headers.indexOf(name)] || '';
  return {
    recordedAt: read('recorded_at'),
    receiptFile,
    vendor: read('vendor'),
    description: read('description'),
    amount: read('amount'),
    currency: read('currency'),
    billDate: read('bill_date'),
    submittedBy: read('submitted_by'),
    status: read('status'),
  };
}

function reportRow(receipt: LedgerReceipt, receiptUrl: string): string[] {
  return [
    receipt.recordedAt,
    receipt.receiptFile,
    receiptUrl,
    receipt.vendor,
    receipt.description,
    receipt.amount,
    receipt.currency,
    receipt.billDate,
    receipt.submittedBy,
    receipt.status,
  ];
}

function reportTemplateRow(receipt: LedgerReceipt, receiptUrl: string): LedgerReportRow {
  return {
    recordedAt: receipt.recordedAt,
    receiptFile: receipt.receiptFile,
    receiptUrl,
    vendor: receipt.vendor,
    description: receipt.description,
    amount: receipt.amount,
    currency: receipt.currency,
    billDate: receipt.billDate,
    submittedBy: receipt.submittedBy,
    status: receipt.status,
  };
}

function readStoredReports(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): StoredReports {
  const file = accountantScope(accountId).googleReportsFile;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoredReports>;
    if (parsed.version !== 1 || !parsed.companies || typeof parsed.companies !== 'object') throw new Error('invalid');
    return {
      version: 1,
      companies: validReports(parsed.companies),
      lastAttemptAt: nullable(parsed.lastAttemptAt),
      lastSyncedAt: nullable(parsed.lastSyncedAt),
      lastError: nullable(parsed.lastError),
    };
  } catch {
    return { version: 1, companies: {}, lastAttemptAt: null, lastSyncedAt: null, lastError: null };
  }
}

function writeStoredReports(config: StoredReports, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): void {
  const file = accountantScope(accountId).googleReportsFile;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* already absent */ }
    throw error;
  }
}

function validReports(value: unknown): Record<string, StoredReport> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).flatMap(([slug, report]) => {
    if (!report || typeof report !== 'object') return [];
    const item = report as StoredReport;
    if (typeof item.spreadsheetId !== 'string' || typeof item.spreadsheetUrl !== 'string' || typeof item.sheetName !== 'string') return [];
    const rows = item.rows && typeof item.rows === 'object' ? item.rows : {};
    const folderId = typeof item.folderId === 'string' && item.folderId ? item.folderId : undefined;
    const templateUrl = typeof item.templateUrl === 'string' && item.templateUrl ? item.templateUrl : undefined;
    const format = validLearnedFormat(item.format);
    return [[slug, {
      spreadsheetId: item.spreadsheetId,
      spreadsheetUrl: item.spreadsheetUrl,
      sheetName: item.sheetName,
      folderId,
      templateUrl,
      format,
      rows,
    }]];
  }));
}

function reportFromLearnedFormat(format: LearnedReportFormat): StoredReport {
  return {
    spreadsheetId: format.spreadsheetId,
    spreadsheetUrl: format.spreadsheetUrl,
    sheetName: format.sheetName,
    templateUrl: format.templateUrl,
    format,
    rows: {},
  };
}

function validLearnedFormat(value: unknown): LearnedReportFormat | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Partial<LearnedReportFormat>;
  if (typeof item.templateUrl !== 'string' || typeof item.spreadsheetId !== 'string'
    || typeof item.spreadsheetUrl !== 'string' || typeof item.sheetName !== 'string'
    || !Number.isInteger(item.sheetId) || !Number.isInteger(item.headerRow)
    || !Number.isInteger(item.referenceRow) || !Number.isInteger(item.width)
    || (item.identifierField !== 'receipt_file' && item.identifierField !== 'receipt_url')
    || !Number.isInteger(item.identifierColumnIndex) || !Array.isArray(item.columns)
    || !Array.isArray(item.rules) || typeof item.learnedAt !== 'string') return undefined;
  const columns = item.columns.flatMap((column) => {
    if (!column || typeof column !== 'object' || !Number.isInteger(column.columnIndex)
      || typeof column.header !== 'string'
      || (column.field !== null && !REPORT_FIELDS.includes(column.field as typeof REPORT_FIELDS[number]))) return [];
    return [{ columnIndex: column.columnIndex, header: column.header, field: column.field }];
  });
  if (columns.length !== item.columns.length) return undefined;
  return {
    templateUrl: item.templateUrl,
    spreadsheetId: item.spreadsheetId,
    spreadsheetUrl: item.spreadsheetUrl,
    sheetName: item.sheetName,
    sheetId: item.sheetId!,
    headerRow: item.headerRow!,
    referenceRow: item.referenceRow!,
    width: item.width!,
    identifierField: item.identifierField!,
    identifierColumnIndex: item.identifierColumnIndex!,
    columns,
    rules: item.rules.filter((rule): rule is string => typeof rule === 'string'),
    learnedAt: item.learnedAt,
  };
}

function reportTitle(companyName: string): string {
  return String(companyName || 'Company').trim().slice(0, 72) + ' - Accountant Report';
}

function normalizeReceiptFile(value: string): string {
  const normalized = String(value || '').trim().replace(/\\/g, '/');
  if (!/^receipts\/recorded\/[^/]+$/.test(normalized)) throw new Error('Receipt must be a recorded receipt file.');
  return normalized;
}

function companyWorkspace(companySlug: string, accountId: string): string {
  return path.join(accountantScope(accountId).companiesDir, companySlug);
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
    if (character === '"' && field.length === 0) quoted = true;
    else if (character === ',') {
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
  if (quoted) throw new Error('Unterminated CSV field.');
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function nullable(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function reportFailure(error: string | null): ReceiptReportSyncResult {
  return { ok: false, cached: false, appended: false, error, spreadsheetId: null, spreadsheetUrl: null };
}

function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/timed out|ETIMEDOUT/i.test(raw)) return 'Google receipt report sync timed out. Try syncing again.';
  return raw.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]').slice(0, 320);
}
