'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  extensionPopupFallbackMode,
  extensionPopupPresentation,
} = require('./extension-popup-lifecycle');

test('toolbar popup keeps compact Chrome-style dismissal behavior', () => {
  assert.deepEqual(extensionPopupPresentation({
    mode: 'popup',
    parentBounds: { x: 100, y: 200, width: 1200, height: 800 },
    iconRect: null,
  }), {
    width: 380,
    height: 500,
    x: 510,
    y: 260,
    frame: false,
    alwaysOnTop: true,
    dismissOnBlur: true,
    attachBadgeBridge: true,
    resizeToContent: true,
  });
});

test('app-owned MetaMask fallback becomes a framed persistent parent window', () => {
  assert.deepEqual(extensionPopupPresentation({
    mode: 'full-page',
    parentBounds: { x: 20, y: 40, width: 1320, height: 880 },
  }), {
    width: 980,
    height: 760,
    x: 190,
    y: 100,
    frame: true,
    alwaysOnTop: false,
    dismissOnBlur: false,
    attachBadgeBridge: false,
    resizeToContent: false,
  });
  assert.equal(extensionPopupFallbackMode({
    closedByBlur: false,
    openedTab: false,
    popupShownAt: 1_000,
    now: 2_000,
    hasExtension: true,
    hasHomePage: true,
    hasParentWindow: true,
  }), 'parent-window');
});

test('app-owned compact approval popup has a close control and restores normal blur dismissal', () => {
  const presentation = extensionPopupPresentation({
    mode: 'popup',
    appOwned: true,
    parentBounds: { x: 100, y: 200, width: 1200, height: 800 },
  });
  assert.equal(presentation.frame, true);
  assert.equal(presentation.dismissOnBlur, true);
  assert.equal(presentation.attachBadgeBridge, true);
});

test('toolbar fallback remains a browser tab and deliberate blur never falls back', () => {
  const base = {
    openedTab: false,
    popupShownAt: 1_000,
    now: 2_000,
    hasExtension: true,
    hasHomePage: true,
  };
  assert.equal(extensionPopupFallbackMode({ ...base, closedByBlur: false, hasParentWindow: false }), 'browser-tab');
  assert.equal(extensionPopupFallbackMode({ ...base, closedByBlur: true, hasParentWindow: true }), null);
});
