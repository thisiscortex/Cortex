# WhatsApp Bot, Accountant Dashboard & Cortex Reflex Sidecars

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[local_engines]]  
> **Tags**: `#sidecar/whatsapp` `#sidecar/accountant` `#sidecar/resume` `#workers`

## 1. Overview & Purpose
Cortex integrates two background sidecar worker processes extending system interaction:
1. **WhatsApp Auto-Reply Bot & WhatsApp Accountant**: Automatically responds to WhatsApp direct messages, processes attached receipts/invoices, syncs corporate accounting data with Google Sheets/Drive, and serves a dedicated **Cortex Accountant Window**.
2. **Remote Session Resume Subscriber**: Listens for remote instructions to resume or steer local Agent sessions via subscriber channels (`subscriber/`).

---

## 2. Sidecar Process Architecture

```mermaid
flowchart TD
    subgraph WABotWorker["WhatsApp Bot Worker (bot/)"]
        WABot["bot/index.js (WhatsApp Web JS Client)"]
        AccountantLogic["bot/accountant/ (Accountant Skill & Context)"]
    end

    subgraph CortexDesktop["Cortex Desktop & Accountant Window"]
        CortexMain["SessionsApp.tsx / Electron Main"]
        AccountantWindow["AccountantApp.tsx (Dedicated Sandboxed Window)"]
    end

    subgraph Subscriber["Cortex Reflex Subscriber Worker (subscriber/)"]
        SubscriberWorker["subscriber/index.js"]
    end

    subgraph ExternalCloud["External Cloud Services"]
        GoogleSheets["Google Sheets / Drive API"]
        WhatsAppNetwork["WhatsApp Messenger Network"]
    end

    WABot <-->|Send/Receive Messages| WhatsAppNetwork
    WABot --> AccountantLogic
    AccountantLogic --> GoogleSheets
    
    CortexMain -->|Manage Process| WABot
    AccountantWindow -->|REST API /api/accountant/| WABot
    CortexMain -->|Manage Process| SubscriberWorker
```

---

## 3. Key Technical Details

### A. WhatsApp Accountant Module
- **Dedicated Window Controller**: [`electron/accountant-main.js`](file://<repo-root>/electron/accountant-main.js) manages an independent top-level sandboxed `BrowserWindow` for the Accountant dashboard (`/accountant`).
- The window has no direct Node/filesystem bridge, submitting requests via `app/api/accountant/` routes connecting to the `bot/index.js` sidecar.
- Supports document scanning, receipt parsing, income/expense report template management, and automated Google Sheets logging.

### B. Cortex Reflex Worker (`subscriber/`)
- The worker `subscriber/index.js` operates independently, listening for Cortex Reflex triggers.
- When Cortex Reflex instructions are received, the subscriber resumes execution on the matching local Provider CLI session.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| WhatsApp Bot Entry | [`bot/index.js`](file://<repo-root>/bot/index.js) | Primary worker process controlling WhatsApp Web JS client. |
| Accountant Bot Logic | [`bot/accountant/`](file://<repo-root>/bot/accountant/) | Accountant logic, invoice extraction, Google integrations. |
| Subscriber Worker Entry | [`subscriber/index.js`](file://<repo-root>/subscriber/index.js) | Worker process listening for Cortex Reflex triggers. |
| Bot Manager Domain | [`lib/bot-manager.ts`](file://<repo-root>/lib/bot-manager.ts) | `getBotManager()`, manages WhatsApp bot process lifecycle. |
| Subscriber Manager | [`lib/subscriber-manager.ts`](file://<repo-root>/lib/subscriber-manager.ts) | `getSubscriberManager()`, manages subscriber process lifecycle. |
| Accountant Dashboard UI | [`components/accountant/AccountantApp.tsx`](file://<repo-root>/components/accountant/AccountantApp.tsx) | `AccountantApp`, dashboard UI for Accountant window. |
| Accountant Settings Modal | [`components/AccountantSettingsModal.tsx`](file://<repo-root>/components/AccountantSettingsModal.tsx) | Modal managing report templates, Google Sheets/Drive connectors. |
| Accountant Window Main | [`electron/accountant-main.js`](file://<repo-root>/electron/accountant-main.js) | `createAccountantWindow()`, manages Accountant top-level BrowserWindow. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Syntax check for WhatsApp Bot & Accountant Main
node --check bot/index.js
node --check electron/accountant-main.js

# 3. Verify Accountant Window lifecycle
node scripts/verify-accountant-window.mjs
```
