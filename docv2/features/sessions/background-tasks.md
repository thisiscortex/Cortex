# Background tasks and scheduled turns

Background tasks persist fixed provider/session/cwd/model/prompt/recurrence data
and start real unattended turns while Cortex is running. Dynamic tools on fresh
Codex/Meta threads and provider-scoped automation MCPs on other supported
backends call the same store.

Unattended turns deny newly streamed approvals; scheduling is not shell/URL
execution authority. Kimi and Muse currently lack ordinary automation transport
in the provider matrix.

Owners: `lib/background-tasks/`, task APIs/components, native automation MCP and
Electron scheduler.

Verify: background task/automation/provider tests, restart/re-arm/idempotency and
one real scheduled disposable turn.
