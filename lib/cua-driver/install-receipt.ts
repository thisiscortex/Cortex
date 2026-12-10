import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUA_DRIVER_INSTALL_AUTH_DIR,
  CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE,
  CUA_DRIVER_RECEIPTS_DIR,
} from '../paths';
import {
  assertSafeCuaDriverId,
  atomicWriteJson,
  ensureManagedCuaDriverDirectory,
  fsyncCuaDriverDirectory,
  readBoundedRegularFile,
  resolveInside,
} from './fs';
import type { CuaDriverHost, CuaDriverTargetId } from './runtime-manifest';

// HMAC-signed receipt for cua-driver's single artifact per target.

export interface CuaDriverInstallReceipt {
  schemaVersion: 1;
  product: 'cua-driver';
  descriptorId: string;
  productVersion: string;
  runtimeRevision: number;
  targetId: CuaDriverTargetId;
  artifactSha256: string;
  installRoot: string;
  driverHost: CuaDriverHost | null;
  installedAt: string;
  authTag: string;
}

export type CuaDriverUnsignedInstallReceipt = Omit<CuaDriverInstallReceipt, 'authTag'>;

export class CuaDriverInstallReceiptError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverInstallReceiptError';
  }
}

function receiptError(message: string, code = 'install_receipt_invalid'): never {
  throw new CuaDriverInstallReceiptError(message, code);
}

function safeTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function receiptPath(descriptorId: string): string {
  return resolveInside(CUA_DRIVER_RECEIPTS_DIR, `${assertSafeCuaDriverId(descriptorId, 'descriptor id')}.json`);
}

function receiptPayload(receipt: CuaDriverUnsignedInstallReceipt): string {
  return JSON.stringify({
    schemaVersion: receipt.schemaVersion,
    product: receipt.product,
    descriptorId: receipt.descriptorId,
    productVersion: receipt.productVersion,
    runtimeRevision: receipt.runtimeRevision,
    targetId: receipt.targetId,
    artifactSha256: receipt.artifactSha256,
    installRoot: receipt.installRoot,
    driverHost: receipt.driverHost,
    installedAt: receipt.installedAt,
  });
}

function readReceiptKey(): Buffer | null {
  try {
    const evidence = readBoundedRegularFile(CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE, 128);
    return evidence.bytes.length === 32 ? evidence.bytes : null;
  } catch {
    return null;
  }
}

function ensureReceiptKey(): Buffer {
  const existing = readReceiptKey();
  if (existing) return existing;
  ensureManagedCuaDriverDirectory(CUA_DRIVER_INSTALL_AUTH_DIR, CUA_DRIVER_INSTALL_AUTH_DIR);
  const generated = crypto.randomBytes(32);
  const temporaryKey = path.join(
    CUA_DRIVER_INSTALL_AUTH_DIR,
    `.cua-driver-install-receipts.key.${process.pid}.${crypto.randomUUID()}.tmp`,
  );
  let descriptor: number | undefined;
  let linked = false;
  try {
    descriptor = fs.openSync(temporaryKey, 'wx', 0o600);
    fs.writeFileSync(descriptor, generated);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.linkSync(temporaryKey, CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE);
    linked = true;
    fsyncCuaDriverDirectory(CUA_DRIVER_INSTALL_AUTH_DIR);
    try {
      fs.unlinkSync(temporaryKey);
      fsyncCuaDriverDirectory(CUA_DRIVER_INSTALL_AUTH_DIR);
    } catch {
      // A same-inode temp alias is harmless; the linked key is authoritative.
    }
    return generated;
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (!linked) {
      try { fs.unlinkSync(temporaryKey); } catch { /* best effort temp cleanup */ }
    }
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      const raced = readReceiptKey();
      if (raced) return raced;
      return receiptError('The cua-driver install receipt key is invalid.', 'install_receipt_key_invalid');
    }
    throw error;
  }
}

function signReceipt(receipt: CuaDriverUnsignedInstallReceipt, key: Buffer): string {
  return crypto.createHmac('sha256', key).update(receiptPayload(receipt)).digest('hex');
}

const TARGET_IDS: readonly CuaDriverTargetId[] = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'];

function validateDriverHost(value: unknown): CuaDriverHost | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return receiptError('The cua-driver receipt host is invalid.');
  const host = value as Partial<CuaDriverHost>;
  if (
    (host.kind !== 'app-bundle' && host.kind !== 'executable')
    || typeof host.bundleIdentifier !== 'string' || host.bundleIdentifier.length === 0 || host.bundleIdentifier.length > 256
    || typeof host.teamIdentifier !== 'string' || host.teamIdentifier.length === 0 || host.teamIdentifier.length > 32
  ) {
    return receiptError('The cua-driver receipt host is invalid.');
  }
  return { kind: host.kind, bundleIdentifier: host.bundleIdentifier, teamIdentifier: host.teamIdentifier };
}

export function validateCuaDriverInstallReceipt(value: unknown): CuaDriverInstallReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return receiptError('The cua-driver install receipt is invalid.');
  }
  const item = value as Partial<CuaDriverInstallReceipt>;
  const keys = Object.keys(value).sort();
  const expected = [
    'schemaVersion', 'product', 'descriptorId', 'productVersion', 'runtimeRevision',
    'targetId', 'artifactSha256', 'installRoot', 'driverHost', 'installedAt', 'authTag',
  ].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    return receiptError('The cua-driver install receipt contains unsupported fields.');
  }
  if (item.schemaVersion !== 1 || item.product !== 'cua-driver' || typeof item.descriptorId !== 'string') {
    return receiptError('The cua-driver install receipt identity is invalid.');
  }
  assertSafeCuaDriverId(item.descriptorId, 'descriptor id');
  if (
    typeof item.productVersion !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(item.productVersion)
    || !Number.isSafeInteger(item.runtimeRevision)
    || (item.runtimeRevision || 0) < 1
    || !TARGET_IDS.includes(item.targetId as CuaDriverTargetId)
    || !/^[a-f0-9]{64}$/.test(item.artifactSha256 || '')
    || typeof item.installRoot !== 'string' || !path.isAbsolute(item.installRoot)
    || !/^[a-f0-9]{64}$/.test(item.authTag || '')
    || !safeTimestamp(item.installedAt)
  ) {
    return receiptError('The cua-driver install receipt evidence is invalid.');
  }
  const driverHost = validateDriverHost(item.driverHost ?? null);
  return { ...item, driverHost } as CuaDriverInstallReceipt;
}

export function writeCuaDriverInstallReceipt(receipt: CuaDriverUnsignedInstallReceipt): void {
  const key = ensureReceiptKey();
  const validated = validateCuaDriverInstallReceipt({
    ...receipt,
    authTag: signReceipt(receipt, key),
  });
  atomicWriteJson(receiptPath(validated.descriptorId), validated, 0o600);
}

export function readCuaDriverInstallReceipt(descriptorId: string): CuaDriverInstallReceipt | null {
  const filePath = receiptPath(descriptorId);
  try {
    const evidence = readBoundedRegularFile(filePath, 64 * 1024);
    const source = evidence.bytes.toString('utf8');
    if (!Buffer.from(source, 'utf8').equals(evidence.bytes)) return null;
    const validated = validateCuaDriverInstallReceipt(JSON.parse(source));
    const key = readReceiptKey();
    if (!key) return null;
    const { authTag, ...unsigned } = validated;
    const expected = Buffer.from(signReceipt(unsigned, key), 'hex');
    const actual = Buffer.from(authTag, 'hex');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
    return validated;
  } catch {
    return null;
  }
}

export function removeCuaDriverInstallReceipt(descriptorId: string): void {
  const filePath = receiptPath(descriptorId);
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return receiptError('The cua-driver install receipt is unsafe.');
    }
    fs.rmSync(filePath);
    fsyncCuaDriverDirectory(CUA_DRIVER_RECEIPTS_DIR);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}
