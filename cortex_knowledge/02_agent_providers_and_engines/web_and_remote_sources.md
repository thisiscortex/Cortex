# Web & Remote Conversation Sources Architecture

> **Wikilinks**: [[INDEX]] | [[local_engines]] | [[architecture_and_runtime]]  
> **Tags**: `#agent/web` `#agent/sources` `#claude-ai` `#chatgpt` `#gemini` `#grok-web` `#cowork`

## 1. Overview & Purpose
Beyond the 6 Local Engine Providers, Cortex integrates 5 **Web/Desktop Conversation Sources**: `Claude.ai`, `ChatGPT/Codex Web`, `Gemini`, `Grok.com`, and `Cowork`.

These sources allow users to browse cloud chat histories, send messages to existing private web threads, perform search across historic web chats, or archive and convert a web thread into a local CLI agent session via **Continue in CLI** ([`lib/conversation-project.ts`](file://<repo-root>/lib/conversation-project.ts)).

---

## 2. Web Source Capabilities Matrix

| Source | History Read | Send / Continue | File Attachments | Local Tools / Git | Continue in CLI |
|---|---|---|---|---|---|
| **Claude.ai** | Yes | Yes | Proxy Upload | No | Archive -> Convert to any Local CLI engine |
| **ChatGPT/Codex Web** | Yes | Yes | Proxy Upload | No | Archive -> Convert to any Local CLI engine |
| **Gemini Web** | Yes (Latest 100 chats) | Existing-thread text only | No | No | Export text chat via Electron Bridge |
| **Grok.com Web** | Yes (Latest 100 chats) | Existing-thread text only | No | No | Export text chat via Electron Bridge |
| **Cowork** | Yes (Audit history) | No (Read-only) | Read Audit only | No | No |

---

## 3. Web History Bridge & Architecture

```mermaid
flowchart TD
    subgraph Renderer["Renderer Layer"]
        Popup["WebConversationPopup.tsx"]
        GlobalSearch["GlobalSearch.tsx"]
        SearchHook["useConversationSearch.ts"]
    end

    subgraph NextServer["Next.js Layer"]
        BridgeClient["lib/web-conversation-bridge.ts"]
        ClaudeRoute["app/api/claude/"]
        CodexRoute["app/api/codex/"]
        GeminiRoute["app/api/gemini/"]
        GrokRoute["app/api/grok/"]
    end

    subgraph NativeElectron["Electron Native Layer"]
        WebMain["electron/web-conversation-main.js"]
        ChromiumSession["persist:cortex-internal-browser-native (Cookies/Auth)"]
    end

    subgraph RemoteEndpoints["Private Web Endpoints"]
        ClaudeAI["Claude.ai Private API"]
        ChatGPT["ChatGPT / Codex Web API"]
        GeminiAPI["Gemini Private API"]
        GrokAPI["Grok.com Private API"]
    end

    Popup -->|Fetch REST| GeminiRoute
    Popup -->|Fetch REST| GrokRoute
    GlobalSearch --> SearchHook
    SearchHook --> ClaudeRoute
    SearchHook --> CodexRoute

    ClaudeRoute --> BridgeClient
    CodexRoute --> BridgeClient
    GeminiRoute --> BridgeClient
    GrokRoute --> BridgeClient

    BridgeClient -->|Loopback Bearer Token| WebMain
    WebMain -->|Uses Chromium Partition Cookies| ChromiumSession
    ChromiumSession -->|Authenticated HTTP Requests| RemoteEndpoints
```

### Web Bridge Mechanism:
1. **Credential Containment**:
   - Private web APIs for Gemini and Grok.com require Session Cookies. Electron Main Process ([`electron/web-conversation-main.js`](file://<repo-root>/electron/web-conversation-main.js)) directly manages the `persist:cortex-internal-browser-native` partition.
   - The Node.js Next.js server never stores raw user cookies, communicating across the bridge using random per-launch Bearer tokens.

2. **Side-Chat Floating Popups**:
   - [`components/WebConversationPopup.tsx`](file://<repo-root>/components/WebConversationPopup.tsx) renders floating side-chats in the workspace corner, enabling concurrent messaging with Gemini or Grok.com while working with a Local Agent in the main workspace.

3. **Continue in CLI Handoff**:
   - When a user wishes to bring a web thread to a local project directory for codebase modifications, **Continue in CLI** ([`lib/conversation-project.ts`](file://<repo-root>/lib/conversation-project.ts)):
     1. Downloads message history for the web thread.
     2. Initializes a new local project workspace at the current working directory (`cwd`).
     3. Spawns a new local CLI agent session (Claude, Codex, Antigravity, Grok, Kimi) inheriting full context from the web thread.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Source Catalog | [`lib/ui-conversation-sources.ts`](file://<repo-root>/lib/ui-conversation-sources.ts) | `UI_CONVERSATION_SOURCES`, declares capabilities for all sources. |
| Web Bridge Client | [`lib/web-conversation-bridge.ts`](file://<repo-root>/lib/web-conversation-bridge.ts) | `getWebConversationBridge()`, HTTP client bridging Next.js and Electron Web Main. |
| Electron Web Main | [`electron/web-conversation-main.js`](file://<repo-root>/electron/web-conversation-main.js) | Calls private Gemini/Grok web endpoints using Chromium session cookies. |
| Web Popup UI | [`components/WebConversationPopup.tsx`](file://<repo-root>/components/WebConversationPopup.tsx) | Popover UI component for Gemini / Grok.com conversations. |
| Project Import | [`lib/conversation-project.ts`](file://<repo-root>/lib/conversation-project.ts) | `importConversationProject()`, packages web conversations to local project CLI sessions. |
| Search Hook | [`components/useConversationSearch.ts`](file://<repo-root>/components/useConversationSearch.ts) | `useConversationSearch()`, cross-source search hook for web chat histories. |

---

## 5. Protocols & Private Routes

- `GET /api/claude/conversations`: Fetches Claude.ai conversation list.
- `GET /api/codex/conversations`: Fetches ChatGPT conversation list.
- `GET /api/gemini/conversations`: Fetches latest 100 Gemini threads.
- `POST /api/gemini/send`: Sends text message to active Gemini thread.
- `GET /api/grok/conversations`: Fetches Grok.com thread list.
- `POST /api/conversation-projects/import`: Route executing Continue-in-CLI import.

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify conversation project import and export
bun run verify:conversation-project

# 3. Verify web conversation API integration
bun run verify:web-conversations
```
