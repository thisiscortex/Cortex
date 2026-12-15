'use strict';

const appLocale = require('./app-locale');

/** The native disclosure and shutdown owner also controls downloaded payload mutations. */
function createAiTraderLifecycle(deps) {
  let busy = false;
  const owner = () => {
    const window = deps.getMainWindow?.();
    return window && !window.isDestroyed() ? window : undefined;
  };
  const conflict = (message) => Object.assign(new Error(message), { code: 'operation_in_progress', status: 409 });
  async function install(action) {
    await deps.requireAccess();
    const current = deps.status();
    if (action === 'install' && current.installed) return current;
    if (action === 'update' && !current.installed) throw new Error('Install or repair AI Trader before updating it.');
    if (deps.hasActiveOperations?.()) throw conflict('Wait for the active AI Trader operation before changing its runtime.');
    const label = action === 'install' ? appLocale.t('traderInstall') : action === 'repair' ? appLocale.t('traderRepair') : appLocale.t('traderUpdate');
    const result = await deps.dialog.showMessageBox(owner(), {
      type: 'warning', buttons: [appLocale.t('btnCancel'), label], cancelId: 0, defaultId: 0,
      message: appLocale.t('traderActionTitle', { action: label }),
      detail: action === 'install'
        ? (deps.installNotice ?? appLocale.t('traderInstallNotice'))
        : appLocale.t('traderUpdateDetail'),
    });
    if (result.response === 0) return { ...current, cancelled: true };
    if (deps.hasActiveOperations?.()) throw conflict('Stop active trading before changing the AI Trader runtime.');
    if (current.installed || current.needsRepair) {
      deps.stopActiveOperations(); deps.analyses.clear(); deps.plans.invalidateAll(); deps.closeWindow();
      await deps.nativeRuntime.destroySocket({ permanent: false });
      await deps.engine.dispose();
    }
    try {
      await deps.packageLifecycle(action);
      deps.verifyPackage();
      deps.nativeInstall.install();
      await deps.engine.start();
    } catch (error) {
      // New installation is never reported active after a failed engine start.
      // Existing data/marker remains available for repair after a replacement failure.
      if (!current.installed && !current.needsRepair) deps.nativeInstall.remove();
      throw error;
    }
    return deps.status();
  }
  async function uninstall() {
    const current = deps.status();
    if (!current.installed && !current.needsRepair) return current;
    const result = await deps.dialog.showMessageBox(owner(), {
      type: 'warning', buttons: [appLocale.t('btnCancel'), appLocale.t('traderUninstallBtn')], cancelId: 0, defaultId: 0,
      message: appLocale.t('traderUninstallTitle'),
      detail: appLocale.t('traderUninstallDetail'),
    });
    if (result.response === 0) return { ...current, cancelled: true };
    deps.stopActiveOperations(); deps.analyses.clear(); deps.plans.invalidateAll(); deps.closeWindow();
    await deps.nativeRuntime.destroySocket({ permanent: true });
    await deps.engine.dispose();
    await deps.packageLifecycle('uninstall');
    try { await deps.api.updateConfig({ reset: true }); } catch { /* established cleanup policy */ }
    deps.nativeInstall.remove();
    try {
      if (deps.internalBrowser.getAppPluginStatus?.('ai-trader')?.installed) await deps.internalBrowser.removeBundledAppPlugin?.('ai-trader');
    } catch { /* legacy extension may already be absent */ }
    for (const store of deps.stores) store.erase();
    deps.removeNativeUi();
    return deps.status();
  }
  return {
    get busy() { return busy; },
    async run(operation) {
      if (operation === 'status') return deps.status();
      if (!['install', 'update', 'repair', 'uninstall'].includes(operation)) throw new Error('Unsupported AI Trader lifecycle action');
      if (busy) throw conflict('Another AI Trader lifecycle operation is running.');
      busy = true;
      // The package step logs itself in the Next process; this records the native
      // steps around it, and a dialog the user declined, which never reach it.
      const log = (message) => deps.appendInstallLog?.('ai-trader', operation === 'repair' ? 'install' : operation, `native ${operation} ${message}`);
      log('started');
      try {
        const result = await (operation === 'uninstall' ? uninstall() : install(operation));
        log(result?.cancelled ? 'cancelled' : 'succeeded');
        return result;
      } catch (error) {
        log(`failed: ${error?.message || String(error)}`);
        throw error;
      } finally { busy = false; }
    },
  };
}
module.exports = { createAiTraderLifecycle };
