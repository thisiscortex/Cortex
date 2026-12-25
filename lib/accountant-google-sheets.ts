import { assertSeparate } from './accountant-template/guard';
import fs from 'fs';
import path from 'path';
import { accountantScope } from './accountant-scope';
import type { AccountantCompany } from './accountant-config';
import { LEGACY_WHATSAPP_ACCOUNT_ID } from './messengers/whatsapp-accounts';
import {
  LOCAL_ACCOUNTANT_GOOGLE_CONNECTION, jsonGoogle, openAccountantGoogle, sheetColumn,
  sheetRange, sheetTabs, sheetValues, spreadsheetPath, withAccountantSheetLock,
} from './accountant-google-api';

const DEFAULT_SHEET_NAME = 'Cortex Config';
const CONFIG_HEADERS = [
  'group_id',
  'company_slug',
  'company_name',
  'language',
  'employees',
  'reminder_cron',
  'reminder_prompt',
  'respond_to_mentions',
  'report_template_url',
];
const LEGACY_CONFIG_HEADERS = [CONFIG_HEADERS.slice(0, -1), CONFIG_HEADERS.slice(0, -2)];

type StoredGoogleSheetsConfig = {
  version: 2;
  spreadsheetId: string;
  spreadsheetUrl: string;
  sheetName: string;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

export type GoogleDriveConnectorState = {
  connected: boolean;
  error: string | null;
};

export type GoogleSheetsSyncStatus = {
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

export type GoogleSheetsConnectionInput = {
  spreadsheetUrl?: unknown;
  sheetName?: unknown;
};

export async function getGoogleSheetsSyncStatus(
  knownConnector?: GoogleDriveConnectorState,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<GoogleSheetsSyncStatus> {
  const connector = knownConnector || await getGoogleDriveConnectorState();
  const stored = readStoredConfig(accountId);
  return stored ? publicStatus(stored, connector) : emptyStatus(connector);
}

export function saveGoogleSheetsConnection(input: GoogleSheetsConnectionInput, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): void {
  const current = readStoredConfig(accountId);
  const spreadsheetId = parseSpreadsheetId(input.spreadsheetUrl);
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  const sheetName = validateSheetName(input.sheetName);

  writeStoredConfig({
    version: 2,
    spreadsheetId,
    spreadsheetUrl,
    sheetName,
    lastAttemptAt: current?.lastAttemptAt || null,
    lastSyncedAt:
      current?.spreadsheetId === spreadsheetId && current.sheetName === sheetName
        ? current.lastSyncedAt
        : null,
    lastError: null,
  }, accountId);
}

export function disconnectGoogleSheets(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): void {
  const file = accountantScope(accountId).googleSheetsFile;
  try {
    fs.unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
}

export async function syncAccountantConfigToGoogleSheets(
  companies: AccountantCompany[],
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<GoogleSheetsSyncStatus> {
  const stored = readStoredConfig(accountId);
  if (!stored) return getGoogleSheetsSyncStatus(undefined, accountId);

  stored.lastAttemptAt = new Date().toISOString();
  stored.lastError = null;
  writeStoredConfig(stored, accountId);

  const connector = await getGoogleDriveConnectorState(true);
  if (!connector.connected) {
    stored.lastError = connector.error || 'Connect Google in Cortex Settings before syncing.';
    return finishConfigSync(stored, connector, accountId);
  }

  try {
    await withAccountantSheetLock(stored.spreadsheetId, async () => {
      const current = readStoredConfig(accountId);
      if (current?.spreadsheetId !== stored.spreadsheetId || current?.sheetName !== stored.sheetName) return;
      await writeAndVerifyConfig(stored, companies);
    });
    stored.lastSyncedAt = new Date().toISOString();
    stored.lastError = null;
  } catch (error) {
    stored.lastError = friendlyConnectorError(error);
  }
  return finishConfigSync(stored, connector, accountId);
}

function finishConfigSync(stored: StoredGoogleSheetsConfig, connector: GoogleDriveConnectorState, accountId: string): GoogleSheetsSyncStatus {
  const current = readStoredConfig(accountId);
  if (!current) return emptyStatus(connector);
  if (current.spreadsheetId !== stored.spreadsheetId || current.sheetName !== stored.sheetName
    || current.lastAttemptAt !== stored.lastAttemptAt) return publicStatus(current, connector);
  writeStoredConfig(stored, accountId);
  return publicStatus(stored, connector);
}

export async function getGoogleDriveConnectorState(_refresh = false): Promise<GoogleDriveConnectorState> {
  try {
    await openAccountantGoogle();
    return { connected: true, error: null };
  } catch (error) {
    return { connected: false, error: friendlyConnectorError(error) };
  }
}

async function writeAndVerifyConfig(config: StoredGoogleSheetsConfig, companies: AccountantCompany[]): Promise<void> {
  assertSeparate(config.spreadsheetId,companies);
  const google = await openAccountantGoogle('sheets');
  const values = companyRows(companies);
  if (values.length > 5_000) throw new Error('The Accountant configuration has too many rows to sync.');
  const width = CONFIG_HEADERS.length;
  const path = spreadsheetPath(config.spreadsheetId);
  const currentTabs = await sheetTabs(google, config.spreadsheetId);
  let tab = currentTabs.find(candidate => candidate.title === config.sheetName);
  if (!tab) {
    await google.sheets(`${path}:batchUpdate`, jsonGoogle('POST', {
      requests: [{ addSheet: { properties: { title: config.sheetName } } }],
    }));
    tab = (await sheetTabs(google, config.spreadsheetId)).find(candidate => candidate.title === config.sheetName);
  }
  if (!tab?.gridProperties) throw new Error('Could not open the dedicated Accountant configuration tab.');

  const sheetId = tab.sheetId;
  const rows = tab.gridProperties.rowCount;
  const columns = tab.gridProperties.columnCount;
  const readWidth = Math.min(width, columns);
  const firstRows = await sheetValues(google, config.spreadsheetId, sheetRange(config.sheetName, `A1:${sheetColumn(readWidth)}${Math.min(2, rows)}`));
  const first = firstRows[0] ?? [];
  const accepted = [CONFIG_HEADERS, ...LEGACY_CONFIG_HEADERS];
  const existingHeader = accepted.some(headers => headers.every((header, index) => first[index] === header)
    && first.slice(headers.length).every(value => value === undefined || value === null || value === ''));
  if (!existingHeader && firstRows.some(row => row.some(value => value !== undefined && value !== null && value !== ''))) {
    throw new Error('This tab does not have the Accountant configuration header. Choose a blank or compatible tab.');
  }

  await google.sheets(`${path}:batchUpdate`, jsonGoogle('POST', {
    requests: [
      ...(values.length > rows ? [{ appendDimension: { sheetId, dimension: 'ROWS', length: values.length - rows } }] : []),
      ...(width > columns ? [{ appendDimension: { sheetId, dimension: 'COLUMNS', length: width - columns } }] : []),
      // Using a bounded GridRange and userEnteredValue clears stale data below
      // the supplied rows without touching formats or any other columns.
      { updateCells: {
        range: { sheetId, startRowIndex: 0, endRowIndex: Math.max(rows, values.length), startColumnIndex: 0, endColumnIndex: width },
        rows: values.map(row => ({ values: row.map(stringValue => ({ userEnteredValue: { stringValue } })) })),
        fields: 'userEnteredValue',
      } },
      { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
      { repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: width },
        cell: { userEnteredFormat: { textFormat: { bold: true } } },
        fields: 'userEnteredFormat.textFormat.bold',
      } },
      { autoResizeDimensions: { dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: width } } },
    ],
  }));
  const written = await sheetValues(google, config.spreadsheetId, sheetRange(config.sheetName, `A1:${sheetColumn(width)}${values.length}`));
  if (values.some((row, index) => row.some((cell, column) => cell !== (written[index]?.[column] ?? '')))) {
    throw new Error('Google Sheets did not confirm the synced configuration.');
  }
}

function companyRows(companies: AccountantCompany[]): string[][] {
  return [
    CONFIG_HEADERS,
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
    ]),
  ];
}

function parseSpreadsheetId(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  const fromUrl = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1];
  const spreadsheetId = fromUrl || (/^[a-zA-Z0-9_-]{20,}$/.test(text) ? text : '');
  if (!spreadsheetId) throw new Error('Enter a valid Google Sheet URL.');
  return spreadsheetId;
}

function validateSheetName(value: unknown): string {
  const sheetName = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_SHEET_NAME;
  if (sheetName.length > 100 || /[\[\]:*?/\\]/.test(sheetName)) {
    throw new Error('Google Sheet tab name contains unsupported characters.');
  }
  return sheetName;
}

function readStoredConfig(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): StoredGoogleSheetsConfig | null {
  const file = accountantScope(accountId).googleSheetsFile;
  let parsed: any;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed?.spreadsheetId || !parsed?.sheetName) return null;

  const migrated: StoredGoogleSheetsConfig = {
    version: 2,
    spreadsheetId: String(parsed.spreadsheetId),
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${String(parsed.spreadsheetId)}/edit`,
    sheetName: String(parsed.sheetName),
    lastAttemptAt: nullableString(parsed.lastAttemptAt),
    lastSyncedAt: nullableString(parsed.lastSyncedAt),
    lastError: parsed.version === 2 ? nullableString(parsed.lastError) : null,
  };

  if (parsed.version !== 2 || parsed.credentials) writeStoredConfig(migrated, accountId);
  return migrated;
}

function writeStoredConfig(config: StoredGoogleSheetsConfig, accountId = LEGACY_WHATSAPP_ACCOUNT_ID) {
  const file = accountantScope(accountId).googleSheetsFile;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempFile, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempFile, file);
    try { fs.chmodSync(file, 0o600); } catch { /* best effort on Windows */ }
  } catch (error) {
    try { fs.unlinkSync(tempFile); } catch { /* already absent */ }
    throw error;
  }
}

function publicStatus(config: StoredGoogleSheetsConfig, connector: GoogleDriveConnectorState): GoogleSheetsSyncStatus {
  return {
    configured: true,
    spreadsheetId: config.spreadsheetId,
    spreadsheetUrl: config.spreadsheetUrl,
    sheetName: config.sheetName,
    connectorPluginId: LOCAL_ACCOUNTANT_GOOGLE_CONNECTION,
    connectorConnected: connector.connected,
    connectorError: connector.error,
    lastAttemptAt: config.lastAttemptAt,
    lastSyncedAt: config.lastSyncedAt,
    lastError: config.lastError,
  };
}

function emptyStatus(connector: GoogleDriveConnectorState): GoogleSheetsSyncStatus {
  return {
    configured: false,
    spreadsheetId: null,
    spreadsheetUrl: '',
    sheetName: DEFAULT_SHEET_NAME,
    connectorPluginId: LOCAL_ACCOUNTANT_GOOGLE_CONNECTION,
    connectorConnected: connector.connected,
    connectorError: connector.error,
    lastAttemptAt: null,
    lastSyncedAt: null,
    lastError: null,
  };
}

function friendlyConnectorError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'Could not sync the Accountant configuration.';
  return raw.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]').slice(0, 320);
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}
