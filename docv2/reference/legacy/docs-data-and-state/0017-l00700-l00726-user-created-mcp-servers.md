### User-created MCP servers

`<Cortex state root>/user-mcps/<name>/` (`USER_MCPS_DIR` in `lib/paths.ts`) holds
one folder per server made by the `mcp-creator` skill: `server.mjs`,
`package.json`, `node_modules/`, and `cortex-mcp.json`
(`name`, `description`, `createdAt`, `providers`, `command`, `args`, `envKeys`).
The manifest never contains env values; those live in the Claude/Codex/Gemini/Antigravity MCP
config. Gemini user registration uses `~/.gemini/settings.json`, or
`$GEMINI_CLI_HOME/.gemini/settings.json` when that replacement home is set.
Antigravity registration uses `agy mcp add/remove` and the separate
`~/.gemini/config/mcp_config.json`. `lib/antigravity-mcp-config-lock.ts` owns a
single host-process queue on `globalThis` across Next route bundles/hot reload.
The runner acquires it before temporary injection and releases after restore;
user MCP mutations synchronously check it is idle before CLI write/readback.
Deletion preflights this lock before unregistering other providers. Env values
are only CLI argv/config inputs and never copied into the manifest or error output.
The provider CLI owns writes, and My MCPs reads only the user-scope server
names for registration status (not connection health). A malformed config
produces `unknown`; a missing config means `not_registered`. Names match `[A-Za-z0-9_-]{1,48}` and deletion resolves strictly inside
this directory. Inside an app session `mcp-tool.mjs` resolves the folder from
the `CORTEX_DATA_DIR` the host passes to the provider, so Cortex and W3I keep
separate folders even though they share `~/.claude/skills` and `~/.codex/skills`.
The installed skill copy also carries a `config.json` with the path of the
product that last installed it, used only when the script runs outside a
session. Provider registrations are global per user, so a server created in one
product is callable from the other but listed only in its own My MCPs tab.

