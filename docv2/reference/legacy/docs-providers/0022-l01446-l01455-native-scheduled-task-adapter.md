### Native scheduled-task adapter

`lib/native-automation-mcp.ts` injects the `cortex_automations` MCP server on
Claude local turns. Its tools can list, create, update, and delete only native
tasks owned by the current provider and cwd. The server writes the same
`native-automations.json` store that Electron executes and recovers. A setup
chat's first turn creates a fresh-session task because providers assign the new
session ID after their MCP child is started; calls from an existing session
retain that session ID and can resume it on each run.

