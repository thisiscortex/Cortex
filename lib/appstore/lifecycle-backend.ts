import { normalizeAppStoreScriptStatus } from './operation-status';
import { loadSettings } from '../settings';
import { KNOWN_PRODUCT_IDS } from '../appstore';
import { readAppInstallState } from './state';
import { AppStoreLifecycleError, publicLifecycleError, type AppStoreLifecycleAction, type LifecycleApp } from './lifecycle-contract';
import { legacyInstalledProductIsBacked } from './legacy-install-evidence';

/** Fixed host routes only; no URL, headers, source checkout, secrets or executable arguments from MCP. */
async function hostJson(origin: string, route: string, body?: unknown, method = body ? 'POST' : 'GET', timeoutMs = 30_000): Promise<any> {
  let response: Response;
  try {
    response = await fetch(`${origin}${route}`, {
      method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Origin: origin },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new AppStoreLifecycleError('operation_unverified', 'The lifecycle response is unavailable.', 503);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const safe = publicLifecycleError({ code: data?.code });
    throw new AppStoreLifecycleError(safe.code, safe.message, response.status);
  }
  if (!data || typeof data !== 'object') throw new AppStoreLifecycleError('operation_unverified', 'Invalid lifecycle response.', 502);
  return data;
}

export async function nativeAppStoreLifecycle(action: 'status' | 'install' | 'update' | 'repair' | 'uninstall'): Promise<{ installed: boolean; cancelled?: boolean }> {
  const endpoint = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  const token = process.env.ELECTRON_APP_APPROVAL_TOKEN;
  if (!endpoint || !token) throw new AppStoreLifecycleError('desktop_lifecycle_required', 'Cortex desktop is required.', 409);
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) throw new AppStoreLifecycleError('desktop_lifecycle_required', 'Invalid desktop bridge.', 503);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(action === 'status' ? 10_000 : 600_000),
      headers: { 'Content-Type': 'application/json', 'X-Cortex-Appstore-Token': token },
      body: JSON.stringify({ action: 'appstore-ai-trader', operation: action }),
    });
  } catch { throw new AppStoreLifecycleError('operation_unverified', 'Desktop lifecycle response unavailable.', 503); }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new AppStoreLifecycleError('desktop_lifecycle_required', 'Desktop lifecycle is unavailable.', 503);
  if (typeof data?.installed !== 'boolean') throw new AppStoreLifecycleError('operation_unverified', 'Native lifecycle readback is invalid.', 502);
  return { installed: data.installed, ...(data.cancelled === true ? { cancelled: true } : {}) };
}

export async function patchLifecycleInstalled(origin: string, appId: string, installed: boolean): Promise<void> {
  await hostJson(origin, '/api/settings', { installedProducts: { [appId]: installed } }, 'PATCH');
}

export async function readLifecycleBackend(origin: string, app: LifecycleApp) {
  const state = readAppInstallState(app.id);
  const legacyInstalled = legacyInstalledProductIsBacked(
    app.id,
    loadSettings().installedProducts[app.id] === true,
  );
  const installed = app.backend === 'ai-trader'
    ? (await nativeAppStoreLifecycle('status')).installed
    : state.status === 'installed' || (state.status === 'absent' && legacyInstalled);
  return { installed, installState: state.status, version: state.version };
}

export async function checkLifecycleUpdate(origin: string, appId: string) {
  const data = await hostJson(origin, `/api/appstore/apps/${encodeURIComponent(appId)}/update?check=1`);
  return {
    installedVersion: typeof data.installedVersion === 'string' ? data.installedVersion.slice(0, 80) : null,
    availableVersion: typeof data.availableVersion === 'string' ? data.availableVersion.slice(0, 80) : null,
    updateAvailable: data.updateAvailable === true,
  };
}

export async function performLifecycleAction(
  origin: string, app: LifecycleApp, action: AppStoreLifecycleAction,
  progress: (value: number, restartRequired?: boolean) => void,
): Promise<void> {
  if (app.backend === 'ai-trader') {
    const result = await nativeAppStoreLifecycle(action);
    if (result.cancelled) throw new AppStoreLifecycleError('approval_denied', 'Native confirmation was cancelled.', 403);
    if (result.installed !== (action !== 'uninstall')) throw new AppStoreLifecycleError('install_readback_failed', 'Native readback failed.', 502);
  } else if (app.backend === 'builder' && action !== 'uninstall') {
    const wasInstalled = loadSettings().installedProducts[app.id] === true;
    await patchLifecycleInstalled(origin, app.id, true);
    try { await hostJson(origin, '/api/builder/workspace', { action: 'repair' }, 'POST', 600_000); }
    catch (error) {
      if ((error as AppStoreLifecycleError).code !== 'operation_unverified') await patchLifecycleInstalled(origin, app.id, wasInstalled);
      throw error;
    }
  } else if (app.backend === 'script') {
    // Approval can remain open while the user removes the app elsewhere.
    // Recheck at admission so update cannot silently become a fresh install.
    if (action === 'update' && readAppInstallState(app.id).status !== 'installed') throw new AppStoreLifecycleError('app_not_installed', 'The installed receipt is no longer available.', 409);
    let raw = await hostJson(origin, '/api/appstore/install', { productId: app.id, action }, 'POST', 600_000);
    const identity = (value: any) => JSON.stringify([value.op ?? value.operation?.action, value.startedAt ?? value.operation?.startedAt, value.operation?.operationId]);
    const startedIdentity = identity(raw);
    const deadline = Date.now() + 2 * 60 * 60_000;
    for (;;) {
      let status;
      try { status = normalizeAppStoreScriptStatus(app.id, raw); }
      catch { throw new AppStoreLifecycleError('operation_unverified', 'Installer status could not be validated.', 502); }
      progress(status.progress, raw.restartRequired === true);
      if (status.state === 'success') break;
      if (status.state === 'error') throw new AppStoreLifecycleError(status.errorCode || readAppInstallState(app.id).lastError?.code || 'appstore_operation_failed', 'The installer failed.');
      if (status.state !== 'running' || Date.now() >= deadline) throw new AppStoreLifecycleError('operation_unverified', 'The operation is unresolved.', 503);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      raw = await hostJson(origin, `/api/appstore/install?productId=${encodeURIComponent(app.id)}`);
      if (identity(raw) !== startedIdentity) throw new AppStoreLifecycleError('operation_unverified', 'The installer operation identity changed.', 503);
    }
    const state = readAppInstallState(app.id);
    if (state.version !== null && (state.status === 'installed') !== (action !== 'uninstall')) {
      throw new AppStoreLifecycleError('install_readback_failed', 'Manifest receipt did not match the requested action.', 502);
    }
  }
  // Mirrors the Store card's final reconciliation, using the existing settings
  // route so uninstall side effects (e.g. Telegram stop) stay with their owner.
  // Generic engine installs own this flag already, including its removal when
  // current/ disappears. The settings route correctly rejects an unknown id
  // after uninstall, so do not use it to recreate a removed manifest app.
  if (KNOWN_PRODUCT_IDS.has(app.id)) await patchLifecycleInstalled(origin, app.id, action !== 'uninstall');
  const after = await readLifecycleBackend(origin, app);
  if (after.installed !== (action !== 'uninstall')) throw new AppStoreLifecycleError('install_readback_failed', 'Installation state could not be confirmed.', 502);
  progress(100);
}
