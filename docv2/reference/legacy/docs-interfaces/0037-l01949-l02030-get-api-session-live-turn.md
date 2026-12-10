### `GET /api/session/live-turn`

Same-origin UI plumbing, no bearer capability — its `provider`/`slug`/
`sessionId` query params only select a session the caller could already read
through the ordinary transcript route. Always `Cache-Control: no-store`.

Snapshot mode (default `Accept`):

```json
{ "active": false }
```

```json
{ "active": true, "turnId": "…", "provider": "codex", "slug": "…", "sessionId": "…", "state": "running", "oldestSeq": 1, "newestSeq": 42, "partial": false }
```

`partial: true` means body events (deltas/thinking/progress) inside the
retained range have already been evicted; the spine (`turn`, `message`,
`tool`, `approval`, `steer_applied`, `goal`, `auth_required`, `stopped`,
`error`, `done`) is never evicted while the turn is retained.

With `Accept: application/x-ndjson`, the same route streams `LiveTurnEnvelope`
lines (`{seq, turnId, provider, slug, sessionId, timestamp, event}`) from a
cursor given by `from`:

| `from` | Meaning | On a cursor the buffer no longer holds |
|---|---|---|
| `oldest` (default) | Replay everything retained, then follow | Cannot fail |
| `<seq>` | Resume exactly after this sequence | `409 replay_gap` with `oldestSeq`/`newestSeq` |
| `latest` | Attach live from the current newest sequence, no replay | Cannot fail |

`404 turn_not_found` only when neither an active nor a recently terminal turn
exists for that identity. Disconnecting an observer removes only that
subscription — it never calls Stop, aborts the owner request, or resolves an
approval. Use the existing `lib/turn-control-registry.ts` Stop/steer/approval
endpoints for control; this route is read-only.

An optional `turnId` pins stream attachment to the snapshot's request; a
different current request returns `409 turn_changed`. Provider `done` events
remain iteration boundaries. Only the broker's additive
`{type:"turn_finished",state:"done"|"stopped"|"error"}` closes an active reader.
The broker-only `user_message` carries the visible request text/timestamp for
canonical/live reconciliation; it is not written back to provider history.
`approval_resolved` carries the resolved approval id, not its decision/body.
Readers unsubscribe on completion, cancellation, and disconnect.

Implementation: `lib/live-turn-broker.ts` (bounded ~16 MiB/turn, 20,000-envelope
runaway guard, 64 retained turns, 5-minute terminal tail), published from both
`app/api/session/new/route.ts` and `app/api/session/[slug]/[sessionId]/route.ts`
via the shared `lib/session-event-sink.ts` (publish-then-enqueue; a broker
fault never affects the owner's own stream). `lib/session-stream-events.ts`
and `lib/session-stream-reducer.ts` are the shared total event union and pure
reducer both the direct-owner stream and this observer route's replay run
through.

When `CORTEX_COMPUTER_USE_PREVIEW=1`, `tool` and `tool_result` may add a
`computerUse` presentation. Its allowlisted fields are `{action, mode?, phase,
verdict?, code?, preview?}`; `preview`, when present, is only `{id, mimeType,
byteLength, createdAt, expiresAt}`. The exact producer stamps `tool` as running,
and `tool_result` attaches completed/failed presentation to the originating
`toolUseId`. The reducer does not infer computer use from a generic tool name.
Screenshot bytes and raw MCP result text never enter NDJSON or broker state.
For the exact Codex computer-use item, the normalizer accepts either native MCP
content blocks or app-server code mode's bounded flattened CallToolResult text
envelope (`{content:[image,text],isError}`). The latter is unwrapped only after
the exact server/tool identity check; it is not a generic JSON tool-output
event, and the same MIME/magic/size validation applies before caching.
Visual capture presentation may additionally carry
`diagnostic:{incidentId,operationId}`. Both are random UUIDs referencing the
process-memory `computer-use-preview` feature record; they contain no frame or
capture authority. `/api/error-fix/incident?feature=computer-use-preview&operationId=…`
uses the existing trusted Cortex request boundary and can freeze only that exact
record for read-only diagnosis.

`GET /api/session/[slug]/[sessionId]?provider=…&metadata=1` returns
`{cwd, settings}` with `Cache-Control: no-store`, resolving the provider's
canonical directory and effective session settings without reading transcript
messages. Popup controls use this alongside the existing provider model catalog.
Once the provider file is confirmed, this existing-session readback also
creates missing private Cortex session directory metadata without overwriting
an existing record. It returns the same `{cwd, settings}` contract.

