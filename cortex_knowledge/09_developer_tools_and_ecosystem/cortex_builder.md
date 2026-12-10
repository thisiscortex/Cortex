# Cortex Builder App Store & Companion Bridge Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[local_engines]] | [[mcp_and_skills_system]]  
> **Tags**: `#tools/builder` `#appstore/builder` `#cortex-builder` `#packaging`

## 1. Overview & Purpose
**Cortex Builder** is an advanced standalone application distributed via the Cortex App Store (source repository: `example-owner/cortex-builder-app`), supporting application packaging, code signing (macOS Developer ID Signing & Apple Notarization), release management (Create Releases / Build DMG), and an embedded development assistant tool **Builder Assistant**.

This document details the App Store installation flow, the **Cortex Builder Companion Bridge** protocol, the embedded `/builder-assistant` side-sheet window, and the **Publish Confirmation Safety Fence**.

---

## 2. Cortex Builder Companion Bridge Architecture

```mermaid
flowchart TD
    subgraph BuilderApp["Cortex Builder App (Independent Electron App)"]
        BuilderMain["Cortex Builder Main Process (cortex-builder-app)"]
        BuilderUI["Builder React Renderer (Develop & Release Tabs)"]
        BuilderMCP["cortex_builder MCP Server"]
    end

    subgraph CortexAppStoreGroup["Cortex App Store & Assistant Side-Sheet"]
        CortexAppStore["Cortex App Store Installer (lib/cortex-builder-installer.ts)"]
        AssistantPage["app/builder-assistant/page.tsx (Embedded WebContents Side-Sheet)"]
        CortexAssistantMain["electron/cortex-builder-assistant-main.js"]
    end

    subgraph Bridges["Dual Loopback Control Bridges"]
        CortexBridge["Cortex Assistant Bridge (HTTP Bearer Token)"]
        BuilderBridge["Builder Control Bridge (HTTP Bearer Token)"]
    end

    CortexAppStore -->|Install App Bundle| BuilderMain
    AssistantPage <-->|Render Shared ChatView| CortexAssistantMain
    CortexAssistantMain <-->|Token-Authenticated Loopback| CortexBridge
    BuilderMCP <-->|Token-Authenticated Loopback| BuilderBridge
    BuilderBridge <--> BuilderMain
    CortexBridge <--> BuilderMain
```

---

## 3. Key Technical & Security Details

1. **Cortex App Store Installation**:
   - [`lib/cortex-builder-installer.ts`](file://<repo-root>/lib/cortex-builder-installer.ts) manages cloning `example-owner/cortex-builder-app` repository into `~/.cortex-ai-sessions/apps/cortex-builder/repository/`, building, and installing the app bundle into `~/Applications/Cortex Builder.app`.

2. **Cortex Builder MCP & Control Bridges**:
   - When Agents handle packaging/release tasks, the `cortex_builder` MCP Server communicates with the Builder Control Bridge.
   - MCP tools include: `get_status`, `list_repositories`, `select_repository`, `get_release_candidate`, `run_preflight`, `request_publish`, `request_retry`, `get_job`, `stop_job`.

3. **Publish Confirmation Safety Fence**:
   - To prevent Agents from autonomously publishing software releases to GitHub without approval, `request_publish` **never publishes directly**.
   - Instead, it creates a short-lived user confirmation prompt in the UI. Users must explicitly click **Publish** on the interface for the release to proceed.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| App Store Installer | [`lib/cortex-builder-installer.ts`](file://<repo-root>/lib/cortex-builder-installer.ts) | `installCortexBuilder()`, `uninstallCortexBuilder()`, manages cloning, building, installing. |
| Builder Assistant Controller | [`electron/cortex-builder-assistant-main.js`](file://<repo-root>/electron/cortex-builder-assistant-main.js) | `createCortexBuilderAssistantWindow()`, Electron Main controller for embedded side-sheet window. |
| Assistant Embedded Page | [`app/builder-assistant/page.tsx`](file://<repo-root>/app/builder-assistant/page.tsx) | `BuilderAssistantPage`, Next.js page rendering development assistant chat interface. |
| Builder MCP Subsystem | [`lib/cortex-builder-mcp.ts`](file://<repo-root>/lib/cortex-builder-mcp.ts) | `getCortexBuilderMcpLauncher()`, registers and resolves MCP launcher for Cortex Builder. |
| App Store Install Route | [`app/api/appstore/install/route.ts`](file://<repo-root>/app/api/appstore/install/route.ts) | HTTP Endpoint for App Store installation actions. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify App Store Installer for Cortex Builder
bun run verify:cortex-builder-appstore

# 3. Verify Cortex Builder MCP integration
bun run verify:cortex-builder-mcp

# 4. Verify Builder Assistant popup UI
bun run verify:cortex-builder-assistant
```
