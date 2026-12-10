import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  CLI_ANYTHING_JOBS_ROOT,
  CLI_ANYTHING_SHIMS_ROOT,
  CLI_ANYTHING_TOOLS_ROOT,
  cliAnythingActiveFile,
  cliAnythingReleasesRoot,
  resolveInsideCliAnything,
} from './paths';
import type { CliAnythingOperation, CliAnythingReceipt } from './types';

function ensurePrivateDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch { /* Windows */ }
}

export function ensureCliAnythingRoots(): void {
  for (const directory of [CLI_ANYTHING_TOOLS_ROOT, CLI_ANYTHING_JOBS_ROOT, CLI_ANYTHING_SHIMS_ROOT]) {
    ensurePrivateDirectory(directory);
  }
}

export function atomicWriteJson(file: string, value: unknown): void {
  ensurePrivateDirectory(path.dirname(file));
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
}

export function readJson<T>(file: string): T | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function readCliAnythingReceipt(id: string): CliAnythingReceipt | null {
  const active = readJson<{ receiptId?: string }>(cliAnythingActiveFile(id));
  if (!active?.receiptId || !/^[a-f0-9-]{20,64}$/i.test(active.receiptId)) return null;
  const file = resolveInsideCliAnything(cliAnythingReleasesRoot(id), active.receiptId, 'receipt.json');
  const receipt = readJson<CliAnythingReceipt>(file);
  return receipt?.schemaVersion === 1 && receipt.toolId === id && receipt.receiptId === active.receiptId
    ? receipt
    : null;
}

export function writeCliAnythingReceipt(releaseRoot: string, receipt: CliAnythingReceipt): void {
  atomicWriteJson(resolveInsideCliAnything(releaseRoot, 'receipt.json'), receipt);
}

export function activateCliAnythingReceipt(receipt: CliAnythingReceipt): void {
  atomicWriteJson(cliAnythingActiveFile(receipt.toolId), {
    schemaVersion: 1,
    receiptId: receipt.receiptId,
    activatedAt: new Date().toISOString(),
  });
}

export function persistCliAnythingOperation(operation: CliAnythingOperation): void {
  atomicWriteJson(path.join(CLI_ANYTHING_JOBS_ROOT, `${operation.id}.json`), operation);
}

export function readPersistedCliAnythingOperation(id: string): CliAnythingOperation | null {
  if (!/^[a-f0-9-]{20,64}$/i.test(id)) return null;
  return readJson<CliAnythingOperation>(path.join(CLI_ANYTHING_JOBS_ROOT, `${id}.json`));
}
