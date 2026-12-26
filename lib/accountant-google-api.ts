import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CORTEX_DATA_DIR } from './paths';
import { initializeGoogleCloudCredentialVault } from '../scripts/google-cloud-mcp/credential-vault.mjs';
import { exchangeRefresh, readAdc, readClient } from '../scripts/google-cloud-mcp/credentials.mjs';
import { googleCloudPaths, readJson } from '../scripts/google-cloud-mcp/paths.mjs';

const paths = () => googleCloudPaths(path.join(CORTEX_DATA_DIR, 'google-cloud'));
const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SHEETS = 'https://sheets.googleapis.com/v4';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const MAX_GOOGLE_JSON_BYTES = 8 * 1024 * 1024;
export const GOOGLE_DRIVE_FOLDER = 'application/vnd.google-apps.folder';
export const GOOGLE_DRIVE_SHEET = 'application/vnd.google-apps.spreadsheet';
export const LOCAL_ACCOUNTANT_GOOGLE_CONNECTION = 'cortex-google';

type ScopeNeed = 'drive' | 'sheets' | 'both';

export class AccountantGoogleError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

function grant(need: ScopeNeed) {
  const local = paths();
  const client = readClient(local);
  const adc = readAdc(local);
  const data = readJson(local.meta) as { clientId?: string; email?: string; scopes?: unknown } | null;
  if (!adc || !client || client.clientId !== adc.client_id || data?.clientId !== adc.client_id || !data?.email) {
    throw new AccountantGoogleError('Connect Google in Cortex Settings before syncing.');
  }
  const scopes = Array.isArray(data.scopes) ? data.scopes : [];
  const hasDrive = scopes.includes(DRIVE_SCOPE) || scopes.includes(DRIVE_FULL_SCOPE);
  if ((need !== 'sheets' && !hasDrive) || (need !== 'drive' && !scopes.includes(SHEETS_SCOPE))) {
    throw new AccountantGoogleError('Allow Google Drive and Sheets in Cortex Settings before syncing.');
  }
  const stamp = createHash('sha256').update(JSON.stringify([adc.client_id, adc.client_secret, adc.refresh_token])).digest('hex');
  const accountKey = createHash('sha256').update(data.email.toLowerCase()).digest('hex');
  return { local, stamp, accountKey };
}

async function boundedJson<T>(response: Response): Promise<T> {
  if (!response.body) throw new AccountantGoogleError('Google returned an incomplete response.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let count = 0;
  let result = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      count += part.value.byteLength;
      if (count > MAX_GOOGLE_JSON_BYTES) {
        await reader.cancel();
        throw new AccountantGoogleError('The Google response exceeded the data limit.');
      }
      result += decoder.decode(part.value, { stream: true });
    }
    result += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try { return JSON.parse(result) as T; } catch {
    throw new AccountantGoogleError('Google returned an invalid response.');
  }
}

export async function openAccountantGoogle(need: ScopeNeed = 'both', fetchImpl = fetch) {
  if (!await initializeGoogleCloudCredentialVault()) {
    throw new AccountantGoogleError('Google connection is unavailable. Open Cortex Settings and try again.');
  }
  const initial = grant(need);
  const refreshed = await exchangeRefresh(initial.local, fetchImpl);
  if (!refreshed.ok || !refreshed.token) {
    throw new AccountantGoogleError(refreshed.error === 'reauthorization_required' || refreshed.error === 'client_rejected'
      ? 'Reconnect Google in Cortex Settings before syncing.'
      : 'Could not reach your Google account. Try syncing again.');
  }
  if (grant(need).stamp !== initial.stamp) throw new AccountantGoogleError('Your Google connection changed. Try syncing again.');

  async function request<T>(origin: string, route: string, init: RequestInit = {}): Promise<T> {
    if (grant(need).stamp !== initial.stamp) throw new AccountantGoogleError('Your Google connection changed. Try syncing again.');
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${refreshed.token}`);
    let response: Response;
    try {
      response = await fetchImpl(origin + route, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(25_000) });
    } catch {
      throw new AccountantGoogleError('Could not reach Google. Try syncing again.');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new AccountantGoogleError(
        response.status === 401 ? 'Reconnect Google in Cortex Settings before syncing.'
          : response.status === 403 || response.status === 404 ? 'Your Google connection cannot access this file or sheet.'
          : response.status === 429 ? 'Google is rate limiting requests. Try syncing again later.'
          : `Google could not complete the request (HTTP ${response.status}). Check the file or sheet and try again.`,
        response.status,
      );
    }
    return boundedJson<T>(response);
  }

  return {
    accountKey: initial.accountKey,
    drive: <T>(route: string, init?: RequestInit) => request<T>(DRIVE, route, init),
    driveUpload: <T>(route: string, init: RequestInit) => request<T>(DRIVE_UPLOAD, route, init),
    sheets: <T>(route: string, init?: RequestInit) => request<T>(SHEETS, route, init),
  };
}

export type AccountantGoogle = Awaited<ReturnType<typeof openAccountantGoogle>>;

export function jsonGoogle(method: 'POST' | 'PUT' | 'PATCH', body: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

export function sheetColumn(index: number): string {
  let value = index;
  let result = '';
  while (value > 0) {
    value--;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

export function sheetRange(name: string, range: string): string {
  return `'${name.replace(/'/g, "''")}'!${range}`;
}

export function spreadsheetPath(id: string): string {
  return `/spreadsheets/${encodeURIComponent(id)}`;
}

export interface AccountantSheet {
  sheetId: number;
  title: string;
  gridProperties?: { rowCount: number; columnCount: number };
  sheetType?: string;
}

export async function sheetTabs(google: AccountantGoogle, id: string): Promise<AccountantSheet[]> {
  const query = new URLSearchParams({ fields: 'spreadsheetId,sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))' });
  const body = await google.sheets<{ spreadsheetId: string; sheets?: Array<{ properties: AccountantSheet }> }>(`${spreadsheetPath(id)}?${query}`);
  if (body.spreadsheetId !== id || !Array.isArray(body.sheets)) throw new AccountantGoogleError('Could not verify the Google spreadsheet.');
  return body.sheets.map(tab => tab.properties).filter(tab => tab?.gridProperties && Number.isInteger(tab.sheetId));
}

export async function sheetValues(google: AccountantGoogle, id: string, range: string, render: 'UNFORMATTED_VALUE' | 'FORMULA' = 'UNFORMATTED_VALUE'): Promise<unknown[][]> {
  const route = `${spreadsheetPath(id)}/values/${encodeURIComponent(range)}?valueRenderOption=${render}`;
  const body = await google.sheets<{ values?: unknown[][] }>(route);
  return body.values ?? [];
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  webViewLink?: string;
  appProperties?: Record<string, string>;
}

export const DRIVE_FIELDS = 'id,name,mimeType,parents,webViewLink,appProperties';

export function driveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function accountantDriveKey(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export async function findDriveFile(google: AccountantGoogle, options: { key?: string; name?: string; mimeType: string; parent?: string }): Promise<DriveFile | undefined> {
  const filters = ['trashed = false', `mimeType = '${driveQueryValue(options.mimeType)}'`];
  if (options.parent) filters.push(`'${driveQueryValue(options.parent)}' in parents`);
  if (options.key) filters.push(`appProperties has { key='cortexAccountant' and value='${driveQueryValue(options.key)}' }`);
  if (options.name !== undefined) filters.push(`name = '${driveQueryValue(options.name)}'`);
  const query = new URLSearchParams({ q: filters.join(' and '), pageSize: '20', orderBy: 'createdTime desc', fields: `files(${DRIVE_FIELDS})` });
  const result = await google.drive<{ files?: DriveFile[] }>(`/files?${query}`);
  return result.files?.find(file => file.id && file.mimeType === options.mimeType
    && (options.name === undefined || options.name === file.name)
    && (!options.parent || options.parent === 'root' || file.parents?.includes(options.parent))
    && (!options.key || file.appProperties?.cortexAccountant === options.key));
}

export async function createDriveFile(google: AccountantGoogle, input: { name: string; mimeType: string; parent?: string; key: string; id?: string }, bytes?: Uint8Array<ArrayBuffer>): Promise<DriveFile> {
  const metadata = {
    id: input.id,
    name: input.name,
    mimeType: input.mimeType,
    ...(input.parent ? { parents: [input.parent] } : {}),
    appProperties: { cortexAccountant: input.key },
  };
  const query = new URLSearchParams({ fields: DRIVE_FIELDS });
  if (!bytes) return google.drive<DriveFile>(`/files?${query}`, jsonGoogle('POST', metadata));
  query.set('uploadType', 'multipart');
  const boundary = `cortex-${randomUUID()}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`,
    bytes,
    `\r\n--${boundary}--\r\n`,
  ]);
  return google.driveUpload<DriveFile>(`/files?${query}`, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
}

// Next route modules and the startup worker can be bundled separately.
const shared = globalThis as typeof globalThis & { accountantSheets?: Map<string, Promise<unknown>> };
const reportSheetQueues = shared.accountantSheets ??= new Map();

export async function withAccountantSheetLock<T>(id: string, run: () => Promise<T>): Promise<T> {
  const prior = reportSheetQueues.get(id) ?? Promise.resolve();
  const current = prior.catch(() => {}).then(run);
  reportSheetQueues.set(id, current);
  try { return await current; } finally {
    if (reportSheetQueues.get(id) === current) reportSheetQueues.delete(id);
  }
}
