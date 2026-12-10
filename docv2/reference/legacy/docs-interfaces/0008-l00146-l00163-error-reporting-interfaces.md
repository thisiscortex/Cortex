## Error-reporting interfaces

`window.claudeSessions.observability` provides `status`, workspace-only
`setEnabled(boolean)` and filtered `submit`. Auxiliary sandboxed preloads expose
only status/submission. The IPv4-loopback Electron `/status`, `/event` and
`/app-event` (host-observed App Store app lifecycle metadata) reporting listener requires a launch-only host bearer token and rejects Origin-bearing
requests. `GET /api/observability/health` uses that same private grant for a
content-free Next liveness probe. API method wrappers observe exceptions/5xx
without consuming bodies or changing existing HTTP/NDJSON contracts. The complete
status/event/state/trust contract is in [OBSERVABILITY.md](OBSERVABILITY.md).

App API 1.19 adds the permission-gated host call `errors.report`. Its params
are exactly `{ code, provider }`, where code is `mcp_startup_failed` or
`mcp_runtime_failed` and provider is a canonical `EngineKind`. The app-scoped
grant supplies app identity; unknown fields/codes are rejected. The handler
creates bounded local App Install diagnostic evidence and submits host-owned
`app-mcp` metadata to `/app-event`; it returns only `{ accepted: true }` and
never exposes reporting configuration.
