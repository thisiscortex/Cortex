# Claude Desktop session controls

Status: implemented 2026-10-07; automated verification passes (`bun run
verify:claude-desktop-bridge`). The hook mechanism itself was qualified
physically against Claude Desktop 2.26454.0 with a project-scoped test hook (see
Evidence). The integrated Cortex UI path was physically exercised on 2026-10-07
with Bash allow/deny/always, Edit, ordinary MCP, subagent Bash and concurrent
Desktop sessions. Explicit-interaction MCP and early Desktop-first cleanup have
limits documented below. The packaged app has **not** been physically qualified;
see Rollout. macOS Desktop only; Windows/Linux and
remote/cloud sessions are unsupported.

