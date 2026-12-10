# Steering, Goal Loop & Permission Control Architecture

> **Wikilinks**: [[INDEX]] | [[local_engines]] | [[architecture_and_runtime]]  
> **Tags**: `#agent/steering` `#agent/goals` `#agent/permissions` `#security`

## 1. Overview & Purpose
Cortex provides a flexible and secure turn control system for Agent execution, featuring:
1. **Steering (Mid-Turn Redirection)**: Allows users to send course-correcting instructions while an Agent is actively running without losing prior conversation context.
2. **Goal Loop (`/goal`)**: Automated continuation loop allowing Agents to repeatedly reason and execute multi-step tasks until the overarching goal is achieved.
3. **Stop Execution**: Immediate emergency stop control safely terminating agent processes.
4. **Approval Permission Modes**: 3 permission tiers controlling dangerous tool calls (`Default`, `Plan`, `Full`).

---

## 2. Steering & Interruption Architecture

```mermaid
flowchart TD
    UserSteer["User enters Steering Message in Composer"] --> SteeringAPI["POST /api/session/[slug]/[sessionId]/steer"]
    SteeringAPI --> SteeringRegistry["lib/steering-api.ts & lib/turn-control-registry.ts"]
    
    SteeringRegistry --> StatusCheck{"Active Turn Running?"}
    StatusCheck -->|Yes| InterruptProcess["Send interrupt signal / SIGTERM to CLI Process"]
    StatusCheck -->|No| Reject["Return 400 No active turn error"]
    
    InterruptProcess --> ResumeTurn["Reload On-Disk Transcript & Execute New Turn with Steering Message"]
```

### Steering Mechanism:
- While an assistant turn is running, users can type a mid-turn instruction and click **Steer**.
- [`lib/steering-api.ts`](file://<repo-root>/lib/steering-api.ts) validates the active session in [`lib/turn-control-registry.ts`](file://<repo-root>/lib/turn-control-registry.ts).
- The system interrupts the running process, re-reads the latest persisted transcript, and submits the steering message as the next turn in the active HTTP NDJSON stream.

---

## 3. The `/goal` Continuation Loop

```text
+----------------------------------------------------------------------------------+
| User: /goal Refactor entire authentication API to JWT tokens                     |
+----------------------------------------------------------------------------------+
                                        |
                                        v
+----------------------------------------------------------------------------------+
| Goal Persistence (lib/goals.ts) -> Save goal state to disk                       |
+----------------------------------------------------------------------------------+
                                        |
                                        v
+----------------------------------------------------------------------------------+
| Controlled Turn Runner (lib/controlled-turn-runner.ts)                          |
| 1. Run Turn 1 -> Agent modifies codebase.                                       |
| 2. Complete Turn 1 -> Goal Evaluator (lib/goal-evaluator.ts) checks completion.  |
| 3. Goal incomplete -> Automatically trigger Turn 2...                           |
| 4. Goal achieved -> Pause loop and emit final success.                           |
+----------------------------------------------------------------------------------+
```

- **Purpose**: Enables Agents to handle large tasks (overnight or long-running jobs) without stopping after concise initial responses.
- **Evaluation**: After each turn, [`lib/goal-evaluator.ts`](file://<repo-root>/lib/goal-evaluator.ts) evaluates whether the goal has been accomplished. Users can click **Pause Goal** or **Clear Goal** at any time.

---

## 4. Three Permission Approval Modes

Cortex supports 3 permission tiers for tool execution in composer:

| Mode | UI Label | Description & Security Policy |
|---|---|---|
| **Default** | **Interactive Approvals** | Any file modification or dangerous terminal command (`git push`, `rm`, `npm install`) requires an **Approval Card** prompt where users click **Approve** or **Reject**. |
| **Plan** | **Plan-First Mode** | Agents are required to author a detailed plan (`implementation_plan.md`) for user approval before making any code modifications. |
| **Full** | **Auto-Approve / Bypass** | Automatically approves tool execution. Uses CLI flags such as `--dangerously-skip-permissions` for Claude Code. |

---

## 5. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Steering API | [`lib/steering-api.ts`](file://<repo-root>/lib/steering-api.ts) | `steerTurn()`, validates and dispatches mid-turn steering requests. |
| Turn Control Registry | [`lib/turn-control-registry.ts`](file://<repo-root>/lib/turn-control-registry.ts) | `registerActiveTurn()`, manages active turn lookup map and process handles. |
| Controlled Turn Runner | [`lib/controlled-turn-runner.ts`](file://<repo-root>/lib/controlled-turn-runner.ts) | `runControlledTurn()`, normalizes turn lifecycle (events, approvals, goals). |
| Approval Registry | [`lib/approval-registry.ts`](file://<repo-root>/lib/approval-registry.ts) | `createApprovalRequest()`, `resolveApproval()`, manages pending cards. |
| Approvals Module | [`lib/approvals.ts`](file://<repo-root>/lib/approvals.ts) | `getApprovalPolicy()`, helper functions for permission policy checks. |
| Goal Loop | [`lib/goals.ts`](file://<repo-root>/lib/goals.ts) | `saveGoal()`, `getGoal()`, manages goal state persistence. |
| Goal Evaluator | [`lib/goal-evaluator.ts`](file://<repo-root>/lib/goal-evaluator.ts) | `evaluateGoalCompletion()`, evaluates goal completion state after each turn. |
| Permission Hook | [`scripts/permission-hook/hook.mjs`](file://<repo-root>/scripts/permission-hook/hook.mjs) | Claude CLI permission hook integration routing approvals to Cortex. |

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify steering controller behavior
bun run verify:steering

# 3. Verify system prompt integrity and approvals
bun run verify:system-prompts
```
