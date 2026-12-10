import { isMessengerApp } from '../messengers/runtime';
import fs from 'node:fs';
import path from 'node:path';
import { AI_TRADER_PRODUCT_ID, BUNDLED_APP_STORE_PRODUCTS, CALLBOT_PRODUCT_ID, CHROME_DEVTOOLS_MCP_PRODUCT_ID, CORTEX_BUILDER_PRODUCT_ID, KNOWN_PRODUCT_IDS, fetchAppStoreCatalog, type StoreProduct } from '../appstore';
import { loadSettings } from '../settings';
import { APPS_ROOT, appPaths } from './paths';
import { readAppInstallState } from './state';
import { readCachedPackageRegistry } from './registry';
import { readCortexAppManifest } from './manifest';
import { AppStoreLifecycleError, type LifecycleApp, type AppStoreLifecycleAction } from './lifecycle-contract';
import { legacyInstalledProductIsBacked } from './legacy-install-evidence';

const bundled = new Map(BUNDLED_APP_STORE_PRODUCTS.map((product) => [product.id, product]));
const validId = (id: string) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
let catalogCache: { products: StoreProduct[]; unavailable: boolean; at: number } | null = null;

export function lifecycleApp(product: Pick<StoreProduct, 'id' | 'name' | 'status'>): LifecycleApp {
  const state = readAppInstallState(product.id);
  const legacyInstalled = legacyInstalledProductIsBacked(
    product.id,
    loadSettings().installedProducts[product.id] === true,
  );
  const manifest = isMessengerApp(product.id) || state.version !== null || readCachedPackageRegistry()?.packages.some((entry) => entry.id === product.id)
    || !KNOWN_PRODUCT_IDS.has(product.id);
  const backend = product.id === AI_TRADER_PRODUCT_ID ? 'ai-trader' : manifest ? 'script'
    : product.id === CORTEX_BUILDER_PRODUCT_ID ? 'builder'
    : bundled.get(product.id)?.installer === 'flag' ? 'flag' : 'script';
  const actions: AppStoreLifecycleAction[] = backend === 'ai-trader' ? ['install', 'update', 'repair', 'uninstall'] : backend === 'flag'
    ? ['install', 'uninstall'] : backend === 'builder' ? ['install', 'repair', 'uninstall']
    : manifest ? ['install', 'update', 'uninstall', 'repair']
    : product.id === CALLBOT_PRODUCT_ID || product.id === CHROME_DEVTOOLS_MCP_PRODUCT_ID
      ? ['install', 'uninstall'] : ['install', 'repair', 'uninstall'];
  return {
    id: product.id,
    name: product.name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160),
    available: product.status === 'available',
    installed: state.status === 'installed' || (!isMessengerApp(product.id) && state.status === 'absent' && legacyInstalled),
    installState: state.status,
    version: state.version,
    backend,
    actions,
  };
}

/** Installed receipts keep removed/offline catalog products discoverable without opening their services. */
export async function appStoreLifecycleCatalog(refresh = true): Promise<{ apps: LifecycleApp[]; catalogUnavailable: boolean }> {
  let catalog = BUNDLED_APP_STORE_PRODUCTS;
  let catalogUnavailable = false;
  if (!refresh && catalogCache && Date.now() - catalogCache.at < 60_000) {
    catalog = catalogCache.products;
    catalogUnavailable = catalogCache.unavailable;
  } else {
    try { catalog = await fetchAppStoreCatalog(AbortSignal.timeout(8_000)); }
    catch { catalogUnavailable = true; }
    catalogCache = { products: catalog, unavailable: catalogUnavailable, at: Date.now() };
  }
  const products = new Map(catalog.filter((item) => validId(item.id)).map((item) => [item.id, item]));
  let installedIds: string[] = [];
  try { installedIds = fs.readdirSync(APPS_ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch { /* no manifest apps */ }
  for (const id of installedIds.filter(validId)) {
    const state = readAppInstallState(id);
    if (state.status === 'absent' || products.has(id)) continue;
    let name = id;
    try { name = readCortexAppManifest(path.join(appPaths(id).current, 'cortex-app.json'))?.name || id; } catch { /* recovery may have no readable manifest */ }
    products.set(id, { id, name, status: 'available' } as StoreProduct);
  }
  for (const [id, installed] of Object.entries(loadSettings().installedProducts)) {
    if (installed && KNOWN_PRODUCT_IDS.has(id) && validId(id) && !products.has(id)) {
      products.set(id, { id, name: bundled.get(id)?.name || id, status: 'available' } as StoreProduct);
    }
  }
  return { apps: [...products.values()].map(lifecycleApp).sort((a, b) => a.id.localeCompare(b.id)), catalogUnavailable };
}

export async function findLifecycleApp(id: string): Promise<LifecycleApp> {
  const { apps } = await appStoreLifecycleCatalog(false);
  const app = apps.find((item) => item.id === id);
  if (!app) throw new AppStoreLifecycleError('app_not_found', 'This app is not in the current catalog or installed receipts. Use appstore_list to find its exact id.', 404);
  return app;
}
