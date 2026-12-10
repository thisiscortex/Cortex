# Local Agent Providers & Engine Adapters Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[steering_goals_and_permissions]] | [[mcp_and_skills_system]]  
> **Tags**: `#agent/local` `#agent/engine` `#claude` `#codex` `#antigravity` `#grok` `#kimi` `#local-llm`

## 1. Overview & Purpose
Cortex integrates 6 core **Local Agent Providers** implementing the unified `Engine` interface ([`lib/engines/types.ts`](file://<repo-root>/lib/engines/types.ts)): `claude`, `codex`, `local`, `antigravity`, `grok`, and `kimi`.

These engines operate directly within project working directories (`cwd`), persist local transcripts on disk, support permission modes (`Default`, `Plan`, `Full`), inject MCP tools (Computer, Obsidian, AI Trader, Builder), track Git reviews, and handle active turn steering/stop controls.

---

## 2. Six Local Engines Matrix

| Capability | Claude | Codex | Local LLM | Antigravity | Grok | Kimi |
|---|---|---|---|---|---|---|
| Engine Adapter | [`lib/engines/claude.ts`](file://<repo-root>/lib/engines/claude.ts) | [`lib/engines/codex.ts`](file://<repo-root>/lib/engines/codex.ts) | [`lib/engines/local.ts`](file://<repo-root>/lib/engines/local.ts) | [`lib/engines/antigravity.ts`](file://<repo-root>/lib/engines/antigravity.ts) | [`lib/engines/grok.ts`](file://<repo-root>/lib/engines/grok.ts) | [`lib/engines/kimi.ts`](file://<repo-root>/lib/engines/kimi.ts) |
| Transport Mechanism | Claude CLI `stream-json` | Codex app-server JSON-RPC | Local adapter + isolated Codex app-server | `agy` CLI | Grok ACP resident process | Kimi ACP resident process |
| On-Disk Transcript | `~/.claude/projects/<slug>/*.jsonl` | `~/.codex/sessions/**/rollout-*.jsonl[.zst]` | `.local-llm/codex-home/sessions/**` | `agy` JSONL + Antigravity IDE stores | `~/.grok/sessions/**/*.jsonl` | `~/.kimi/sessions/**/{wire,context}.jsonl` |
| Auth Check | `claude setup` status | `codex debug models` | OpenAI-compatible endpoint status | `agy models` | Grok CLI auth check | Kimi ACP session model list |
| Live Voice Path | Speech relay thread | Direct thread speech | Speech relay thread | Speech relay thread | Speech relay thread | Speech relay thread |
| Context Compression | Native `/compact` | Native `thread/compact/start` | Native `thread/compact/start` | Unsupported | ACP `/compact` | ACP `/compact` |

---

## 3. Detailed Engine Architectures & Transport Flows

```mermaid
flowchart TD
    subgraph UI["UI Layer"]
        SessionsApp["SessionsApp.tsx / ChatView.tsx"]
    end

    subgraph API["Route Layer"]
        SessionRoute["POST /api/session/[slug]/[sessionId]"]
    end

    subgraph Factory["Engine Factory"]
        EngineFactory["lib/engines/index.ts (getEngine)"]
    end

    subgraph Adapters["Provider Engine Adapters"]
        ClaudeEngine["lib/engines/claude.ts (Claude CLI stream-json)"]
        CodexEngine["lib/engines/codex-app-server.ts (JSON-RPC Protocol)"]
        LocalEngine["lib/engines/local.ts (Local OpenAI Endpoint)"]
        AGYEngine["lib/engines/antigravity.ts (agy CLI Runner)"]
        GrokEngine["lib/engines/grok.ts (Grok ACP Process)"]
        KimiEngine["lib/engines/kimi.ts (Kimi ACP Process)"]
    end

    subgraph FS["Local Transcript Persistence"]
        ClaudeFS["~/.claude/projects/"]
        CodexFS["~/.codex/sessions/"]
        AGYFS["~/.gemini/antigravity-cli/"]
        GrokFS["~/.grok/sessions/"]
        KimiFS["~/.kimi/sessions/"]
    end

    SessionsApp --> SessionRoute
    SessionRoute --> EngineFactory
    EngineFactory --> ClaudeEngine
    EngineFactory --> CodexEngine
    EngineFactory --> LocalEngine
    EngineFactory --> AGYEngine
    EngineFactory --> GrokEngine
    EngineFactory --> KimiEngine

    ClaudeEngine --> ClaudeFS
    CodexEngine --> CodexFS
    AGYEngine --> AGYFS
    GrokEngine --> GrokFS
    KimiEngine --> KimiFS
```

### Detailed Engine Behaviors:

#### A. Claude Engine Adapter (`lib/engines/claude.ts`)
- **Execution**: Spawns Claude CLI as a subprocess using `--output-format stream-json --verbose --include-partial-messages`.
- **Session Control**: Resumes sessions via `--resume <session-id>` or creates new sessions within specified `cwd`.
- **MCP Integration**: Injects MCP tools via `--mcp-config` (Computer Control, Obsidian, AI Trader, Builder Assistant, Native Task Scheduler).
- **Permissions**: Enforces `--permission-mode plan` (Plan mode) or `--dangerously-skip-permissions` (Full mode).

#### B. Codex Engine Adapter (`lib/engines/codex.ts`, `lib/engines/codex-app-server.ts`)
- **Execution**: Connects to `codex app-server` via JSON-RPC protocol over stdio.
- **Transcripts**: Reads/writes rollout `.jsonl` or compressed `.jsonl.zst` files under `~/.codex/sessions`.
- **Live In Another Client**: When a Codex task runs in another desktop client, Cortex displays real-time read-only observation (`Live in another Codex client`) without process collisions.

#### C. Local LLM Adapter (`lib/engines/local.ts`, `lib/local-llm-runtime.ts`)
- **Execution**: Runs an isolated Codex app-server environment (`.local-llm/codex-home`) connecting to local OpenAI-compatible endpoints (LM Studio, Ollama, vLLM).
- **Transcripts**: Persists transcripts in Codex rollout format.

#### D. Google Antigravity Engine Adapter (`lib/engines/antigravity.ts`)
- **Execution**: Invokes Antigravity CLI (`agy`) directly and parses transcripts from `~/.gemini/antigravity-cli/`.
- **Transcripts**: Reads and displays historical sessions from Antigravity IDE (`~/.gemini/antigravity-ide/`).

#### E. Grok Build Engine Adapter (`lib/engines/grok.ts`)
- **Execution**: Uses Grok ACP (Agent Control Protocol) resident process for low-latency execution.
- **Transcripts**: Persists sessions in `~/.grok/sessions/`.

#### F. Kimi Code Engine Adapter (`lib/engines/kimi.ts`)
- **Execution**: Uses Kimi ACP process combined with package management via `uv tool install/upgrade kimi-cli`.
- **Transcripts**: Persists transcripts under `~/.kimi/sessions/`.

---

## 4. Primary Implementation Files & Symbol Map

| Provider | Engine Main File | Runner / Auth File | Key Symbols |
|---|---|---|---|
| Core Types | [`lib/engines/types.ts`](file://<repo-root>/lib/engines/types.ts) | - | `EngineKind`, `Engine`, `EngineTurnEvent`, `TurnResult`. |
| Engine Factory | [`lib/engines/index.ts`](file://<repo-root>/lib/engines/index.ts) | - | `getEngine(provider)`, `getDefaultProvider()`. |
| Claude | [`lib/engines/claude.ts`](file://<repo-root>/lib/engines/claude.ts) | [`lib/claude-cli-auth.ts`](file://<repo-root>/lib/claude-cli-auth.ts) | `ClaudeEngine`, `runClaudeTurn`. |
| Codex | [`lib/engines/codex.ts`](file://<repo-root>/lib/engines/codex.ts) | [`lib/engines/codex-app-server.ts`](file://<repo-root>/lib/engines/codex-app-server.ts) | `CodexEngine`, `CodexAppServerClient`. |
| Local LLM | [`lib/engines/local.ts`](file://<repo-root>/lib/engines/local.ts) | [`lib/local-llm-runtime.ts`](file://<repo-root>/lib/local-llm-runtime.ts) | `LocalEngine`, `getLocalLLMRuntime()`. |
| Antigravity | [`lib/engines/antigravity.ts`](file://<repo-root>/lib/engines/antigravity.ts) | [`lib/antigravity-cli-runner.ts`](file://<repo-root>/lib/antigravity-cli-runner.ts) | `AntigravityEngine`, `runAgyTurn`. |
| Grok | [`lib/engines/grok.ts`](file://<repo-root>/lib/engines/grok.ts) | [`lib/grok-cli-runner.ts`](file://<repo-root>/lib/grok-cli-runner.ts) | `GrokEngine`, `runGrokAcpTurn`. |
| Kimi | [`lib/engines/kimi.ts`](file://<repo-root>/lib/engines/kimi.ts) | [`lib/kimi-cli-runner.ts`](file://<repo-root>/lib/kimi-cli-runner.ts) | `KimiEngine`, `runKimiAcpTurn`. |

---

## 5. Event Stream Protocol (NDJSON)

When a turn is executed via `POST /api/session/[slug]/[sessionId]`, the server streams `application/x-ndjson` events:

```json
{"type": "message", "role": "assistant", "content": "Analyzing codebase..."}
{"type": "thinking", "content": "Logical reasoning step..."}
{"type": "tool", "name": "ViewFile", "input": {"path": "/Users/.../file.ts"}}
{"type": "approval_required", "id": "appr_123", "command": "git push"}
{"type": "done", "effectiveModel": "claude-3-5-sonnet"}
```

---

## 6. Verification & CLI Management

```bash
# 1. Typecheck TypeScript across all engine adapters
bunx tsc --noEmit

# 2. Verify CLI update manager lifecycle
bun run verify:cli-updates

# 3. Verify conversation project linking
bun run verify:conversation-project
```
