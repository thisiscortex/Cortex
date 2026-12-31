'use strict';

// Which of Cortex's windows hold its own pages: the ones read_ui can operate and
// that take no OS input. The Jarvis HUD and the pet are not among them.
const LOCAL_PAGE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;
const NOT_OPERATED = /[?&](mode=jarvis|cortexWindow=pet)(&|$)/;

const isCortexPage = (url) => LOCAL_PAGE.test(url || '') && !NOT_OPERATED.test(url);

const usable = (window) => !window.isDestroyed() && window.isVisible() && !window.isMinimized();

/**
 * Pages other than the main window's: app windows and chat popups, with the views
 * inside them. The main window's own views are the Internal Browser and its kin.
 */
function listSurfaces(windows, main) {
  const surfaces = [];
  for (const window of windows) {
    if (window === main || !usable(window)) continue;
    const views = (window.contentView?.children || []).map((view) => view.webContents);
    for (const contents of [window.webContents, ...views]) {
      if (!contents || contents.isDestroyed() || !isCortexPage(contents.getURL())) continue;
      surfaces.push({ id: contents.id, title: String(contents.getTitle() || window.getTitle() || 'Cortex').slice(0, 80), contents, window });
    }
  }
  return surfaces;
}

/** Screen rectangles that must not take OS clicks. */
function ownBounds(windows) {
  return windows
    .filter((window) => usable(window) && isCortexPage(window.webContents.getURL()))
    .map((window) => window.getBounds());
}

module.exports = { isCortexPage, listSurfaces, ownBounds };
