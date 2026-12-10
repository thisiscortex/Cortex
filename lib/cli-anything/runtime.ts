import fs from 'node:fs';
import path from 'node:path';
import { CLI_ANYTHING_SHIMS_ROOT } from './paths';
import { cliAnythingReleasesRoot, resolveInsideCliAnything } from './paths';
import { readCliAnythingReceipt } from './store';
import { TRUSTED_CLI_ANYTHING_TOOLS } from './trust-manifest';

const PATH_MARKER = '__cortexCliAnythingPathInstalled';

export function ensureCliAnythingShimPath(): void {
  const root = globalThis as typeof globalThis & { [PATH_MARKER]?: boolean };
  if (root[PATH_MARKER]) return;
  fs.mkdirSync(CLI_ANYTHING_SHIMS_ROOT, { recursive: true, mode: 0o700 });
  const current = process.env.PATH || '';
  const entries = current.split(path.delimiter).filter(Boolean);
  if (!entries.includes(CLI_ANYTHING_SHIMS_ROOT)) {
    process.env.PATH = [CLI_ANYTHING_SHIMS_ROOT, ...entries].join(path.delimiter);
  }
  root[PATH_MARKER] = true;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

export function writeCliAnythingShim(entryPoint: string, executable: string): string {
  ensureCliAnythingShimPath();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(entryPoint)) throw new Error('Invalid CLI-Anything entry point.');
  if (!path.isAbsolute(executable)) throw new Error('CLI-Anything executable must be absolute.');
  if (process.platform === 'win32') {
    const target = path.join(CLI_ANYTHING_SHIMS_ROOT, `${entryPoint}.cmd`);
    fs.writeFileSync(target, `@echo off\r\n"${executable.replace(/"/g, '""')}" %*\r\n`, { mode: 0o700 });
    return target;
  }
  const target = path.join(CLI_ANYTHING_SHIMS_ROOT, entryPoint);
  fs.writeFileSync(target, `#!/bin/sh\nexec ${shellQuote(executable)} "$@"\n`, { mode: 0o700 });
  fs.chmodSync(target, 0o700);
  return target;
}

export function removeCliAnythingShim(entryPoint: string): void {
  for (const suffix of process.platform === 'win32' ? ['.cmd', ''] : ['', '.cmd']) {
    const target = path.join(CLI_ANYTHING_SHIMS_ROOT, `${entryPoint}${suffix}`);
    try { fs.unlinkSync(target); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
  }
}

/** Rebuild generated shims from authoritative active receipts after a crash or
 * interrupted activation. A remote catalog is never consulted here. */
export function reconcileCliAnythingShims(): void {
  ensureCliAnythingShimPath();
  for (const tool of TRUSTED_CLI_ANYTHING_TOOLS) {
    const receipt = readCliAnythingReceipt(tool.id);
    if (!receipt) {
      removeCliAnythingShim(tool.entryPoint);
      continue;
    }
    try {
      const executable = resolveInsideCliAnything(
        cliAnythingReleasesRoot(tool.id),
        receipt.receiptId,
        receipt.entryPointRelativePath,
      );
      if (!fs.existsSync(executable)) throw new Error('missing executable');
      writeCliAnythingShim(tool.entryPoint, executable);
    } catch {
      removeCliAnythingShim(tool.entryPoint);
    }
  }
}
