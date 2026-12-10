# Native Scheduled Automations & Task Manager Architecture

> **Wikilinks**: [[INDEX]] | [[computer_control]] | [[action_macros_and_hud]] | [[local_engines]]  
> **Tags**: `#automation/schedule` `#automation/cron` `#electron/timer` `#tasks`

## 1. Overview & Purpose
Cortex embeds a **Native Task Scheduler** operating independently at the Electron Main Process layer. This feature allows users or agents to schedule automated prompt executions based on Cron expressions (e.g. `0 9 * * *` daily) or one-shot timers.

Scheduled tasks persist across application restarts, recover missed runs after system boot, and support managing automations synced from a user's ChatGPT Account.

---

## 2. Architecture & Persistence Flow

```mermaid
flowchart TD
    subgraph UIInterface["User & Agent Interface"]
        TaskUI["ScheduledTasksManager.tsx (Sidebar & Task Manager)"]
        AgentMCP["Native Automation MCP (native-automation-mcp.ts)"]
    end

    subgraph NativeService["Native Automation Service (Electron Main)"]
        NativeAutomationMain["electron/native-automation-main.js"]
        TaskStore["native-automations.json (~/.cortex-ai-sessions/)"]
    end

    subgraph ExecutionEngine["Task Execution & Notification"]
        SchedulerTimer["Node.js Cron & Timer Engine"]
        EngineTurn["Inject Prompt into Provider Local Session"]
        DesktopNotice["OS Native Notification (Task Complete)"]
    end

    TaskUI <-->|Fetch / Edit| NativeAutomationMain
    AgentMCP <-->|CRUD Task Tools| NativeAutomationMain
    NativeAutomationMain <--> TaskStore
    NativeAutomationMain --> SchedulerTimer
    SchedulerTimer --> EngineTurn
    EngineTurn --> DesktopNotice
```

---

## 3. Key Technical Details

1. **Native Automation Store (`native-automations.json`)**:
   - Resides at Cortex state root (`~/.cortex-ai-sessions/native-automations.json`). Mode `0600`.
   - Each task record includes:
     ```json
     {
       "id": "task_456",
       "prompt": "Summarize git diff and generate daily commit report",
       "cron": "0 18 * * 1-5",
       "provider": "claude",
       "cwd": "/Users/.../my-project",
       "sessionId": "sess_789",
       "status": "active",
       "last_run": "2026-08-04T18:00:00Z",
       "next_run": "2026-08-05T18:00:00Z"
     }
     ```

2. **Persistence & Wakeup Recovery**:
   - Upon Electron launch, [`electron/native-automation-main.js`](file://<repo-root>/electron/native-automation-main.js) automatically loads `native-automations.json`, recalculates `next_run` schedules, and recovers missed timer triggers after system sleep/shutdown.

3. **ChatGPT Automations Integration**:
   - The Task Manager UI also displays and allows pausing/resuming automations owned by a connected ChatGPT account.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Scheduled Tasks UI | [`components/ScheduledTasksManager.tsx`](file://<repo-root>/components/ScheduledTasksManager.tsx) | `ScheduledTasksManager`, task manager UI for listing, filtering, editing, and creating tasks. |
| Automation Main Process | [`electron/native-automation-main.js`](file://<repo-root>/electron/native-automation-main.js) | `startNativeAutomationService()`, Electron process managing cron schedules, timers, and notifications. |
| Provider Capabilities | [`lib/provider-capabilities.ts`](file://<repo-root>/lib/provider-capabilities.ts) | `getProviderCapabilities()`, defines automation capability matrices for providers. |
| Automation MCP Adapter | [`lib/native-automation-mcp.ts`](file://<repo-root>/lib/native-automation-mcp.ts) | `getNativeAutomationMcpServer()`, MCP server adapter exposing task CRUD tools to Agents. |
| Automation MCP Script | [`scripts/native-automation-mcp/server.mjs`](file://<repo-root>/scripts/native-automation-mcp/server.mjs) | Script entry point for Scheduled Automations MCP. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Syntax check for Native Automation Main Process
node --check electron/native-automation-main.js

# 3. Test Task Scheduler in Electron Dev
bun run electron:dev
```
