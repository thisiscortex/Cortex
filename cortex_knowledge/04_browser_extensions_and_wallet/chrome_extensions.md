# Chrome Extension MV3 Architecture & Runtime Shims

> **Wikilinks**: [[INDEX]] | [[internal_browser]] | [[agent_wallet]]  
> **Tags**: `#browser/extension` `#browser/mv3` `#service-worker` `#chrome-api`

## 1. Overview & Purpose
Cortex supports installing and running **Chrome Extensions Manifest V3 (MV3)** directly within the embedded Electron `WebContentsView` browser partition.

Because Electron lacks native 100% support for Chrome Extension MV3 Background Service Workers out of the box, Cortex incorporates a **Service Worker Shim** and **Extension Preload Bridges** to emulate APIs including `chrome.runtime`, `chrome.tabs`, `chrome.storage`, `chrome.action`, `chrome.notifications`, and `chrome.alarms`.

---

## 2. Extension Architecture & Service Worker Shim

```mermaid
flowchart TD
    subgraph Storage["Extension Storage & Directory"]
        ExtensionMeta["cortex-meta.json (Import Provenance)"]
        ExtensionFiles["MV3 Manifest, Content Scripts, Popup HTML"]
    end

    subgraph Emulation["Service Worker Emulation Engine"]
        ShimInjector["electron/extension-shims/mv3-service-worker-shim.js"]
        BadgePreload["electron/extension-badge-preload.js"]
        BadgePreloadSW["electron/extension-badge-preload-sw.js"]
    end

    subgraph BrowserPartition["Electron Browser Partition"]
        Partition["persist:cortex-internal-browser-native"]
        InternalBrowserMain["electron/internal-browser-main.js"]
    end

    ExtensionFiles --> InternalBrowserMain
    InternalBrowserMain --> ShimInjector
    ShimInjector -->|Emulate listeners & alarms| Partition
    InternalBrowserMain --> BadgePreload
```

### Key Technical Mechanisms:
1. **Manifest V3 Service Worker Shim**:
   - [`electron/extension-shims/mv3-service-worker-shim.js`](file://<repo-root>/electron/extension-shims/mv3-service-worker-shim.js) is injected into extension worker environments.
   - Preserves registered event listeners (`chrome.notifications.onClicked`, `chrome.alarms.onAlarm`) across worker idle/wake cycles.

2. **Extension Management & Provenance**:
   - Extensions reside under `extensions/` within Cortex's Extension Directory.
   - Each extension stores a `cortex-meta.json` recording installation date, source URL, and version.

3. **Extension Badge & Popup Rendering**:
   - [`electron/extension-badge-preload.js`](file://<repo-root>/electron/extension-badge-preload.js) renders badge counts and colors on extension icons in the Internal Browser toolbar.

---

## 3. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Extension Manager Domain | [`lib/browser-extensions.ts`](file://<repo-root>/lib/browser-extensions.ts) | `listBrowserExtensions()`, manages discovery and metadata. |
| Browser Main Extensions | [`electron/internal-browser-main.js`](file://<repo-root>/electron/internal-browser-main.js) | Loads extensions into Electron Session, handles popups. |
| MV3 Worker Shim | [`electron/extension-shims/mv3-service-worker-shim.js`](file://<repo-root>/electron/extension-shims/mv3-service-worker-shim.js) | Manifest V3 compatibility shim for worker environments. |
| Badge Preload UI | [`electron/extension-badge-preload.js`](file://<repo-root>/electron/extension-badge-preload.js) | Extension badge handling for extension pages. |
| Badge Preload SW | [`electron/extension-badge-preload-sw.js`](file://<repo-root>/electron/extension-badge-preload-sw.js) | Badge handling in emulated service-worker contexts. |

---

## 4. Supported Chrome APIs

- `chrome.runtime`: `sendMessage`, `onMessage`, `getURL`, `getManifest`.
- `chrome.storage`: `storage.local`, `storage.sync` (mapped to local file storage).
- `chrome.tabs`: `query`, `create`, `update`, `remove`, `sendMessage`.
- `chrome.action` / `chrome.browserAction`: `setBadgeText`, `setBadgeBackgroundColor`, `onClicked`.
- `chrome.alarms`: `create`, `clear`, `onAlarm`.

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Syntax check for Worker Shim
node --check electron/extension-shims/mv3-service-worker-shim.js

# 3. Test Extension installation in Electron Dev
bun run electron:dev
```
