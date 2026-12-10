'use strict';

/**
 * Builds the native options for Web3Intelligence's primary workspace window.
 *
 * Electron treats an explicitly supplied `show: undefined` as falsy. Keep the
 * property absent for normal launches so the BrowserWindow default (`true`) is
 * preserved; only the Windows release-smoke harness starts hidden.
 */
function buildMainWindowOptions({ preloadPath, productId, hideForWindowsReleaseSmoke = false, platform = process.platform }) {
  if (typeof preloadPath !== 'string' || !preloadPath) {
    throw new Error('Main window options require a preload path.');
  }
  if (typeof productId !== 'string' || !productId) {
    throw new Error('Main window options require a product id.');
  }

  return {
    width: 1280,
    height: 860,
    title: 'Web3Intelligence',
    ...(platform === 'darwin' ? {
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 14, y: 19 },
    } : {}),
    ...(hideForWindowsReleaseSmoke ? { show: false } : {}),
    backgroundColor: '#111111',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true,
      // The trusted preload loads the product-owned registry from local source.
      // Keep Node unavailable to the renderer, but do not sandbox this preload
      // into Electron's limited require shim.
      sandbox: false,
      preload: preloadPath,
      // Renderer/preload process environments can differ from Electron main.
      // Carry the already-resolved profile identity explicitly and immutably.
      additionalArguments: [
        `--app-product-id=${productId}`,
        ...(platform === 'darwin' ? ['--cortex-integrated-titlebar'] : []),
      ],
    },
  };
}

module.exports = { buildMainWindowOptions };
