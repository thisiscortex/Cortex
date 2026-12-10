---
name: mcp-creator
description: Create a custom stdio MCP server, or install a repository skill and MCP with missing dependencies for Claude, Codex, Antigravity and Muse in one workflow.
metadata:
  short-description: Build your own stdio MCP server
---

# MCP creator

Build a small Node stdio MCP server for the user. `scripts/mcp-tool.mjs` (next to this file) owns the layout, self-test and registration. You own the tool code. Run it with `node <this skill folder>/scripts/mcp-tool.mjs ...`.

When asked to install a repository skill and MCP for all four providers in one
workflow, read [Install for all providers](references/install-all.md). That
host-managed workflow supports Claude, Codex, Antigravity and Muse, including
missing dependencies and per-provider readback. It supersedes the single-server
registration limits below for that specific request.

## Permissions

`scaffold` and `register` write outside the workspace: Cortex's `user-mcps/` folder, `~/.codex/config.toml`, `~/.claude.json`, `~/.gemini/settings.json`. In a sandboxed session run those two commands with escalated permissions (in Codex: `sandbox_permissions: "require_escalated"` with a one-line justification) from the first attempt instead of retrying after `EPERM`. `selftest` and editing the server folder after scaffold may also need it.

## Flow

1. **Interview briefly.** Ask what the MCP should do, which tools it needs (name, inputs, output), and whether it needs a secret or API key. Do not ask what you can decide: default to one small tool per action.
2. **Pick a name.** `[A-Za-z0-9_-]`, at most 48 chars, e.g. `weather-lookup`.
3. **Scaffold.** `node scripts/mcp-tool.mjs scaffold <name> --description "<one line>"`. This creates `user-mcps/<name>/` in Cortex's data dir with `server.mjs`, `package.json`, and `cortex-mcp.json`, and runs `npm install`. It refuses to overwrite an existing server: pick another name or ask the user.
4. **Implement.** Edit only that folder's `server.mjs` (add deps with `npm install <pkg>` inside the folder). Use `server.registerTool` with a `zod` input schema and a clear description. Rules:
   - stdout is the protocol. Log to `process.stderr` only, never `console.log`.
   - Read secrets from `process.env`. Never write a key into source or the manifest.
   - Validate all tool input. Return `{ isError: true, content: [...] }` for expected failures instead of throwing.
   - Keep tools deterministic and side-effect-light. Ask before adding tools that write or delete user data, or spend money.
5. **Self-test.** `node scripts/mcp-tool.mjs selftest <name>` performs an MCP `initialize` and `tools/list` over stdio. Fix and rerun until it prints `ok: <tools>`. If a tool can be called safely, also call it once yourself.
6. **Register.** Ask which provider(s) the user uses (Claude, Codex and/or Gemini CLI), then run `node scripts/mcp-tool.mjs register <name> --provider claude` (and/or `codex`, `gemini`), escalated. Pass secrets as `--env KEY=VALUE`; the values go to the provider config only. Never echo secret values back in chat. The script re-reads the provider config and exits non-zero if the server was not actually saved (a sandboxed CLI can print "Added" without persisting). Treat only its `registered ... (verified ...)` line as success. If registration cannot be done, say so plainly and tell the user they can press **Register** in **MCP manager → My MCPs**.
   - For an Antigravity conversation, the intended target is **Antigravity (agy CLI)**. Scaffold and self-test the server, then direct the user to **MCP manager → My MCPs → Register with Antigravity (agy CLI)** after this turn finishes. The Cortex host runs `agy mcp add` and verifies `~/.gemini/config/mcp_config.json`. Do not use Gemini CLI for Antigravity. Do not directly edit/register Antigravity MCP config from the active agent turn: Cortex temporarily injects/restores that file and would overwrite the registration. The script's `--provider antigravity` intentionally directs registration through the host UI.
   - Gemini registration uses `gemini mcp add --scope user` and reads `~/.gemini/settings.json` (or `$GEMINI_CLI_HOME/.gemini/settings.json`). Gemini CLI truncates `--env` values containing `=`, so the script rejects those values; configure them manually in Gemini settings. Gemini CLI must already be installed and on PATH, or set `GEMINI_BIN`. It is a separate optional registration target, not Antigravity or a Cortex conversation engine.
7. **Report.** Tell the user the folder path, the tool names, which providers are verified registered, that a new session is needed to load it, and that they can review, register, or delete it from **MCP manager → My MCPs**.

## Do not

- Edit or delete any other server in `user-mcps/`, or write outside the scaffolded folder.
- Register with providers other than `claude`, `codex`, `gemini`, or `antigravity`; MCP management is not supported for the rest. Antigravity registration goes through the Cortex host UI after the turn.
- Use HTTP transport here: this skill is for stdio servers only.
