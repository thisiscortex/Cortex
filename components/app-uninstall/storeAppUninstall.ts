import {
  AI_TRADER_PRODUCT_ID,
  BUNDLED_APP_STORE_PRODUCTS,
  fetchAppStoreCatalog,
  type StoreProduct,
} from '@/lib/appstore';
import { hasAppStoreOperationPollingTimedOut, normalizeAppStoreScriptStatus } from '@/lib/appstore/operation-status';
import { featureFetch } from '@/lib/self-debug/feature-client';

/**
 * Removes installed App Store apps before "Delete data and uninstall", through
 * the same lifecycle the Store's own Uninstall button uses: server-run
 * products start `/api/appstore/install` and are polled to completion; AI
 * Trader goes through its native desktop lifecycle (which asks the user to
 * confirm). 'flag' products only hold a setting inside the data dir, which the
 * uninstaller deletes anyway, so they need no step of their own.
 */

export type StoreAppRoute = 'server' | 'native' | 'none';

export interface StoreAppTarget {
  id: string;
  name: string;
  route: StoreAppRoute;
  /** The listing's logo (remote URL or /public path), when it has one. */
  logo?: string;
}

export type StoreAppOutcome = 'removed' | 'skipped' | 'cancelled';

const POLL_MS = 800;
const DEADLINE_MS = 15 * 60 * 1000;

function routeFor(id: string, product: StoreProduct | undefined): StoreAppRoute {
  if (id === AI_TRADER_PRODUCT_ID) return 'native';
  if (product?.installer === 'native-app' || product?.installer === 'app-plugin') return 'native';
  if (product && (product.installer ?? 'flag') === 'flag') return 'none';
  // 'script', and ids missing from the catalog (registry-only manifest apps):
  // the server says so if it does not run a lifecycle for them.
  return 'server';
}

/** Names and lifecycle routes for the installed ids; falls back to the bundled catalog offline. */
export async function planStoreAppUninstalls(ids: string[], signal?: AbortSignal): Promise<StoreAppTarget[]> {
  let catalog: StoreProduct[];
  try { catalog = await fetchAppStoreCatalog(signal); } catch { catalog = BUNDLED_APP_STORE_PRODUCTS; }
  const byId = new Map(catalog.map((product) => [product.id, product]));
  return ids.map((id) => {
    const product = byId.get(id);
    return { id, name: product?.name || id, route: routeFor(id, product), logo: product?.logoUrl || product?.icon || undefined };
  });
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const data = await response.json().catch(() => null);
  return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
}

async function uninstallOnServer(
  id: string,
  onPhase: (phase: string, progress: number) => void,
  alive: () => boolean,
): Promise<StoreAppOutcome> {
  const start = await featureFetch('app-install', id, '/api/appstore/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId: id, action: 'uninstall' }),
  });
  const started = await readJson(start);
  if (!start.ok) {
    // The server runs no lifecycle for this id: nothing of it lives outside the data dir.
    if (start.status === 400 && started.error === 'Unknown or non-script product') return 'skipped';
    throw new Error(typeof started.error === 'string' ? started.error : 'Uninstall failed to start.');
  }
  const deadline = Date.now() + DEADLINE_MS;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (!alive()) return 'cancelled';
    const response = await featureFetch('app-install', id, `/api/appstore/install?productId=${encodeURIComponent(id)}`);
    const payload = await readJson(response);
    if (!response.ok) continue;
    const status = normalizeAppStoreScriptStatus(id, payload);
    onPhase(status.message || status.phase || '', status.progress);
    if (status.state === 'success') return 'removed';
    if (status.state === 'error') throw new Error(status.message || 'Uninstall failed.');
    if (hasAppStoreOperationPollingTimedOut(id, deadline)) throw new Error('Uninstall timed out.');
  }
}

async function uninstallNative(id: string): Promise<StoreAppOutcome> {
  const remove = window.claudeSessions?.aiTrader?.uninstall;
  if (id !== AI_TRADER_PRODUCT_ID || !remove) throw new Error('This app can only be removed from the Cortex desktop app.');
  const status = await remove() as { cancelled?: boolean };
  return status?.cancelled ? 'cancelled' : 'removed';
}

export async function uninstallStoreApp(
  target: StoreAppTarget,
  onPhase: (phase: string, progress: number) => void,
  alive: () => boolean,
): Promise<StoreAppOutcome> {
  if (target.route === 'none') return 'skipped';
  if (target.route === 'native') return uninstallNative(target.id);
  return uninstallOnServer(target.id, onPhase, alive);
}
