import fs from 'fs';
import path from 'path';
import { getGoogleDriveConnectorState, type GoogleDriveConnectorState } from './accountant-google-sheets';
import { syncReceiptToCompanyReport, type ReceiptReportSyncResult } from './accountant-google-reports';
import { accountantScope } from './accountant-scope';
import type { AccountantCompany } from './accountant-config';
import { LEGACY_WHATSAPP_ACCOUNT_ID } from './messengers/whatsapp-accounts';
import {
  AccountantGoogleError, DRIVE_FIELDS, GOOGLE_DRIVE_FOLDER, accountantDriveKey, createDriveFile,
  findDriveFile, openAccountantGoogle, type AccountantGoogle, type DriveFile,
} from './accountant-google-api';

const ROOT_FOLDER_NAME = 'Cortex Accountant';
const MAX_RECEIPT_BYTES = 20 * 1024 * 1024;
const receiptSyncQueues = new Map<string, Promise<unknown>>();

type StoredFolder = {
  id: string;
  url: string;
  accountKey?: string;
};

type StoredUpload = {
  fileId: string;
  fileUrl: string;
  parentFolderId: string;
  size: number;
  modifiedAtMs: number;
  uploadedAt: string;
  accountKey?: string;
};

type StoredGoogleDriveConfig = {
  version: 1;
  rootFolderName: string;
  folders: Record<string, StoredFolder>;
  uploads: Record<string, StoredUpload>;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type ReceiptSyncRequest = {
  companySlug: string;
  receiptFile: string;
};

export type GoogleDriveReceiptStatus = {
  rootFolderName: string;
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  connectorConnected: boolean;
  connectorError: string | null;
  uploadedReceipts: number;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

export type ReceiptDriveSyncResult = {
  ok: boolean;
  cached: boolean;
  error: string | null;
  fileId: string | null;
  fileUrl: string | null;
  report?: ReceiptReportSyncResult;
};

export async function getGoogleDriveReceiptStatus(
  knownConnector?: GoogleDriveConnectorState,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<GoogleDriveReceiptStatus> {
  const stored = readStoredConfig(accountId);
  const connector = knownConnector || await getGoogleDriveConnectorState();
  const root = stored.folders.root;
  return {
    rootFolderName: stored.rootFolderName,
    rootFolderId: root?.id || null,
    rootFolderUrl: root?.url || null,
    connectorConnected: connector.connected,
    connectorError: connector.error,
    uploadedReceipts: Object.keys(stored.uploads).length,
    lastAttemptAt: stored.lastAttemptAt,
    lastSyncedAt: stored.lastSyncedAt,
    lastError: stored.lastError,
  };
}

export async function syncRecordedReceiptToGoogleDrive(
  companies: AccountantCompany[],
  request: ReceiptSyncRequest,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<ReceiptDriveSyncResult> {
  const current = (receiptSyncQueues.get(accountId) ?? Promise.resolve()).catch(() => {})
    .then(() => syncOneRecordedReceiptToGoogleDrive(companies, request, accountId));
  receiptSyncQueues.set(accountId, current);
  return current;
}

async function syncOneRecordedReceiptToGoogleDrive(
  companies: AccountantCompany[],
  request: ReceiptSyncRequest,
  accountId: string,
): Promise<ReceiptDriveSyncResult> {
  const companySlug = String(request.companySlug || '').trim();
  const receiptFile = normalizeRecordedReceiptPath(request.receiptFile);
  const company = companies.find((item) => item.slug === companySlug);
  if (!company) throw new Error('Accountant company was not found.');

  const absolutePath = resolveRecordedReceiptPath(company.slug, receiptFile, accountId);
  const stat = fs.statSync(absolutePath);
  if (!stat.isFile()) throw new Error('Recorded receipt is not a file.');

  const stored = readStoredConfig(accountId);
  const uploadKey = `${company.slug}:${receiptFile}`;
  const cached = stored.uploads[uploadKey];
  stored.lastAttemptAt = new Date().toISOString();
  stored.lastError = null;
  writeStoredConfig(stored, accountId);

  try {
    const google = await openAccountantGoogle('drive');
    // Legacy entries have no account marker. Preserve the original receipt
    // link to avoid reuploading it under a newly authorized OAuth client.
    if (cached && (!cached.accountKey || cached.accountKey === google.accountKey)
      && cached.size === stat.size && cached.modifiedAtMs === Math.floor(stat.mtimeMs)) {
      return attachReceiptReport(company, receiptFile, {
        ok: true, cached: true, error: null, fileId: cached.fileId, fileUrl: cached.fileUrl,
      }, google.accountKey, accountId);
    }
    if (stat.size > MAX_RECEIPT_BYTES) throw new Error('The receipt exceeds the 20 MB upload limit.');
    const date = receiptFolderDate(stat);
    const scope = accountantScope(accountId);
    const keys = receiptFolderKeys(accountId, company.slug, date);
    const folders = [
      { key: 'root', name: ROOT_FOLDER_NAME },
      { key: keys.account, name: scope.accountLabel },
      { key: keys.company, name: company.companyName },
      { key: keys.year, name: date.year },
      { key: keys.month, name: date.month },
      { key: keys.day, name: date.day },
    ];
    let parent = 'root';
    for (const entry of folders) {
      const current = await ensureGoogleFolder(google, entry.key, entry.name, parent, stored.folders[entry.key]);
      stored.folders[entry.key] = current;
      parent = current.id;
    }
    writeStoredConfig(stored, accountId);

    const name = path.basename(absolutePath);
    const mimeType = mimeTypeForFile(absolutePath);
    const key = accountantDriveKey('receipt', accountId, company.slug, receiptFile);
    const existing = await findDriveFile(google, { key, mimeType, parent });
    const bytes = existing ? undefined : readRecordedReceiptBytes(absolutePath);
    const uploaded = existing ?? await createDriveFile(google, { name, mimeType, parent, key }, bytes);
    const verified = await readDriveFile(google, uploaded.id);
    if (!verified || !verified.parents?.includes(parent) || verified.appProperties?.cortexAccountant !== key || verified.mimeType !== mimeType) {
      throw new Error('Google Drive could not verify the uploaded receipt.');
    }
    const fileUrl = `https://drive.google.com/file/d/${encodeURIComponent(verified.id)}/view`;
    stored.uploads[uploadKey] = {
      fileId: verified.id,
      fileUrl,
      parentFolderId: parent,
      size: stat.size,
      modifiedAtMs: Math.floor(stat.mtimeMs),
      uploadedAt: new Date().toISOString(),
      accountKey: google.accountKey,
    };
    stored.lastSyncedAt = new Date().toISOString();
    writeStoredConfig(stored, accountId);
    return attachReceiptReport(company, receiptFile, {
      ok: true, cached: Boolean(existing), error: null, fileId: verified.id, fileUrl,
    }, google.accountKey, accountId);
  } catch (error) {
    stored.lastError = friendlyConnectorError(error);
    writeStoredConfig(stored, accountId);
    return { ok: false, cached: false, error: stored.lastError, fileId: null, fileUrl: null };
  }
}

async function attachReceiptReport(
  company: AccountantCompany,
  receiptFile: string,
  drive: ReceiptDriveSyncResult,
  accountKey: string,
  accountId: string,
): Promise<ReceiptDriveSyncResult> {
  if (!drive.fileUrl) return drive;
  const folder = readStoredConfig(accountId).folders[`company:${company.slug}`];
  const companyFolderId = folder?.accountKey === accountKey ? folder.id : undefined;
  return {
    ...drive,
    report: await syncReceiptToCompanyReport(company, receiptFile, drive.fileUrl, { companyFolderId }, accountId),
  };
}

async function readDriveFile(google: AccountantGoogle, id: string): Promise<DriveFile | undefined> {
  if (typeof id !== 'string' || !id) return undefined;
  try {
    const query = new URLSearchParams({ fields: `${DRIVE_FIELDS},trashed` });
    const file = await google.drive<DriveFile & { trashed?: boolean }>(`/files/${encodeURIComponent(id)}?${query}`);
    return file.id === id && !file.trashed ? file : undefined;
  } catch (error) {
    if (error instanceof AccountantGoogleError && [403, 404].includes(error.status ?? 0)) return undefined;
    throw error;
  }
}

async function ensureGoogleFolder(google: AccountantGoogle, folderKey: string, name: string, parent: string, cached?: StoredFolder): Promise<StoredFolder> {
  if (cached?.accountKey === google.accountKey || (cached && !cached.accountKey)) {
    const existing = await readDriveFile(google, cached.id);
    if (existing?.mimeType === GOOGLE_DRIVE_FOLDER
      && (parent === 'root' || existing.parents?.includes(parent))) {
      return folder(existing.id, google.accountKey);
    }
  }
  const key = accountantDriveKey('folder', folderKey);
  const options = { name, mimeType: GOOGLE_DRIVE_FOLDER, parent };
  const existing = await findDriveFile(google, { key, mimeType: GOOGLE_DRIVE_FOLDER, parent });
  const created = existing ?? await createDriveFile(google, { ...options, key });
  if (!created.id || created.mimeType !== GOOGLE_DRIVE_FOLDER || created.appProperties?.cortexAccountant !== key
    || (parent !== 'root' && !created.parents?.includes(parent))) {
    throw new Error('Google Drive could not verify the Accountant folder.');
  }
  return folder(created.id, google.accountKey);
}

function readRecordedReceiptBytes(file: string): Uint8Array<ArrayBuffer> {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const bytes = new Uint8Array(MAX_RECEIPT_BYTES + 1);
    let count = 0;
    while (count < bytes.length) {
      const size = fs.readSync(fd, bytes, count, bytes.length - count, null);
      if (!size) break;
      count += size;
    }
    if (count > MAX_RECEIPT_BYTES) throw new Error('The receipt exceeds the 20 MB upload limit.');
    return bytes.subarray(0, count);
  } finally { fs.closeSync(fd); }
}

export async function syncAllRecordedReceiptsToGoogleDrive(
  companies: AccountantCompany[],
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<ReceiptDriveSyncResult[]> {
  const results: ReceiptDriveSyncResult[] = [];
  for (const company of companies) {
    const recordedDir = path.join(companyWorkspace(company.slug, accountId), 'receipts', 'recorded');
    let names: string[] = [];
    try {
      names = fs.readdirSync(recordedDir).sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
    }
    for (const name of names) {
      const receiptFile = `receipts/recorded/${name}`;
      try {
        const result = await syncRecordedReceiptToGoogleDrive(companies, {
          companySlug: company.slug,
          receiptFile,
        }, accountId);
        results.push(result);
      } catch (error) {
        results.push({
          ok: false,
          cached: false,
          error: error instanceof Error ? error.message : String(error),
          fileId: null,
          fileUrl: null,
        });
      }
    }
  }
  return results;
}

function readStoredConfig(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): StoredGoogleDriveConfig {
  const file = accountantScope(accountId).googleDriveFile;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoredGoogleDriveConfig>;
    if (parsed.version !== 1) throw new Error('unsupported version');
    return {
      version: 1,
      rootFolderName: typeof parsed.rootFolderName === 'string' && parsed.rootFolderName ? parsed.rootFolderName : ROOT_FOLDER_NAME,
      folders: validFolders(parsed.folders),
      uploads: validUploads(parsed.uploads),
      lastAttemptAt: nullableString(parsed.lastAttemptAt),
      lastSyncedAt: nullableString(parsed.lastSyncedAt),
      lastError: nullableString(parsed.lastError),
    };
  } catch {
    return {
      version: 1,
      rootFolderName: ROOT_FOLDER_NAME,
      folders: {},
      uploads: {},
      lastAttemptAt: null,
      lastSyncedAt: null,
      lastError: null,
    };
  }
}

function writeStoredConfig(config: StoredGoogleDriveConfig, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): void {
  const file = accountantScope(accountId).googleDriveFile;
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

function validFolders(value: unknown): Record<string, StoredFolder> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, folder]) => {
    if (!folder || typeof folder !== 'object') return [];
    const id = (folder as StoredFolder).id;
    const url = (folder as StoredFolder).url;
    const accountKey = (folder as StoredFolder).accountKey;
    return typeof id === 'string' && id && typeof url === 'string' && url
      ? [[key, { id, url, ...(typeof accountKey === 'string' ? { accountKey } : {}) }]]
      : [];
  }));
}

function validUploads(value: unknown): Record<string, StoredUpload> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, upload]) => {
    if (!upload || typeof upload !== 'object') return [];
    const item = upload as StoredUpload;
    return typeof item.fileId === 'string' && typeof item.fileUrl === 'string'
      && typeof item.parentFolderId === 'string' && Number.isFinite(item.size)
      && Number.isFinite(item.modifiedAtMs) && typeof item.uploadedAt === 'string'
      ? [[key, item]]
      : [];
  }));
}

function normalizeRecordedReceiptPath(value: unknown): string {
  const normalized = String(value || '').trim().replace(/\\/g, '/');
  if (!/^receipts\/recorded\/[^/]+$/.test(normalized)) {
    throw new Error('Receipt must be a file in receipts/recorded.');
  }
  return normalized;
}

function resolveRecordedReceiptPath(companySlug: string, receiptFile: string, accountId: string): string {
  const root = companyWorkspace(companySlug, accountId);
  const resolved = path.resolve(root, receiptFile);
  const recordedDir = path.resolve(root, 'receipts', 'recorded');
  if (!resolved.startsWith(`${recordedDir}${path.sep}`)) throw new Error('Receipt path escapes the recorded receipts folder.');
  if (!fs.existsSync(resolved)) throw new Error('Recorded receipt file was not found.');
  const real = fs.realpathSync(resolved);
  const allowed = path.join(fs.realpathSync(root), 'receipts', 'recorded');
  if (real !== path.join(allowed, path.basename(resolved))) throw new Error('Recorded receipt path is not a direct local file.');
  return resolved;
}

function companyWorkspace(companySlug: string, accountId: string): string {
  return path.join(accountantScope(accountId).companiesDir, companySlug);
}

function receiptFolderDate(stat: fs.Stats): { year: string; month: string; day: string } {
  const source = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
  const date = new Date(source);
  const pad = (value: number) => String(value).padStart(2, '0');
  const year = String(date.getFullYear());
  const month = pad(date.getMonth() + 1);
  return { year, month, day: `${year}-${month}-${pad(date.getDate())}` };
}

function receiptFolderKeys(accountId: string, companySlug: string, date: { year: string; month: string; day: string }) {
  const account = `account:${accountId}`;
  const prefix = `${account}/company:${companySlug}`;
  return {
    account,
    company: prefix,
    year: `${prefix}/${date.year}`,
    month: `${prefix}/${date.year}/${date.month}`,
    day: `${prefix}/${date.year}/${date.month}/${date.day}`,
  };
}

function folder(id: string, accountKey: string): StoredFolder {
  return { id, url: `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`, accountKey };
}

function mimeTypeForFile(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.gif': return 'image/gif';
    case '.heic': return 'image/heic';
    case '.heif': return 'image/heif';
    default: return 'image/jpeg';
  }
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function friendlyConnectorError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'Could not sync the recorded receipt.';
  return raw.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]').slice(0, 320);
}
