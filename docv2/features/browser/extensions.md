# Browser extensions

Internal Browser supports reviewed extension install/reload/runtime/popup flows
through Electron-owned shims, partitions and developer APIs. Extension pages do
not receive general Node or host authority.

Owners: extension sections of `electron/internal-browser-main.js`,
`electron/preload.js`, `electron/extension-shims/`, badge preloads,
`lib/browser-extensions.ts`, Internal Browser UI.

Verify: Node syntax plus real install, reload, runtime, popup and log smoke. A
manifest fixture alone does not prove Chromium compatibility.
