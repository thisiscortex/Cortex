'use strict';

function isLiveWindow(window) {
  return !!window && typeof window.isDestroyed === 'function' && !window.isDestroyed();
}

function revealWindow(window) {
  if (typeof window.isMinimized === 'function' && window.isMinimized()) window.restore?.();
  if (typeof window.isVisible === 'function' && !window.isVisible()) window.show?.();
  window.focus?.();
  return window;
}

/**
 * Returns one serialized workspace recovery action. A still-live workspace is
 * brought forward; an absent or destroyed one is created exactly once even if
 * a Dock activation and a desktop-pet press arrive together.
 */
function createMainWindowRecovery({ getMainWindow, createWindow }) {
  if (typeof getMainWindow !== 'function' || typeof createWindow !== 'function') {
    throw new Error('Main window recovery requires getMainWindow and createWindow functions.');
  }

  let createPromise = null;

  async function ensureMainWindowVisible() {
    let window = getMainWindow();
    // createWindow assigns the BrowserWindow before loadURL settles. Wait for
    // that in-flight creation rather than reporting a half-loaded window as
    // recovered to a second Dock activation or pet press.
    if (isLiveWindow(window) && !createPromise) return { window: revealWindow(window), created: false };

    if (!createPromise) {
      createPromise = Promise.resolve()
        .then(() => createWindow())
        .finally(() => { createPromise = null; });
    }
    await createPromise;

    window = getMainWindow();
    if (!isLiveWindow(window)) {
      throw new Error('Cortex workspace window was not available after recovery.');
    }
    return { window: revealWindow(window), created: true };
  }

  return { ensureMainWindowVisible };
}

module.exports = { createMainWindowRecovery, isLiveWindow, revealWindow };
