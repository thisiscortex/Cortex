'use strict';

const { bindWalletBackedAppWindow } = require('./wallet-backed-app-renderer-guard');

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function requiredText(value, label) {
  const text = String(value || '').trim();
  if (!text || text.length > 120) throw new Error(`${label} is required.`);
  return text;
}

function createMetaMaskWalletHost(internalBrowser, { browserName = 'W3I Browser' } = {}) {
  const requiredMethods = [
    'extensionPartition',
    'getMetaMaskExtensionStatus',
    'installMetaMaskExtension',
    'enableMetaMaskExtension',
    'reloadMetaMaskExtension',
    'openMetaMaskInstallPage',
    'openMetaMaskExtensionPopup',
  ];
  if (!internalBrowser || requiredMethods.some((method) => typeof internalBrowser[method] !== 'function')) {
    throw new Error('MetaMask wallet host requires the internal browser extension owner.');
  }

  return Object.freeze({
    providerName: 'MetaMask',
    browserName: requiredText(browserName, 'Wallet browser name'),
    partition: () => internalBrowser.extensionPartition(),
    status: () => internalBrowser.getMetaMaskExtensionStatus(),
    install: () => internalBrowser.installMetaMaskExtension(),
    enable: () => internalBrowser.enableMetaMaskExtension(),
    reload: () => internalBrowser.reloadMetaMaskExtension(),
    openSetup: () => internalBrowser.openMetaMaskInstallPage(),
    openApproval: (parentWindow) => internalBrowser.openMetaMaskExtensionPopup(parentWindow),
  });
}

function createChromeWebStoreWalletHost(internalBrowser, {
  browserName = 'W3I Browser',
  extensionId,
  providerName,
  storeUrl,
} = {}) {
  const requiredMethods = [
    'extensionPartition',
    'getChromeWebStoreExtensionStatus',
    'installChromeWebStoreExtension',
    'enableChromeWebStoreExtension',
    'reloadChromeWebStoreExtension',
    'openChromeWebStoreExtensionInstallPage',
    'openChromeWebStoreExtensionPopup',
  ];
  if (!internalBrowser || requiredMethods.some((method) => typeof internalBrowser[method] !== 'function')) {
    throw new Error('Chrome Web Store wallet host requires the internal browser extension owner.');
  }
  const normalizedProviderName = requiredText(providerName, 'Wallet provider name');
  const normalizedExtensionId = String(extensionId || '').trim().toLowerCase();
  if (!/^[a-p]{32}$/.test(normalizedExtensionId)) throw new Error('Wallet extension id is invalid.');
  let normalizedStoreUrl;
  try { normalizedStoreUrl = new URL(String(storeUrl || '')); } catch {
    throw new Error('Wallet extension store URL is invalid.');
  }
  if (
    normalizedStoreUrl.protocol !== 'https:'
    || normalizedStoreUrl.hostname !== 'chromewebstore.google.com'
    || normalizedStoreUrl.username
    || normalizedStoreUrl.password
    || normalizedStoreUrl.hash
    || !normalizedStoreUrl.pathname.toLowerCase().endsWith(`/${normalizedExtensionId}`)
  ) {
    throw new Error('Wallet extension store URL must match its fixed Chrome Web Store id.');
  }
  const fixedUrl = normalizedStoreUrl.toString();

  return Object.freeze({
    providerName: normalizedProviderName,
    browserName: requiredText(browserName, 'Wallet browser name'),
    partition: () => internalBrowser.extensionPartition(),
    status: () => internalBrowser.getChromeWebStoreExtensionStatus(normalizedExtensionId, normalizedProviderName),
    install: () => internalBrowser.installChromeWebStoreExtension(normalizedExtensionId, fixedUrl, normalizedProviderName),
    enable: () => internalBrowser.enableChromeWebStoreExtension(normalizedExtensionId, normalizedProviderName),
    reload: () => internalBrowser.reloadChromeWebStoreExtension(normalizedExtensionId, normalizedProviderName),
    openSetup: () => internalBrowser.openChromeWebStoreExtensionInstallPage(normalizedExtensionId, fixedUrl),
    openApproval: (parentWindow) => internalBrowser.openChromeWebStoreExtensionPopup(normalizedExtensionId, normalizedProviderName, parentWindow),
  });
}

/**
 * Reusable connection policy for a sandboxed app that relies on an injected
 * extension wallet. The caller still owns its fixed IPC channels, BrowserWindow,
 * runtime origin, and product lifecycle. This layer owns only wallet readiness,
 * the persistent extension partition, and sender-bound approval popup display.
 */
function createWalletBackedAppConnection({
  appName,
  dialog,
  getOwnerWindow,
  walletHost,
  errorCodes = {},
}) {
  const normalizedAppName = requiredText(appName, 'Wallet-backed app name');
  if (typeof dialog?.showMessageBox !== 'function') {
    throw new Error('Wallet-backed app connection requires a native dialog owner.');
  }
  const requiredWalletMethods = ['partition', 'status', 'install', 'enable', 'reload', 'openSetup', 'openApproval'];
  if (!walletHost || requiredWalletMethods.some((method) => typeof walletHost[method] !== 'function')) {
    throw new Error('Wallet-backed app connection requires a complete wallet host adapter.');
  }

  const providerName = requiredText(walletHost.providerName, 'Wallet provider name');
  const browserName = requiredText(walletHost.browserName, 'Wallet browser name');
  const partitionInvalidCode = errorCodes.partitionInvalid || 'WALLET_BACKED_APP_PARTITION_INVALID';
  const unavailableCode = errorCodes.unavailable || 'WALLET_BACKED_APP_PROVIDER_UNAVAILABLE';
  const approvalForbiddenCode = errorCodes.approvalForbidden || 'WALLET_BACKED_APP_APPROVAL_FORBIDDEN';
  const ownerWindow = () => {
    const owner = getOwnerWindow?.();
    return owner && !owner.isDestroyed?.() ? owner : undefined;
  };

  function partition() {
    const value = String(walletHost.partition() || '');
    if (!value.startsWith('persist:')) {
      throw coded(partitionInvalidCode, `${browserName} wallet storage is unavailable.`);
    }
    return value;
  }

  async function ensureReady() {
    let wallet = await walletHost.status();
    if (wallet?.ready) return { ready: true };
    const changed = true;

    if (!wallet?.installed) {
      try {
        wallet = await walletHost.install();
      } catch (error) {
        if (Number(error?.status) === 409 || /cancelled/i.test(String(error?.message || ''))) {
          return { ready: false, outcome: 'cancelled' };
        }
        const fallback = await dialog.showMessageBox(ownerWindow(), {
          type: 'error',
          buttons: ['Cancel', 'Open setup page'],
          cancelId: 0,
          defaultId: 1,
          message: `${browserName} could not install ${providerName} automatically`,
          detail:
            `${String(error?.message || 'The extension installer failed.').slice(0, 300)}\n\n`
            + `Open the official listing in ${browserName}, then retry through its extension manager.`,
        });
        if (fallback.response === 1) {
          await walletHost.openSetup();
          return { ready: false, outcome: 'setup-opened' };
        }
        return { ready: false, outcome: 'cancelled' };
      }
    } else if (!wallet.enabled) {
      const choice = await dialog.showMessageBox(ownerWindow(), {
        type: 'info',
        buttons: ['Cancel', `Enable ${providerName}`],
        cancelId: 0,
        defaultId: 1,
        message: `Enable ${providerName} in ${browserName}?`,
        detail:
          `${normalizedAppName} uses the existing ${browserName} ${providerName} vault. `
          + 'Enabling the extension does not expose recovery material or bypass wallet approval prompts.',
      });
      if (choice.response === 0) return { ready: false, outcome: 'cancelled' };
      wallet = await walletHost.enable();
    } else {
      const choice = await dialog.showMessageBox(ownerWindow(), {
        type: 'warning',
        buttons: ['Cancel', `Reload ${providerName}`],
        cancelId: 0,
        defaultId: 1,
        message: `${providerName} needs to be reloaded`,
        detail:
          `${providerName} is installed and enabled in ${browserName} but is not currently loaded. `
          + `Reload it before ${normalizedAppName} opens.`,
      });
      if (choice.response === 0) return { ready: false, outcome: 'cancelled' };
      wallet = await walletHost.reload();
    }

    if (!wallet?.ready) {
      throw coded(unavailableCode, `${providerName} is not ready in ${browserName}.`);
    }
    return { ready: true, changed };
  }

  async function openApproval({ event, productWindow }) {
    if (
      !productWindow
      || productWindow.isDestroyed()
      || event?.sender !== productWindow.webContents
    ) {
      throw coded(
        approvalForbiddenCode,
        `Only the open ${normalizedAppName} window can show its ${providerName} approval.`,
      );
    }
    const wallet = await walletHost.status();
    if (!wallet?.ready) {
      throw coded(unavailableCode, `${providerName} is not ready in ${browserName}.`);
    }
    // Idempotent safety net for future adapters. Current controllers bind at
    // window creation so the guard is present before the first Connect click.
    bindWalletBackedAppWindow(productWindow);
    return walletHost.openApproval(productWindow);
  }

  return Object.freeze({
    partition,
    status: () => walletHost.status(),
    ensureReady,
    openApproval,
    bindWindow: (productWindow) => bindWalletBackedAppWindow(productWindow),
  });
}

function createMetaMaskBackedAppConnection({
  appName,
  browserName = 'W3I Browser',
  dialog,
  errorCodePrefix,
  errorCodes,
  getOwnerWindow,
  internalBrowser,
}) {
  const prefix = String(errorCodePrefix || '').trim();
  if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(prefix)) {
    throw new Error('MetaMask-backed app error code prefix must use uppercase letters, numbers, and underscores.');
  }
  return createWalletBackedAppConnection({
    appName,
    dialog,
    getOwnerWindow,
    walletHost: createMetaMaskWalletHost(internalBrowser, { browserName }),
    errorCodes: {
      partitionInvalid: `${prefix}_WALLET_PARTITION_INVALID`,
      unavailable: `${prefix}_METAMASK_UNAVAILABLE`,
      approvalForbidden: `${prefix}_POPUP_FORBIDDEN`,
      ...errorCodes,
    },
  });
}

function createChromeWebStoreBackedAppConnection({
  appName,
  browserName = 'W3I Browser',
  dialog,
  errorCodePrefix,
  errorCodes,
  extensionId,
  getOwnerWindow,
  internalBrowser,
  providerName,
  storeUrl,
}) {
  const prefix = String(errorCodePrefix || '').trim();
  if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(prefix)) {
    throw new Error('Wallet-backed app error code prefix must use uppercase letters, numbers, and underscores.');
  }
  return createWalletBackedAppConnection({
    appName,
    dialog,
    getOwnerWindow,
    walletHost: createChromeWebStoreWalletHost(internalBrowser, {
      browserName,
      extensionId,
      providerName,
      storeUrl,
    }),
    errorCodes: {
      partitionInvalid: `${prefix}_WALLET_PARTITION_INVALID`,
      unavailable: `${prefix}_PROVIDER_UNAVAILABLE`,
      approvalForbidden: `${prefix}_POPUP_FORBIDDEN`,
      ...errorCodes,
    },
  });
}

module.exports = {
  createChromeWebStoreBackedAppConnection,
  createChromeWebStoreWalletHost,
  createMetaMaskBackedAppConnection,
  createMetaMaskWalletHost,
  createWalletBackedAppConnection,
};
