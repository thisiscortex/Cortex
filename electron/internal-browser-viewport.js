'use strict';

// An agent-set layout width, independent of how narrow the browser panel is.
// The page lays out at `width` CSS px and is scaled down to fit the native view,
// so content a site hides on narrow screens stays readable through the MCP.

const MIN_WIDTH = 320;
const MAX_WIDTH = 3840;

function viewportError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function scaledViewport(width, bounds) {
  const boundsWidth = Number(bounds?.width) || width;
  const boundsHeight = Number(bounds?.height) || 0;
  const scale = Math.min(1, boundsWidth / width);
  return { width, height: Math.max(1, Math.round(boundsHeight / scale)), scale };
}

function createInternalBrowserViewport({ ensureDebugger }) {
  async function send(page, method, params) {
    ensureDebugger(page);
    if (!page.webContents.debugger.isAttached()) {
      throw viewportError('Cortex Browser DevTools detached. Close native DevTools and retry.', 409);
    }
    await page.webContents.debugger.sendCommand(method, params);
  }

  async function apply(page, { force = false } = {}) {
    const current = page?.viewportOverride;
    if (!current || page.webContents.isDestroyed() || !page.view) return;
    const next = scaledViewport(current.width, page.view.getBounds());
    if (!force && next.height === current.height && next.scale === current.scale) return;
    page.viewportOverride = next;
    await send(page, 'Emulation.setDeviceMetricsOverride', {
      width: next.width,
      height: next.height,
      deviceScaleFactor: 0,
      mobile: false,
      scale: next.scale,
    });
  }

  async function set(page, value) {
    const width = Math.round(Number(value));
    if (!Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
      throw viewportError(`width must be between ${MIN_WIDTH} and ${MAX_WIDTH}.`);
    }
    if (!page.view) throw viewportError('This page has no view to resize.', 409);
    page.viewportOverride = { width };
    try {
      await apply(page, { force: true });
    } catch (error) {
      delete page.viewportOverride;
      throw error;
    }
  }

  async function clear(page) {
    if (!page?.viewportOverride) return;
    delete page.viewportOverride;
    await send(page, 'Emulation.clearDeviceMetricsOverride');
  }

  return { set, clear, apply };
}

module.exports = { createInternalBrowserViewport, scaledViewport, MIN_WIDTH, MAX_WIDTH };
