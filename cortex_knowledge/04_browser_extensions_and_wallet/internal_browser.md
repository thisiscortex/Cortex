# Internal Embedded Browser & DOM Interaction Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[chrome_extensions]] | [[agent_wallet]]  
> **Tags**: `#browser/native` `#browser/occlusion` `#automation/dom` `#recorder`

## 1. Overview & Purpose
Cortex embeds a full-featured **Internal Multi-Tab Browser** enabling Agents to inspect web pages, interact with DOM elements (click, type, scroll, extract content), diagnose Network/Console logs, record and replay DOM interaction macros, and automate credential capture from third-party services (such as Postiz or Voice API Keys).

In Electron environments, the browser utilizes native Chromium `WebContentsView` for maximum performance. In Next.js dev mode, it falls back to [`lib/internal-browser.ts`](file://<repo-root>/lib/internal-browser.ts).

---

## 2. Native WebContentsView & Occlusion Architecture

```mermaid
flowchart TD
    subgraph Renderer["Renderer Component Boundary"]
        BrowserUI["InternalBrowser.tsx (Tab Bar, Navigation, DOM Recorder)"]
        OcclusionProvider["NativeViewOcclusion.tsx (HTML Overlay Tracking)"]
    end

    subgraph IPC["IPC & Bridge Layer"]
        BrowserClient["lib/internal-browser.ts"]
        PreloadIPC["window.claudeSessions.browser via electron/preload.js"]
    end

    subgraph ElectronMain["Electron Main Process"]
        BrowserMain["electron/internal-browser-main.js"]
        NativeView["Chromium WebContentsView (Tab 1, Tab 2...)"]
        OcclusionMask["Occlusion Clip Masks (Clips view when modal mounts)"]
    end

    BrowserUI --> BrowserClient
    BrowserClient -->|IPC / Loopback 3221| BrowserMain
    BrowserMain --> NativeView
    OcclusionProvider -->|Update Bounds & Overlays| BrowserMain
    BrowserMain --> OcclusionMask
```

### Key Technical Mechanisms:
1. **WebContentsView Management**:
   - Embeds native Chromium browser tabs directly into the Electron window.
   - Manages tabs, browsing history (`internal-browser-history.json` - bounded to 5,000 visits), and recorded action scripts (`internal-browser-action-recordings.json` - bounded to 80 recordings, 200 actions each).

2. **Native View Occlusion**:
   - Because `WebContentsView` renders on the GPU layer above HTML DOM, React modals/overlays (such as McpManagerModal, SettingsModal) must register via [`components/NativeViewOcclusion.tsx`](file://<repo-root>/components/NativeViewOcclusion.tsx).
   - Electron Main calculates overlap boundaries and dynamically adjusts clip bounds for `WebContentsView`.

3. **Credential & API Key Automations**:
   - Integrates secure credential capture workflows for Voice TTS (OpenAI/ElevenLabs) and Postiz (Facebook, TikTok, X, LinkedIn, YouTube).
   - Main process enforces origin allowlists and auto-populates keys without exposing secrets to React state or OS clipboard.

---

## 3. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Browser UI Shell | [`components/InternalBrowser.tsx`](file://<repo-root>/components/InternalBrowser.tsx) | Toolbar, tab management, address bar, DOM recorder UI. |
| Browser Client Facade | [`lib/internal-browser.ts`](file://<repo-root>/lib/internal-browser.ts) | `getInternalBrowser()`, client facade for Electron Browser Main or fallback library. |
| Electron Browser Main | [`electron/internal-browser-main.js`](file://<repo-root>/electron/internal-browser-main.js) | Controls `WebContentsView`, native tabs, automation scripts. |
| Browser Preload | [`electron/browser-preload.js`](file://<repo-root>/electron/browser-preload.js) | Preload script injected into pages to track DOM events. |
| View Occlusion | [`components/NativeViewOcclusion.tsx`](file://<repo-root>/components/NativeViewOcclusion.tsx) | `NativeViewOcclusionProvider`, synchronizes overlay bounds between React modals and native views. |
| Postiz Automation | [`electron/postiz-provider-capture.js`](file://<repo-root>/electron/postiz-provider-capture.js) | Provider page automation for capturing App ID / Secrets. |
| Voice Key Automation | [`electron/voice-api-key-automation.js`](file://<repo-root>/electron/voice-api-key-automation.js) | Provider automation for fetching OpenAI/ElevenLabs TTS keys. |

---

## 4. API & DOM Interaction Protocol

- **Navigate**: `POST /api/internal-browser { action: "navigate", url: "https://..." }`
- **Click Element**: `POST /api/internal-browser { action: "click", selector: "#submit-btn" }`
- **Type Text**: `POST /api/internal-browser { action: "type", selector: "#search", text: "Cortex" }`
- **Capture Screenshot**: `GET /api/internal-browser?action=screenshot`

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Syntax check for Browser Main Process
node --check electron/internal-browser-main.js

# 3. Test browser automation in Electron Dev
bun run electron:dev
```
