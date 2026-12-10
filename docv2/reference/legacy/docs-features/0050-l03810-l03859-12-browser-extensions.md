## 12. Browser extensions

The native browser includes a Chrome-extension compatibility layer. Users can:

- install unpacked extensions;
- import ZIP or CRX packages;
- import allowlisted/validated Chrome Web Store packages;
- enable, disable, reload, remove, and inspect extensions;
- pin/trigger toolbar actions and open extension popups/options;
- view runtime/service-worker state and bounded logs; and
- use developer bridge actions to inspect, probe/evaluate, sync a local source
  copy into the runtime copy, and reload.

The controller emulates parts of `chrome.tabs`, `chrome.windows`, navigation,
cookies, context menus, action badges, alarms, desktop notifications, offscreen
documents, permission-checked tab capture, and service-worker behavior that
Electron does not provide automatically for custom `WebContentsView` tabs.
Toolbar actions without `default_popup` retain Chrome semantics: Cortex dispatches
`chrome.action.onClicked` in the MV3 service worker, and extension-created tabs
open or focus as full-page Cortex Browser tabs. The worker bridge reuses the CDP
session supplied by auto-attach, resumes paused workers before runtime injection,
recovers once from a stale session instead of silently leaving the icon inert,
and returns asynchronous action results out-of-band so extension bridge calls
cannot deadlock the worker evaluation that initiated them.
On macOS, extension action popups opened while Cortex is full screen float above
the workspace without becoming child windows of it. This
keeps the workspace visible when an extension closes its popup or opens an
onboarding tab.
AI Trader receives its reviewed payload from a separate App Store package
(requires Cortex App API 1.16). Install/update/repair retain the native risk
disclosure and lifecycle. Update/repair preserve saved data and require active
trading to stop before replacing runtime files; uninstall keeps its existing
explicit account/settings/history erasure policy. Old native install markers
need Install/Repair and do not authorize a bundled runtime fallback.

AI Trader is not exposed as a browser extension. Its reviewed background bundle
runs in an Electron utility process and is excluded from extension loading,
toolbar, management, and developer APIs. A fixed Electron host shim supplies
storage, alarms, notifications, private screenshot persistence, and
TradingView-MCP chart transport without requesting `tabs`, `activeTab`, or
`tabCapture`. The separate native page uses
sender-bound preload IPC and reloads through the real `options.html` entry, so
settings and logout do not depend on Chromium extension storage or a service
worker. Start Trading no longer opens a directory picker or asks for browser
file permission; saved job/history captures use the app-owned screenshot store.

Extension source and runtime copies are deliberately distinct. Source sync is
allowed only for a recorded local-unpacked source and is rejected when paths or
permissions no longer match. Extension pages/workers are untrusted inputs.

