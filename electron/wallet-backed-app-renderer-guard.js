'use strict';

const boundWebContents = new WeakSet();

function isWalletRequestPendingMessage(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return /wallet_requestPermissions/i.test(text)
    && /already pending/i.test(text)
    && /origin/i.test(text);
}

// This function is stringified and executed in the wallet-backed app's main
// world. Keep it self-contained: it cannot close over module variables.
function installWalletBackedAppMainWorldGuard(targetWindow) {
  if (!targetWindow || targetWindow.__w3iWalletRequestGuardInstalled === true) return false;
  Object.defineProperty(targetWindow, '__w3iWalletRequestGuardInstalled', {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });
  const originalAlert = typeof targetWindow.alert === 'function'
    ? targetWindow.alert.bind(targetWindow)
    : null;
  targetWindow.alert = (message) => {
    const text = String(message || '').replace(/\s+/g, ' ').trim();
    const duplicatePending = /wallet_requestPermissions/i.test(text)
      && /already pending/i.test(text)
      && /origin/i.test(text);
    if (!duplicatePending) return originalAlert?.(message);
    try {
      const EventConstructor = targetWindow.CustomEvent;
      if (typeof EventConstructor === 'function' && typeof targetWindow.dispatchEvent === 'function') {
        targetWindow.dispatchEvent(new EventConstructor('w3i:wallet-request-pending', {
          detail: { method: 'wallet_requestPermissions' },
        }));
      }
    } catch {
      // The alert still stays suppressed if an app replaced CustomEvent.
    }
    return undefined;
  };
  return true;
}

const WALLET_BACKED_APP_GUARD_SOURCE = `(${installWalletBackedAppMainWorldGuard.toString()})(window)`;

function bindWalletBackedAppWindow(productWindow, logger = console) {
  const webContents = productWindow?.webContents;
  if (
    !productWindow
    || typeof productWindow.isDestroyed !== 'function'
    || !webContents
    || typeof webContents.on !== 'function'
    || typeof webContents.executeJavaScript !== 'function'
  ) {
    throw new Error('Wallet-backed app request guard requires a live BrowserWindow.');
  }
  if (boundWebContents.has(webContents)) return false;
  boundWebContents.add(webContents);
  const install = () => {
    if (productWindow.isDestroyed()) return;
    void webContents.executeJavaScript(WALLET_BACKED_APP_GUARD_SOURCE, true).catch((error) => {
      logger.warn?.('[wallet-backed-app] Could not install the duplicate-request dialog guard.', error?.message || String(error));
    });
  };
  webContents.on('dom-ready', install);
  productWindow.once?.('closed', () => {
    webContents.removeListener?.('dom-ready', install);
    boundWebContents.delete(webContents);
  });
  return true;
}

module.exports = {
  WALLET_BACKED_APP_GUARD_SOURCE,
  bindWalletBackedAppWindow,
  installWalletBackedAppMainWorldGuard,
  isWalletRequestPendingMessage,
};
