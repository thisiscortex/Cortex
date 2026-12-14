# Meta API provider

## Shipped contract

Meta API mode is the `meta` engine backed by an isolated Codex app-server home
and a host-only loopback proxy. The proxy owns the Meta bearer and exposes only
reviewed model-list and Responses paths. Provider, shell and MCP child
environments are scrubbed of Meta API keys.

The backend reuses Codex streaming, approvals, Stop, steering, goals,
compaction, developer-instruction delivery and the shared harness capability
bundle. Cortex adds Meta-specific developer guidance so the model does not
identify the Codex transport harness as its provider.

Meta API rollout discovery never traverses normal `~/.codex`. Persisted model
and reasoning selection is authoritative for typed sessions.

## Do not conflate with Muse

Muse subscription uses a different CLI/protocol, credential owner, session
store, tool surface and context delivery. Any matrix keyed only by
`EngineKind='meta'` is incomplete. If Muse resolves an approval before Cortex
submits the same allow decision, Cortex accepts the recorded result and keeps
the turn running. Conflicting or unverified results follow the approval
failure path.

## Read before editing

- `lib/engines/meta.ts`
- `lib/meta-model-api/config.ts`
- `lib/meta-model-api/proxy.ts`
- `lib/meta-model-api/client.ts`
- `lib/meta-model-api/request-security.ts`
- `lib/codex-harness-capabilities.ts`
- `lib/engines/codex-app-server.ts`

## Verify

Run Meta proxy/engine/subscription verifiers, system-prompt routing with an
isolated fake app-server, and a real API-mode new + resume turn when credentials
are intentionally available.
