# Git Version Control Integration & Turn Undo Architecture

> **Wikilinks**: [[INDEX]] | [[knowledge_graph_and_obsidian]] | [[local_engines]] | [[steering_goals_and_permissions]]  
> **Tags**: `#git/review` `#git/undo` `#git/diff` `#version-control`

## 1. Overview & Purpose
Cortex integrates deeply with the **Git Version Control System** to provide complete review and control over code modifications made by AI Agents.

Key capabilities include:
1. **Per-Turn Git Baselines**: Captures Git commit/diff baselines prior to an Agent initiating code modifications.
2. **Diff Viewer**: Displays visual side-by-side or unified diff comparisons for added, modified, or deleted files.
3. **Turn Undo**: Instantly reverts all file changes generated during an Agent's latest turn if results are unsatisfactory.
4. **Branch Controls**: Switch or create Git branches directly from the Cortex Workbench interface.

---

## 2. Baseline & Turn Undo Architecture

```mermaid
flowchart TD
    subgraph Initialization["Turn Initialization"]
        StartTurn["Start new turn (ChatView.tsx / ControlledTurnRunner)"] --> GitBaseline["lib/git-review.ts (Capture Git Baseline Status)"]
    end

    subgraph Modifications["Agent Code Modifications"]
        GitBaseline --> CodeChanges["Agent calls WriteToFile / ReplaceFileContent"]
        CodeChanges --> SummarizeDiff["lib/chat-change-summary.ts (Summarize worktree changes)"]
    end

    subgraph UserReview["User Review & Undo Action"]
        SummarizeDiff --> DiffUI["Render Diff Review Card in Transcript"]
        DiffUI -->|User Click Undo Turn| RevertAction["lib/git-review.ts (Revert Worktree Changes to Baseline)"]
        RevertAction --> RestoreState["Restores codebase precisely to pre-turn baseline state"]
    end
```

---

## 3. Key Technical Implementation Details

1. **Git Baseline Resolution**:
   - Before an Agent executes its first file-writing tool call in a turn, [`lib/git-review.ts`](file://<repo-root>/lib/git-review.ts) runs `git status --porcelain` and records the current `HEAD` commit hash and dirty/untracked file states.

2. **Guarded Permanent Working Directory Operations**:
   - When deleting project groups or reverting turns, [`lib/project-directory.ts`](file://<repo-root>/lib/project-directory.ts) validates working directory paths to prevent accidental deletion outside confirmed project roots.

3. **Handling Untracked & Binary Files**:
   - Diff Review distinguishes between text files, binary assets, renamed files, and untracked files, ensuring clean reverting without corrupting user workspace assets.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Git Review Subsystem | [`lib/git-review.ts`](file://<repo-root>/lib/git-review.ts) | `getGitStatus()`, `revertToBaseline()`, `switchBranch()`, executes Git commands. |
| Chat Change Summary | [`lib/chat-change-summary.ts`](file://<repo-root>/lib/chat-change-summary.ts) | `summarizeChatChanges()`, summarizes worktree changes for transcript cards. |
| Project Directory Guard | [`lib/project-directory.ts`](file://<repo-root>/lib/project-directory.ts) | `resolveProjectDirectory()`, guarded directory path validation prior to deletion/revert. |
| Git API Route | [`app/api/git/route.ts`](file://<repo-root>/app/api/git/route.ts) | REST API endpoints serving Git data to React UI. |
| Workbench Git UI | [`components/SessionsApp.tsx`](file://<repo-root>/components/SessionsApp.tsx) | Workbench UI managing Git review panels, branch switching, Undo. |

---

## 5. Primary Git Operations & API Contracts

- `GET /api/git?cwd=...`: Returns active branch, modified file lists, commit hash.
- `POST /api/git { action: "diff", file: "..." }`: Returns detailed file diff.
- `POST /api/git { action: "undo", turnId: "..." }`: Reverts files modified during specified turn.
- `POST /api/git { action: "switch-branch", branch: "..." }`: Switches active Git branch.

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify Git Review module handling dirty/untracked files
bun run build
```
