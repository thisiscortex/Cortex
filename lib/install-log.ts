import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import path from 'path';
import { CORTEX_DATA_DIR } from './paths';

// App Store/support logs belong to the W3I product, never to whichever project
// a development session happens to open. CORTEX_DATA_DIR defaults to
// ~/.cortex-ai-sessions-w3i and Electron pins the same value for its Next child.
export const APP_STORE_INSTALL_LOG_DIR = path.join(CORTEX_DATA_DIR, 'logs');

// Persistent audit trail of App Store install/uninstall activity, independent of
// the in-memory ring buffers the script installers already keep for live UI
// progress (those reset per-run and vanish on restart). Each product gets its
// own file so one add-on's history doesn't get interleaved with another's.
export function installLogFile(productId: string): string {
  return path.join(APP_STORE_INSTALL_LOG_DIR, `install-${productId}.log`);
}

export type InstallLogAction = 'install' | 'update' | 'uninstall' | 'purge' | 'config' | 'restart' | 'open' | 'runtime' | 'voice' | 'seed' | 'ui';

// Every line passes through here, including raw output from third-party install
// scripts, so credentials are removed at the one place nothing can route around.
function redactInstallLogText(value: string): string {
  return value
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b/g, '[REDACTED]')
    .replace(/\b0x[a-fA-F0-9]{64}\b/g, '[REDACTED_KEY]')
    .replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1[REDACTED]@')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]')
    .replace(/((?:api[_ -]?key|auth[_ -]?token|access[_ -]?token|token|private[_ -]?key|seed|mnemonic|password|secret)["']?\s*[=:]\s*)["']?[^\s"',;]+/gi, '$1[REDACTED]');
}

export function appendInstallLog(productId: string, action: InstallLogAction, message: string): void {
  try {
    fs.mkdirSync(APP_STORE_INSTALL_LOG_DIR, { recursive: true });
    const line = `[${new Date().toISOString()}] [${action}] ${redactInstallLogText(message)}\n`;
    fs.appendFileSync(installLogFile(productId), line);
  } catch {
    /* logging must never break an install/uninstall */
  }
}

// Persists the installer script's own stdout/stderr line-by-line, so a failure
// (e.g. "exited with code 1") has the actual script output alongside it instead
// of just the exit code.
export function appendInstallLogOutput(
  productId: string,
  action: 'install' | 'update' | 'uninstall',
  stream: 'stdout' | 'stderr',
  chunk: string,
): void {
  // A bare \r is how progress bars redraw; it separates lines here too.
  for (const rawLine of chunk.split(/\r\n|\r|\n/)) {
    const line = rawLine.trimEnd();
    if (line) appendInstallLog(productId, action, `[${stream}] ${line}`);
  }
}

/** Store and agent vocabularies name more actions than the log does: a repair IS an install. */
export function installLogActionFor(action: unknown): 'install' | 'update' | 'uninstall' | 'purge' {
  return action === 'uninstall' || action === 'update' || action === 'purge' ? action : 'install';
}

/**
 * A request refused before any installer ran: entitlement, platform, a running
 * operation. Without this line the log says nothing about the attempt, and the
 * refusal is exactly what someone opens the log to find.
 */
export function logInstallRejection(productId: string, action: unknown, status: number, body: unknown): void {
  const data = (body && typeof body === 'object' ? body : {}) as { code?: unknown; error?: unknown };
  const code = typeof data.code === 'string' ? ` ${data.code}` : '';
  const error = typeof data.error === 'string' ? data.error : 'no reason given';
  appendInstallLog(productId, installLogActionFor(action), `rejected [${status}${code}]: ${error}`);
}

const MAX_INSTALL_LOG_BYTES = 16 * 1024 * 1024;

/** One generation, at an operation boundary, so a single attempt is never split across files. */
function rotateInstallLog(productId: string): void {
  try {
    const file = installLogFile(productId);
    if (fs.statSync(file).size > MAX_INSTALL_LOG_BYTES) fs.renameSync(file, `${file}.1`);
  } catch {
    /* no log yet, or rotation failed: appending is still the right next step */
  }
}

// Same-evaluation concerns as the engine's operations record: Next can evaluate
// this module once per route bundle, and every copy must share one scope.
const OPERATION_SCOPE_KEY = Symbol.for('cortex.appstore.install-log.scope');
type OperationScopeHost = typeof globalThis & { [OPERATION_SCOPE_KEY]?: AsyncLocalStorage<ReadonlySet<string>> };
const operationScope = (globalThis as OperationScopeHost)[OPERATION_SCOPE_KEY] ??= new AsyncLocalStorage<ReadonlySet<string>>();

/**
 * Bracket one operation with started and succeeded/failed lines.
 *
 * Both the engine's exported entry points and `startOperation` use this, because
 * neither alone covers everything: AI Trader calls the engine directly, and some
 * operations only clear a flag and never reach the engine. The scope makes the
 * nested call a no-op, so an install is one attempt in the log, not two.
 */
export async function withInstallLog<T>(
  productId: string,
  action: 'install' | 'update' | 'uninstall' | 'purge',
  work: () => Promise<T>,
): Promise<T> {
  const active = operationScope.getStore();
  if (active?.has(productId)) return work();
  rotateInstallLog(productId);
  appendInstallLog(productId, action, 'started');
  try {
    const result = await operationScope.run(new Set([...(active ?? []), productId]), work);
    appendInstallLog(productId, action, 'succeeded');
    return result;
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    const message = error instanceof Error ? error.message : String(error);
    appendInstallLog(productId, action, `failed${typeof code === 'string' ? ` [${code}]` : ''}: ${message}`);
    throw error;
  }
}
