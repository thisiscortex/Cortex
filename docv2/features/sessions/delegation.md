# Cross-provider delegation

A parent turn can start bounded child turns in other local providers, then
wait/read/cancel them. Each child has independent provider/session ownership,
lease, approval and Stop behavior. Delegation splits work; Council is the
same-question rank/synthesis workflow.

Owners: `lib/session-delegation/`, `app/api/session-delegation/mcp/`,
`scripts/cortex-mcp/session-delegation-tools.mjs`, `lib/child-turn/`.

Boundaries: no inherited parent authority, no duplicate start on retry, durable
receipts before claims, and active-turn/CLI-update gates.

Verify: `verify:session-delegation`, `verify:child-turn`, Cortex MCP/system
prompt checks, typecheck/build and a live parent → two-provider synthesis.
