# Core Architecture & Runtime Execution Map

> **Wikilinks**: [[INDEX]] | [[data_and_state_management]] | [[theming_and_ui]] | [[local_engines]]  
> **Tags**: `#core/arch` `#core/runtime` `#electron/ipc` `#nextjs` `#process-boundaries`

## 1. Overview & Purpose
Cortex is a local-first desktop application engineered as a hybrid runtime. It combines a React 19 / Next.js 15 App Router frontend with an Electron Main Process (Node.js) and standalone sidecar subprocesses. This architecture delivers a secure, offline-capable workbench driving local LLM agent CLIs (Claude Code, Codex, Antigravity, Grok, Kimi, Local LLM) while hosting embedded browser views, desktop automation, realtime voice pipelines, and financial trading engines.

---

## 2. Four-Layer Architecture & Process Boundaries

```mermaid
flowchart TD
    subgraph L1["Layer 1: Renderer Process (Browser Context)"]
        ReactUI["React 19 UI (SessionsApp.tsx, ChatView.tsx)"]
        PreloadBridge["Preload API (window.claudeSessions via electron/preload.js)"]
    end

    subgraph L2["Layer 2: Next.js HTTP & NDJSON Server (Node.js)"]
        ServerRoutes["App Router Routes (app/api/)"]
        EngineAdapters["Engine Adapters (lib/engines/)"]
        SessionStore["Local Transcripts & State Manager (lib/sessions.ts)"]
    end

    subgraph L3["Layer 3: Electron Main Process (Desktop Runtime)"]
        MainProcess["Electron Main Process (electron/main.js)"]
        NativeViews["WebContentsView Browser Tabs"]
        PTYManager["PTY Terminal Manager (electron/terminal-main.js)"]
        LoopbackBridges["Loopback Bridges (Browser 3221, Computer 3231)"]
    end

    subgraph L4["Layer 4: External Processes & Sidecars"]
        CLIs["Provider Agent CLIs (claude, codex, agy, grok, kimi)"]
        VoiceDaemon["Python STT/TTS Daemons (stt_daemon.py, tts_pocket.py)"]
        MCPServers["MCP Servers (Obsidian, Computer, AI Trader)"]
        Workers["WhatsApp Bot & Cortex Reflex Workers"]
    end

    ReactUI -->|IPC Invoke / Send| PreloadBridge
    PreloadBridge -->|Context Isolated IPC| MainProcess
    ReactUI -->|Fetch REST / Stream NDJSON| ServerRoutes
    ServerRoutes --> EngineAdapters
    EngineAdapters --> CLIs
    MainProcess --> NativeViews
    MainProcess --> PTYManager
    MainProcess --> VoiceDaemon
    ServerRoutes --> MCPServers
    Workers -->|Loopback HTTP API| ServerRoutes
```

### Detailed Layer Responsibilities:

#### 1. Layer 1: React Renderer (`components/`, `app/page.tsx`)
- **Execution Context**: Chromium Browser Window.
- **Responsibilities**: Manages application state, transcript streaming, composer input, dock resizing, overlays, theme switching, and keyboard shortcuts.
- **Entry Points**: [`app/page.tsx`](file://<repo-root>/app/page.tsx) mounts [`components/SessionsApp.tsx`](file://<repo-root>/components/SessionsApp.tsx).

#### 2. Layer 2: Next.js App Router HTTP Server (`app/api/`, `lib/`)
- **Execution Context**: Node.js standalone process.
- **Responsibilities**: Owns REST API endpoints, NDJSON turn streaming, file read/writes, provider process spawning, and MCP tool execution.
- **Standalone Build**: Compiled via Next.js `output: 'standalone'` and copied by [`electron/copy-assets.mjs`](file://<repo-root>/electron/copy-assets.mjs).

#### 3. Layer 3: Electron Main Process (`electron/main.js`)
- **Execution Context**: Electron Main Node.js process.
- **Responsibilities**: Window management (`BrowserWindow`), native browser tab views (`WebContentsView`), native PTY PTY terminal sessions (`node-pty`), system menus, tray, OS permissions, loopback bridge HTTP servers, and macro HUD overlays.

#### 4. Layer 4: Sidecars & External Tools
- **Agent CLIs**: Subprocesses for `claude`, `codex app-server`, `agy`, `grok`, `kimi`.
- **Python Daemons**: STT daemon ([`scripts/stt_daemon.py`](file://<repo-root>/scripts/stt_daemon.py)) and TTS daemon ([`scripts/tts_pocket.py`](file://<repo-root>/scripts/tts_pocket.py)).
- **MCP Servers**: Computer MCP, AI Trader MCP, Native Automation MCP.
- **Sidecar Workers**: WhatsApp Bot ([`bot/index.js`](file://<repo-root>/bot/index.js)) and Cortex Reflex Subscriber ([`subscriber/index.js`](file://<repo-root>/subscriber/index.js)).

---

## 3. Runtime Modes & Execution Sequences

### A. Web Development Mode (`bun run dev`)
- Starts Next.js dev server at `127.0.0.1:3000`.
- Native Electron features (such as `WebContentsView`, native PTY terminal, Gemini/Grok.com web history) fall back to browser library implementations ([`lib/internal-browser.ts`](file://<repo-root>/lib/internal-browser.ts)) or return `WEB_HISTORY_DESKTOP_REQUIRED`.

### B. Electron Development Mode (`bun run electron:dev`)
- Managed by [`scripts/electron-dev.js`](file://<repo-root>/scripts/electron-dev.js).
- Next.js dev server defaults to `127.0.0.1:3100`. Each dev process compiles into a port-scoped directory `.next-dev/<port>/` to prevent build collisions.
- Generates a web-history bridge token shared between Next.js and Electron via environment variables.

### C. Packaged Production Electron Application (`bun run build`)
1. **Next.js Standalone Build**: `bun run build` generates `.next/standalone`.
2. **Asset Copying**: [`electron/copy-assets.mjs`](file://<repo-root>/electron/copy-assets.mjs) copies standalone server assets, bundled scripts, and native node modules into `dist-electron/`.
3. **Symlink Resolution**: [`electron/after-pack.js`](file://<repo-root>/electron/after-pack.js) resolves Bun standalone symlinks resolving outside the bundle before macOS code signing (`codesign --deep --strict`).
4. **Electron Launch Sequence**:
   - `electron/main.js` finds an available port starting at `3210`.
   - Spawns the Next.js standalone server as an Electron `utilityProcess`.
   - Starts Browser loopback bridge (`127.0.0.1:3221+`) and Computer control bridge (`127.0.0.1:3231+`).
   - Waits for Next.js HTTP server readiness check, creates main `BrowserWindow`, and loads `http://127.0.0.1:<port>`.

---

## 4. Primary Implementation Files & Symbol Map

| File | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Main Entry | [`app/page.tsx`](file://<repo-root>/app/page.tsx) | Server render shell, wraps `NativeViewOcclusionProvider`. |
| Main App UI | [`components/SessionsApp.tsx`](file://<repo-root>/components/SessionsApp.tsx) | `SessionsApp` component, workspace layout state, modal coordination, session selection. |
| Electron Main | [`electron/main.js`](file://<repo-root>/electron/main.js) | App lifecycle, `createWindow`, `utilityProcess` server fork, bridge startup, IPC listeners. |
| Preload IPC | [`electron/preload.js`](file://<repo-root>/electron/preload.js) | `contextBridge.exposeInMainWorld('claudeSessions', ...)` API definition. |
| Dev Launcher | [`scripts/electron-dev.js`](file://<repo-root>/scripts/electron-dev.js) | Concurrent launcher for Next.js server and Electron. |
| Asset Copying | [`electron/copy-assets.mjs`](file://<repo-root>/electron/copy-assets.mjs) | Production asset copy script for standalone builds. |
| After Pack Hook | [`electron/after-pack.js`](file://<repo-root>/electron/after-pack.js) | Electron Builder post-pack symlink cleanup and sign verification. |

---

## 5. Protocols & Communication Channels

### A. IPC Channels (`electron/preload.js` -> `electron/main.js`)
- **Terminal**: `terminal.create`, `terminal.write`, `terminal.resize`, `terminal.kill`, `terminal.onData`.
- **Browser**: `browser.createTab`, `browser.closeTab`, `browser.navigate`, `browser.setBounds`, `browser.onTabUpdated`.
- **Voice**: `voice.getConnection`, `voice.install`, `voice.onInstallProgress`.
- **System**: `getAppVersion`, `openExternal`, `showItemInFolder`.

### B. Loopback Bridge Ports & Allocation Rules

| Service | Default Port | Port Allocation Strategy | Environment Variable |
|---|---|---|---|
| Next.js Server (Dev) | `3100` | Scans `3100-3199` for available port | `PORT` |
| Next.js Server (Packaged) | `3210` | Scans `3210-3220` for available port | `PORT` |
| Internal Browser Bridge | `3221` | Scans `3221-3230` for available port | `CORTEX_INTERNAL_BROWSER_PORT` |
| Computer Control Bridge | `3231` | Scans `3231-3240` for available port | `CORTEX_COMPUTER_CONTROL_PORT` |
| AI Trader Internal Bridge | Ephemeral | Dynamic free port with launch token | `AI_TRADER_INTERNAL_PORT` |
| Realtime Voice Bridge | Ephemeral | Dynamic free port with Bearer token | Managed internally |

---

## 6. Edge Cases & Isolation Rules

1. **Native View Occlusion Masking**:
   - Because `WebContentsView` renders on a hardware GPU surface above HTML DOM elements, any React modal or dialog mounting in renderer must register with [`components/NativeViewOcclusion.tsx`](file://<repo-root>/components/NativeViewOcclusion.tsx).
   - Electron Main calculates modal bounding rects and updates `WebContentsView` clip bounds to prevent native tabs from painting over HTML dialogs.

2. **Process Crash Recovery**:
   - If the Next.js `utilityProcess` crashes, Electron Main detects exit codes, logs diagnostics, and attempts up to 3 automatic server restarts before presenting a fatal error window.

---

## 7. Verification & Build Commands

```bash
# 1. Typecheck TypeScript across all workspace files
bunx tsc --noEmit

# 2. Check Node.js syntax for Electron Main
node --check electron/main.js

# 3. Launch Electron Development Environment
bun run electron:dev

# 4. Validate Production Build Packaging
bun run build
```
