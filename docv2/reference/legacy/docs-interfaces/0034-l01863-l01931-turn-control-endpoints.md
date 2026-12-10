### Turn-control endpoints

Local macOS Desktop sessions additionally expose
`GET/POST /api/session/[slug]/[sessionId]/external-runtime?provider=claude`.
GET returns `{available,runtime}` with an independent strong ETag/no-store.
The native `runtime` is null until the recognized session's renderer
auto-connects; a pending hook request supplies its permission even without a
native connection or Desktop metadata.
POST accepts `action` (`connect`,
`disconnect`, `open_desktop`, `stop`, `deny`, `allow`, `allow_always`) and an
opaque `controlId` for mutations. Bodies are bounded to 2 KiB. Wrong provider,
Origin or a Cortex-owned turn fail before any action. Stop additionally rejects
invalid identity, expired/replayed receipts and changed native snapshots.
Mutations require the server-only bearer forwarded by the sender-bound Electron
IPC method. `stop`
uses a one-use receipt and the native AXPress; `deny`/`allow`/`allow_always`
take the pending hook request's id as `controlId` and are delivered to the
waiting `PermissionRequest` hook (`confirmed` = delivered, not "Desktop
continued"); `open_desktop` opens `claude://claude.ai/epitaxy/local_<id>`.
`runtime.permission.source` is `hook` (answerable) or `native` (read-only).
The hook itself calls `POST /api/external-session/claude-desktop/permission`
(loopback, per-launch bearer, 64 KiB; 200 + hook JSON for a Cortex decision,
204 for everything else) and the About switch uses
`GET/POST /api/external-session/claude-desktop/hook` (same-origin POST
`{enabled}`).
Hook delivery does not establish execution of an MCP tool requiring explicit
user interaction; the real fixture retained Desktop's own card. A pending hook
also blocks competing Cortex sends when the native document is unavailable.
This separate contract never grants an external process a Cortex `turnId`.
Action responses distinguish requested from confirmed; the frontend must not
infer a stopped process merely from an accepted request. The server-only native
host accepts no browser Origin, requires its per-launch bearer and only performs
Stop. See [Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md) for scope and qualification.

| Endpoint | Purpose |
|---|---|
| `POST /api/session/new/interrupt` | Interrupt a first turn before a persisted session path is available. |
| `POST /api/session/[slug]/[sessionId]/interrupt` | Interrupt an existing session turn. |
| `POST /api/session/new/approval` | Resolve an approval for a first turn. |
| `POST /api/session/[slug]/[sessionId]/approval` | Resolve an approval for an existing session turn. |
| `POST /api/questions/request` | Loopback-only MCP bridge that requests structured input from a registered interactive turn. |
| `POST /api/session/new/steer` | Queue steering for a first turn. |
| `POST /api/session/[slug]/[sessionId]/steer` | Queue steering for an existing session turn. |

The steering request carries the active `turnId`, a `clientMessageId`, and
message text. Ordinary approval-resolution requests carry the approval
identifier and the user's decision; question responses carry the same identifier
and structured answers. Use `lib/steering-api.ts`, `lib/approval-registry.ts`,
and `lib/turn-control-registry.ts` rather than introducing a second registry.

Exact control payloads:

- interrupt: `{ turnId }` -> `{ ok }`; `ok: false` is a harmless already-finished/unknown no-op;
- ordinary approval resolution: `{ id, decision }`, where decision is `allow`,
  `allow_always`, or `deny` -> `{ ok }`;
- question answer: `{ id, answers }`, where `answers` maps each zero-based
  question position to its selected option labels. Every question must be
  answered, a single-select question has exactly one label, and every label
  must be one of that question's declared options; invalid answers return 400.
  `{ id, decision: "deny" }` dismisses a question and resolves it as `null`;
  questions never use remembered grants or Approve all;
- steer: `{ turnId, clientMessageId, message }` -> a receipt containing `ok`,
  `turnId`, `clientMessageId`, `disposition`, and turn-control `state`.

Steering returns `200` when applied natively during the request and `202` when
accepted for queued or interrupt/resume delivery. Duplicate `clientMessageId`
values are idempotent. Empty/oversized input, unsupported Local steering,
finished turns, and concurrent steering transitions use explicit 4xx errors.

