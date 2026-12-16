# Local LLM provider

## Shipped contract

Local uses an isolated Codex app-server plus a Cortex adapter for a configured
OpenAI-compatible endpoint. Cortex owns endpoint/model setup and isolated local
rollouts; it does not reuse the user's normal Codex home.

Context delivery, approvals, goals, compaction and MCP attachment follow the
Codex app-server path. Actual model/tool quality is limited by the selected
endpoint. Tool probing and the adapter fail explicitly when the endpoint cannot
support the required Responses behavior.

Codex groups each MCP server's tools under one Responses `namespace` entry, which
chat completions has no equivalent for. The adapter flattens `mcp__*` namespaces
into `<namespace>__<tool>` functions, maps a model's call back to
`{ namespace, name }` (Codex rejects the flat name), and keeps earlier calls in
the replayed history. The first-party `cortex` server is cut to its browser tools
and `capability_snapshot` (`NAMESPACE_TOOL_ALLOWLIST`): its full catalog is ~18k
tokens per request. Other MCP servers are forwarded whole.

## Boundaries

- Provider credentials/config remain in the Local LLM settings path.
- Local model installation and runtime lifecycle are separate from a chat turn.
- “OpenAI-compatible” does not prove tool calling, streaming or context limits.
- Native provider auth and ChatGPT Web models are outside this backend.

## Read before editing

- `lib/engines/local.ts`
- `lib/local-llm.ts`
- `lib/local-llm-adapter.ts`
- `lib/local-llm-runtime.ts`
- `lib/local-llm-model-catalog.ts`
- `app/api/local-llm/`

## Verify

Run the Local adapter/runtime/tool-probe verifiers, system-prompt routing through
the isolated app-server and a real configured endpoint smoke test when intended.
