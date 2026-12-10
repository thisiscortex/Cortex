'use strict';

const POPUP_WIDTH = 380;
const POPUP_HEIGHT = 500;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

function extensionPopupPresentation({ mode = 'popup', parentBounds, iconRect = null, appOwned = false }) {
  const bounds = parentBounds || { x: 0, y: 0, width: POPUP_WIDTH, height: POPUP_HEIGHT };
  if (mode === 'full-page') {
    const width = Math.min(980, Math.max(380, bounds.width - 40));
    const height = Math.min(760, Math.max(500, bounds.height - 40));
    return {
      width,
      height,
      x: Math.round(bounds.x + Math.max(0, bounds.width - width) / 2),
      y: Math.round(bounds.y + Math.max(0, bounds.height - height) / 2),
      frame: true,
      alwaysOnTop: false,
      dismissOnBlur: false,
      attachBadgeBridge: false,
      resizeToContent: false,
    };
  }

  const iconX = Number(iconRect?.x);
  const iconY = Number(iconRect?.y);
  const iconW = Number(iconRect?.width);
  const iconH = Number(iconRect?.height);
  const x = Number.isFinite(iconX) && Number.isFinite(iconY)
    ? iconX - (POPUP_WIDTH - (Number.isFinite(iconW) ? iconW : 24))
    : Math.round(bounds.x + Math.max(0, bounds.width - POPUP_WIDTH) / 2);
  const y = Number.isFinite(iconY)
    ? iconY + (Number.isFinite(iconH) ? iconH : 0) + 4
    : Math.round(bounds.y + 60);
  return {
    width: POPUP_WIDTH,
    height: POPUP_HEIGHT,
    x: clamp(x, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - POPUP_WIDTH)),
    y: clamp(y, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - POPUP_HEIGHT)),
    frame: appOwned,
    alwaysOnTop: true,
    dismissOnBlur: true,
    attachBadgeBridge: true,
    resizeToContent: true,
  };
}

function extensionPopupFallbackMode({
  closedByBlur,
  openedTab,
  popupShownAt,
  now,
  hasExtension,
  hasHomePage,
  hasParentWindow,
}) {
  const selfClosedFast = !closedByBlur
    && !openedTab
    && popupShownAt > 0
    && now - popupShownAt < 2_500;
  if (!selfClosedFast || !hasExtension || !hasHomePage) return null;
  return hasParentWindow ? 'parent-window' : 'browser-tab';
}

module.exports = {
  extensionPopupFallbackMode,
  extensionPopupPresentation,
};
