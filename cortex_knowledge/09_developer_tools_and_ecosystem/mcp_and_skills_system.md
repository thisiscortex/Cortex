# Model Context Protocol (MCP) & Skills System Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[local_engines]] | [[computer_control]]  
> **Tags**: `#tools/mcp` `#tools/skills` `#mcp-server` `#plugins`

## 1. Overview & Purpose
Cortex integrates the **Model Context Protocol (MCP)** specification, extending the tool capabilities of all Agent Providers (Claude, Codex, Antigravity, Grok, Kimi, Local) through standardized interfaces.

The ecosystem includes:
1. **MCP Server Integration**: Discovery, execution, connection, and management of MCP servers (Computer MCP, Native Automation MCP, AI Trader MCP, OpenMontage MCP).
2. **Custom Command Skills**: Custom skill instruction sets (`SKILL.md`) injecting specialized workflow prompts into Agent contexts.
3. **Plugin Manager**: Centralized UI managing extension plugins from provider marketplaces.

---

## 2. MCP Server Discovery & Invocation Architecture

```mermaid
flowchart TD
    subgraph Invocation["LLM Agent Invocation"]
        Engine["Provider Engine (Claude / Codex / Antigravity...)"] -->|JSON-RPC Stdio| MCPManager["lib/mcp.ts (MCP Server Manager)"]
    end

    subgraph Servers["Native & Custom MCP Servers"]
        MCPManager --> ComputerMCP["scripts/computer-mcp/server.mjs"]
        MCPManager --> TaskAutomationMCP["scripts/native-automation-mcp/server.mjs"]
        MCPManager --> AITraderMCP["scripts/ai-trader-mcp/server.mjs"]
        MCPManager --> ExternalMCP["External Standard MCP Servers (JSON-RPC over Stdio)"]
    end

    subgraph UIManagement["User UI Management"]
        MCPModal["components/McpManagerModal.tsx"] <-->|REST API /api/mcp/| MCPManager
    end
```

---

## 3. Key Technical Details

1. **Persistent MCP Configuration**:
   - MCP server configurations persist across sessions. During turn initialization, Cortex injects available MCP tool definitions into the active provider (using `--mcp-config` for Claude, app-server config for Codex/Local, ACP injection for Grok/Kimi).

2. **Custom Command Skills Registry**:
   - Command Skills are registered in `scripts/command-skills/registry.json`. Script [`scripts/install-command-skills.mjs`](file://<repo-root>/scripts/install-command-skills.mjs) installs bundled command skills into agent environments.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| MCP Subsystem Domain | [`lib/mcp.ts`](file://<repo-root>/lib/mcp.ts) | `getMcpServers()`, `callMcpTool()`, manages stdio processes, tool enumeration. |
| Skills Subsystem | [`lib/skills.ts`](file://<repo-root>/lib/skills.ts) | `getSkills()`, discovers and reads skill instructions (`SKILL.md`). |
| Command Skills | [`lib/command-skills.ts`](file://<repo-root>/lib/command-skills.ts) | `getCommandSkills()`, reads command skill catalogs and metadata. |
| MCP Manager Modal | [`components/McpManagerModal.tsx`](file://<repo-root>/components/McpManagerModal.tsx) | `McpManagerModal`, UI for discovering, connecting, editing, removing MCP servers. |
| Command Skills Installer | [`scripts/install-command-skills.mjs`](file://<repo-root>/scripts/install-command-skills.mjs) | Installer script for bundled command skills. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Test sample local MCP server connection
node scripts/test-mcp-server.mjs

# 3. Test Command Skills installer script
node scripts/install-command-skills.mjs
```
