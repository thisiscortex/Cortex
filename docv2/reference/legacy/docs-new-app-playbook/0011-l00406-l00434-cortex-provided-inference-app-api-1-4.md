### Cortex-provided inference (App API 1.4)

An app that needs an LLM should declare `llm:invoke` and target
`cortexApiRange: ">=1.4 <2"`. SDK 0.3.0 adds the process-only
`@cortex/app-sdk/ag-ui` entrypoint (`connectAgUi()`), using the existing
per-app private socket/token. It accepts AG-UI text/tool history and returns
text or application-tool requests; the app owns execution and readback.
The host selects Cortex's default provider/model/reasoning, with isolated
Claude/Codex/Grok/Muse/Antigravity adapters. Local and Kimi fail explicitly. No provider key,
browser tool, shell or host MCP is handed to the app's inference request.
`llm.complete` is also bound to this contract through JSON RPC.

API 1.19 MCP apps may request `errors:report`. Cortex then supplies an
app-scoped host bridge and accepts only `{ code, provider }`, with code limited
to `mcp_startup_failed` or `mcp_runtime_failed`. Use it only for fatal MCP
startup/process failures, never ordinary tool errors. Do not send messages,
stacks, stderr, paths, prompts, tool arguments/results or credentials; Cortex
does not provide a DSN. The host applies consent, redaction, rate limits and an
app-specific Sentry queue while keeping local self-debug evidence available
when reporting is disabled or offline.

For an upstream OpenAI-compatible client, an app-owned, authenticated loopback
gateway can translate to this AG-UI transport. Any generated local token is a
process capability, not an LLM account key; keep it out of renderer/provider
credentials. Vibe-Trading in `APPSTORE_FINANCE_APPS.md` demonstrates this.
Its Node wrapper carries a byte-recorded snapshot of SDK 0.3.0 so it does not
depend on an unpublished Git tag. Once published, pin the exact
SDK release normally.

