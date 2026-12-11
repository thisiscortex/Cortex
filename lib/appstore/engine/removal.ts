import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { findNodeBin } from '../../paths';
import { APPSTORE_NODE_RUNTIME_ENV, appStoreNodeBin, appStoreNodeEnvironment } from '../node-runtime';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import type { CortexAppManifest } from '../manifest';
import { EngineError } from './types';

/**
 * Remove an app-owned root while tolerating short filesystem races.
 *
 * Finder and indexers can create metadata such as `.DS_Store` between the
 * recursive walk and the final rmdir on macOS. Node reports that race as
 * ENOTEMPTY; without retries the app has already been removed but uninstall is
 * surfaced as a failure. `fs.rmSync` only applies these retry options when
 * `recursive` is true.
 */
export function removeAppRoot(
  root: string,
  remove: typeof fs.rmSync = fs.rmSync,
): void {
  // Git packfiles are commonly scanned or memory-mapped for a few seconds
  // after a checkout on Windows. A fast install -> uninstall can therefore
  // leave only .git/objects/pack behind and surface EPERM even though the Git
  // process has exited. Node retries EPERM for recursive removals, but the
  // former five 100 ms linear retries covered only about 1.5 seconds. Keep the
  // short macOS Finder-race window and give Windows enough time for those
  // external handles to drain.
  const windows = process.platform === 'win32';
  remove(root, {
    recursive: true,
    force: true,
    maxRetries: windows ? 15 : 5,
    retryDelay: windows ? 200 : 100,
  });
}

/**
 * Remove an app-owned root without blocking the server event loop while
 * Windows waits for a scanner or memory-mapped Git packfile to release it.
 *
 * The synchronous helper above remains for legacy installers and staging
 * paths that cannot yield. Lifecycle transactions use this async variant so
 * progress/status polling and libuv close callbacks can continue while Node
 * retries a sharing violation.
 */
export async function removeAppRootAsync(
  root: string,
  remove: typeof fs.promises.rm = fs.promises.rm,
): Promise<void> {
  const windows = process.platform === 'win32';
  await remove(root, {
    recursive: true,
    force: true,
    maxRetries: windows ? 30 : 5,
    retryDelay: windows ? 200 : 100,
  });
}

/** Replacement used one-shot removal before the Windows compatibility fix.
 * Keep that behavior on other hosts; only Windows needs sharing-violation retries. */
export function removeInstallTree(
  root: string,
  remove: typeof fs.rmSync = fs.rmSync,
): void {
  if (process.platform === 'win32') removeAppRoot(root, remove);
  else remove(root, { recursive: true, force: true });
}

export async function removeInstallTreeAsync(
  root: string,
  remove: typeof fs.promises.rm = fs.promises.rm,
): Promise<void> {
  if (process.platform === 'win32') await removeAppRootAsync(root, remove);
  else await remove(root, { recursive: true, force: true });
}

/** A reviewed app's cleanup runs before its executable/receipts are removed.
 * No shell, stdin, host credentials, project paths or arbitrary inherited env.
 * A failed cleanup leaves the old tree and receipts available for retry. */
export async function runBeforeRemove(
  manifest: CortexAppManifest,
  reason: 'uninstall' | 'replace',
  timeoutMs = 30_000,
): Promise<void> {
  if (!manifest.lifecycle) return;
  const paths = appPaths(manifest.id);
  const script = resolveInside(paths.current, manifest.lifecycle.beforeRemove);
  if (!fs.existsSync(script) || !fs.lstatSync(script).isFile()
    || fs.realpathSync(script) !== path.join(fs.realpathSync(paths.current), manifest.lifecycle.beforeRemove)) {
    throw new EngineError('The installed cleanup entry is missing or linked.', 'cleanup_missing');
  }
  const env: NodeJS.ProcessEnv = appStoreNodeEnvironment({
    NODE_ENV: 'production',
    ELECTRON_RUN_AS_NODE: '1',
    CORTEX_APP_ID: manifest.id,
    CORTEX_APP_CURRENT_DIR: paths.current,
    CORTEX_APP_DATA_DIR: paths.data,
    CORTEX_APP_RUNTIME_DIR: paths.runtime,
    CORTEX_APP_REMOVE_REASON: reason,
    ...(process.env[APPSTORE_NODE_RUNTIME_ENV]
      ? { [APPSTORE_NODE_RUNTIME_ENV]: process.env[APPSTORE_NODE_RUNTIME_ENV] }
      : {}),
  });
  // Windows needs its system directory; nothing else is inherited.
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(appStoreNodeBin() ?? findNodeBin(), [script], {
      cwd: paths.current, env, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let timedOut = false;
    const capture = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-2048); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid && process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      } else if (child.pid) {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
          .on('error', () => child.kill('SIGKILL'));
      }
    }, timeoutMs);
    child.once('error', (error) => { clearTimeout(timer); reject(new EngineError(error.message, 'cleanup_failed')); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new EngineError('App cleanup timed out; retry uninstall after resolving its remaining resources.', 'cleanup_timeout'));
      else if (code !== 0) reject(new EngineError(`App cleanup failed: ${output.trim().slice(-400)}`, 'cleanup_failed'));
      else resolve();
    });
  });
}
