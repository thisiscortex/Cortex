// Injected into extension background service workers via registerPreloadScript({ type: 'service-worker' }).
//
// NOTE: This preload runs in a Node.js realm that is ISOLATED from the extension SW's
// JavaScript world. globalThis.chrome is not accessible here — Chromium's extension
// security model prevents the two contexts from sharing globals. As a result, this
// preload cannot intercept chrome.action.setBadgeText calls from the background SW.
//
// The file is kept so that the service-worker preload path is registered and ready
// if Electron exposes a way to bridge the two contexts in a future version.
(function () {
  // Nothing to do: chrome.* is not accessible from this preload context.
})();
