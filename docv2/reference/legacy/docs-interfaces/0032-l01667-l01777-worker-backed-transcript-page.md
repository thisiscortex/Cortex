### Worker-backed transcript page

`GET /api/session/[slug]/[sessionId]/page?provider=codex|meta|local` reads a
bounded page without calling the legacy full transcript reader. `provider` is
required; other local engines return `422 page_provider_unsupported`. The route
derives the exact provider-owned rollout and sessions root from bounded rollout
metadata, verifies that the slug matches that rollout, and gives only that file
and root to the worker. A `.zst` rollout first resolves as a candidate under the
same provider root; the route returns a page only after worker-parsed session and
cwd metadata match the requested session and slug. It accepts `limit=1..500` for an initial request
(default 200), optional `direction=forward|backward` (default forward), or an
opaque `cursor` from a previous page. A backward initial request starts at the
newest entry. A cursor pins
provider, hashed home identity, session ID, file revision, parser artifact,
generation, next selector/direction and page size. Tampering, changing page size,
cross-provider use, source replacement, or a malformed cursor returns
`409 { code: "page_cursor_stale" }`; a matching provider with no matching
rollout returns `404 page_not_found`.

Full worker-page reads return a strong `ETag` and remain `Cache-Control: no-store`.
Observers send `If-None-Match` explicitly; a matching validator returns a bodyless
`304` after checking source/root stat identity, parser artifact SHA, page selector,
title, effective settings and host lifecycle. This path performs no transcript
worker read. Validators retain bounded trusted lifecycle facts, not page bodies;
appends, replacements, settings/title changes, parser updates and stale cursors
cannot reuse a stale representation. `Server-Timing` reports source, authority, worker initialization/read, lifecycle, settings, field materialization, serialization, fingerprint, body hash and validator-store segments on a 200. The first read reuses the worker constructor's validated parser SHA; later reads use the stat-guarded parser revision. HTTP serialization reuses the body already checked against the response byte budget. `Server-Timing` reports `revision` on both
paths and `parse` only on a 200 read. Opening previews retain their independent
200/204 display-only path and parallel scheduling. Navigation/send epochs clear
the renderer validator; earlier cursors still use unconditional reads. Complete
same-generation/representation refreshes retain state and message identity.

Successful responses are `no-store` JSON with this shape:

```json
{
  "schemaVersion": 1,
  "provider": "codex",
  "sessionId": "…",
  "items": [],
  "fragments": [],
  "operations": [],
  "pagination": {
    "direction": "forward",
    "pageSize": 200,
    "totalItems": 0,
    "totalEntries": 0,
    "start": 0,
    "end": 0,
    "nextCursor": null
  },
  "revision": { "fileRevision": "…", "parserArtifactSha256": "…" },
  "generation": "…",
  "metrics": { "rawBytes": 0, "queueBytes": 0 },
  "settings": { "permissionMode": "default" },
  "conversation": {
    "cwd": "/absolute/provider/cwd",
    "lifecycle": { "status": "inactive", "persistedActiveTurn": false },
    "title": { "status": "available", "value": "First user request" },
    "representationRevision": "…"
  }
}
```

The complete route response is capped at 2 MiB. It deliberately returns the
pure parser DTO plus an already-materialized MCP UI cache reference when a
bounded candidate exists. It also re-prices an item's pure token buckets with
the same host pricing function used by legacy reads. For unfragmented fields it
applies the shared user attachment/browser-memory, assistant tool-text, and
local-image policy before serialization; a fragmented field remains pure until
the bounded whole-field materialization contract exists. For a visible turn
whose normalized tool inputs serialize below 512 KiB, the worker adds a
target-item-only change-summary fact; the route passes that fact and its
server-derived cwd through the legacy host summary policy, then removes the raw
fact. Oversized/unserializable turns receive no summary rather than an unbounded
Next-side scan. Legacy GET migration and renderer reassembly are later
session-transcript steps.

`pagination.start/end/nextCursor` address flattened entries, not rendered rows
or complete turns. The renderer therefore may chain bounded cursor responses
for one explicit upward-scroll request until a prior user entry is assembled.
It stops after twelve pages or eight seconds and exposes a local progress state;
this changes no HTTP schema and never lets one response exceed 2 MiB. Plain
JSONL input authority is capped at 256 MiB while normalized worker state remains
capped independently at 128 MiB; `.zst` decoded input remains capped at 70 MiB.
Those limits and the 2 MiB route-response ceiling remain independent from the
16 MiB complete-record ceiling. Exact-session transcript/artifact SHA-256
comparisons are verifier/debug evidence only; the production route does not add
a hash pass or artifact-directory scan.

`conversation` is a host-owned representation, separate from the worker page
generation. Its title comes only from bounded rollout metadata/the cached Codex
thread-name index; a missing title is `{ status:"unavailable" }`, not an empty
invented title. The worker exposes only persisted active-turn state and bounded
open-turn IDs. The host combines those facts with its provider-scoped owner
claim and lease policy: a fresh external turn is `active`, a settled persisted
turn is `inactive`, and an archive or failed recovery remains `unavailable` so
the renderer cannot mistake it for send authority. Recovering a lease-expired
plain JSONL turn appends the provider's terminal event, discards the old page,
and does one bounded initial-page reread; a cursor from the old generation
returns `409 page_cursor_stale`. `representationRevision` changes when this
metadata/settings representation changes without resetting an otherwise
complete transcript generation. The request's `AbortSignal` is propagated to
the worker job; an aborted navigation does not publish a partial/error page or
fall back to the legacy reader.

`generation` remains the cursor/replacement identity and advances with the file
revision. An item's `itemId` deliberately does not include `generation`; it is
bound to provider/home/session/parser plus immutable event/turn/record/byte/
emission provenance. Existing items therefore retain their renderer identity
across an append while changed provenance still receives a different ID.

