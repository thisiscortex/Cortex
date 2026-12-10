### Agent MCP-management pending changes

`lib/mcp-agent-management.ts` keeps pending `mcp_add`/`mcp_remove` confirmations
only in host-process memory on `globalThis`, so separately evaluated Next route
modules share one map. Each record contains an opaque id, active provider and
session id, exact operation/input, canonical SHA-256 input hash, creation time
and ten-minute expiry. A changed request from that session invalidates the old
record; card Allow or a later user-turn `mcp_confirm` consumes it before CLI
dispatch, and cancel/deny discards it. Host restart loses pending changes and is
never treated as confirmation or success. Env values may exist transiently in
the pending input because the confirmed CLI command needs them, but are never
returned, logged, persisted by Cortex, placed on the card, or included in error
text. The provider CLI remains the only durable configuration owner.

Muse pending entries additionally pin the engine-owned `muse` runtime so Meta
API-key settings cannot become their mutation target after a preference change.
The engine's process-local Muse session registry binds management requests to
that runtime; resumed sessions are marked again. Muse's management-only session
MCP override stores a one-use handoff path, never a capability bearer in user
settings. A WeakMap keyed by the host connection tracks sessions with an attached
management worker, avoiding conflicting construction-time overrides on warm
resume. A replacement connection receives a fresh handoff. The warm-host key
includes native Muse `mcpServers` content.
Antigravity keeps a process-local persistent-config overlay during its global
temporary MCP lease. Synchronous native CLI mutations update that baseline and
restore the active temporary bytes; normal completion and Stop/error restoration
write the updated baseline. Injected runtime secrets never enter the baseline.

