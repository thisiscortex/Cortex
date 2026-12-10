### CLI-Anything catalog and lifecycle

All renderer reads require `X-Cortex-CLI-Anything-Check: 1`, a loopback route
and raw loopback Host. Mutations require `X-Cortex-CLI-Anything: 1`, JSON content
type and an exact loopback Origin matching the raw Host. Responses are
`no-store` and never include environment paths or upstream install commands.

| Route | Method | Contract |
|---|---|---|
| `/api/cli-anything/catalog` | GET | Local bundled/cache read by default; `refresh=1` explicitly fetches the two fixed upstream JSON registries. Optional bounded `q`/`category` filters. Returns trust and installed projections. |
| `/api/cli-anything/tools` | GET | Installed receipt/readiness inventory without paths or commands. |
| `/api/cli-anything/operations` | GET | `?id=<uuid>` returns one exact persisted/live operation snapshot. |
| `/api/cli-anything/operations` | POST | `{command:'plan',toolId,action}`, `{command:'start',planId}`, or `{command:'stop',operationId}`. Plans expire after ten minutes and bind an exact reviewed target. Start returns 202 with an operation, not completion. |

Operation states are `queued`, `running`, `success`, `error`, or `cancelled`;
phase/progress/message and at most 80 sanitized output lines are returned.
Unknown/interrupted state is never success.

The host-authorized Cortex MCP adds two read-only tools:
`cli_harness_search({query?,category?,refresh?})` and
`cli_harness_status({})`. They require an active Cortex turn capability. No
arbitrary argv or install mutation tool is exposed.

Sidebar placement overlays also use `POST /api/session-catalog/resolve` in
batches of at most 200 exact canonical refs. They never append these resolved
rows to native pagination cursors. Provider/catalog generation changes invalidate
old overlays; the resolver retains missing/protected-session filtering. Native
project deletion receipts retain exact deleted/remaining IDs after regrouping
integration; regrouped folders delete only their displayed canonical members.

