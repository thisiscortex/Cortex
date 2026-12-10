## Comp AI CRM capability and inference bridges

An installed Comp AI CRM adds one fresh `crm` MCP capability to each typed
turn. The capability is bound to session, turn, and loopback origin; Cortex
revokes it on all terminal paths and rejects it after the bounded crash expiry.
Read calls forward to CRM after runtime readiness. Write calls first enter the
normal approval registry as `source: provider-mcp`, so Default, Plan, Approve
all, and Full retain their existing meanings. The sidecar cannot purge data and
does not expose delete, bulk, auth, settings, enrichment, mailbox/calendar
administration, custom-field schema, or agent-builder operations.

Claude receives its MCP in the turn config. Codex and Local use isolated
app-server config. Antigravity and Grok install one temporary entry and restore
the exact prior configuration in `finally`; those two file mutations are
serialized so concurrent turns cannot snapshot or restore each other's
temporary entry. Kimi receives it only in the ACP session. The durable realtime
executor uses the same typed capability; no CRM tool or token is given to the
speech relay.

CRM's own Eve agent is a consumer, not a seventh provider. Its AI SDK
OpenAI-compatible model points back to a private Cortex endpoint. The shared
headless adapter starts a new isolated Claude, Codex, or Grok one-shot process
for every request with a private temporary cwd, no persisted session, and no
shell/browser/web-search/MCP/provider tools. The encoded model id pins the
provider, live model, reasoning, and context window chosen on the Cortex Store
card and is authenticated with the private bridge secret. Changing that
selection invalidates its readiness until the Store or setup MCP completes a
live synthetic probe. AI Trader continues to use the same underlying strict
adapters through its existing contract and verifier.

