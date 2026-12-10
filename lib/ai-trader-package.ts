import { installApp, uninstallApp } from './appstore/engine';
import { getEngineBindings } from './appstore/engine/bindings';
import { resolveInstallPackage, resolveAppPackage } from './appstore/package-source';
import { readAppInstallState } from './appstore/state';
import { requireActiveAppStoreSubscription } from './appstore-subscription';

const ID = 'ai-trader';
export const AI_TRADER_PACKAGE_ACTIONS = ['install', 'update', 'repair', 'uninstall'] as const;
export type AiTraderPackageAction = typeof AI_TRADER_PACKAGE_ACTIONS[number];
declare global {
  // eslint-disable-next-line no-var
  var __aiTraderPackageBusy: boolean | undefined;
}
/** Called only by the native UI-token route after native shutdown/confirmation. */
export async function runAiTraderPackageAction(action: AiTraderPackageAction) {
  if (global.__aiTraderPackageBusy) throw Object.assign(new Error('Another AI Trader package operation is running.'), { status: 409 });
  global.__aiTraderPackageBusy = true;
  try {
    const current = readAppInstallState(ID);
    if (action === 'uninstall') {
      if (current.status === 'absent') return current;
      const app = resolveAppPackage(ID);
      await uninstallApp(app.manifest, getEngineBindings());
    } else {
      await requireActiveAppStoreSubscription();
      if (action === 'update' && current.status !== 'installed') throw Object.assign(new Error('Install or repair AI Trader before updating it.'), { status: 409 });
      const app = await resolveInstallPackage(ID, { force: action === 'update' });
      if (action === 'update' && app.manifest.version === current.version) return current;
      await installApp({ manifest: app.manifest, packageDir: app.packageDir, bindings: getEngineBindings(), provenance: { trust: app.trust, archiveSha256: app.archiveSha256, repository: app.repository } });
    }
    return readAppInstallState(ID);
  } finally { global.__aiTraderPackageBusy = false; }
}
