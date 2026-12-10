### Context status and compression

The worker page GET also accepts `preview=1` without `cursor` for optional
cold-open display data. It returns `{ kind:"opening-preview", messages,
revision }` with no-store, or 204 when a safe bounded preview is unavailable.
It uses the same provider/root lookup and accepts no caller filesystem path.
There is no page cursor, settings or lifecycle authority in this response;
the normal page request must still run and reconcile the full contract.
On initial canonical `409 page_source_changed`, the renderer keeps its preview
and retries until navigation is cancelled or a non-race response arrives.
The host may first retry one initial field-materialization race immediately.
The live observer preserves typed error status/code: a stale older cursor gets
one latest-generation read followed by a retry using that generation's cursor,
not repeated submission of the rejected cursor. Previously loaded coverage and
the requested next older range remain staged until revalidated; repeated
conflicts still surface as read failures. These retries share navigation/send
cancellation and do not change the HTTP cursor/revision contract.

Local Claude session GET now includes `revision`/advisory `activeTurn`, enabling
conditional one-second observation. A concurrent external Claude writer causes
ordinary session POST to return 409 with `code:"external_session_active"` before
dispatch; the renderer preserves the unsent draft like other turn conflicts.
This is not a cross-process mutex or authority to stop that external writer.
A finished manual `/compact` does not count as an active turn: its rows end
with command output, not a model reply.

Legacy session GETs can return an unchanged inactive Codex/Meta/Local/Claude
representation from a process-wide serialized byte cache, using the same ETag
inputs as canonical readback. Hits skip the engine reader and JSON serialization;
revision/title/alias/settings/page-selector changes invalidate reuse. Active
turns and compaction bypass caching. The cache retains and serves raw JSON bytes
under a 64 MiB/256-entry budget and rejects bodies above 4 MiB. Larger bodies use
canonical readback without retention. The route adds no `Content-Encoding` or
`Vary: Accept-Encoding`. Responses remain `Cache-Control: no-store`, and
conditional hits still return bodyless 304. PATCH settings, PUT name and DELETE
release the matching entry. Errors and runtime/metadata/file-path responses do
not enter this cache. Response schemas and continuous history are unchanged.
Larger plain JSON DTOs stream with backpressure instead of creating one huge
host string. A conservative upper bound retains native serialization for small
responses. The wire JSON fields/order are unchanged, including complete large
text/tool/image fields. Cancelling delivery releases the encoder and buffered
prefix; it does not stop a provider turn. No new provider reader or response
size cap is introduced.

GET requests provider context facts before reading a full conversation. For
Codex-format stores this can use a validated cached rollout or bounded plain-JSONL
tail; missing/compressed facts retain the legacy full-reader fallback. A valid
provider result bypasses transcript loading and fallback token estimation.
The response schema and POST compaction/approval contracts are unchanged.

The private worker field-fact protocol additionally accepts
`{type:"field_passthrough",itemId,role,field:"image_url"}` only for image items
whose URLs are all already unchanged by host policy. No image body is carried
in that fact; normal byte-bounded fragments still carry the content. The host
validates the exact fact shape, generation and requested item/field before
accepting it. Text and local-file URL facts retain existing limits/policy.

`GET /api/session/[slug]/[sessionId]/context?provider=<EngineKind>` returns a
bounded context-window indicator and whether manual compression is available:

```json
{
  "provider": "codex",
  "sessionId": "…",
  "context": {
    "usedTokens": 12000,
    "limitTokens": 128000,
    "source": "transcript-estimate",
    "canCompact": true,
    "automaticCompaction": true
  }
}
```

`source` is `provider` only when the engine reports token usage. Codex and Local
read the latest rollout context record when available; otherwise the values are
a bounded visible-transcript estimate, which the renderer marks with `~`. `POST` to the same route
accepts an optional bounded `{ "provider": "…", "focus": "…" }` body and
returns `{ ok, provider, sessionId, context }` after the native operation
finishes. It returns `422` with `context_compaction_unsupported` for
Antigravity, `409` with `turn_in_progress` or
`context_compaction_in_progress` when state would race, and preserves a
provider-specific error code when the native command fails. The operation is
not an NDJSON turn and does not create a Cortex user/assistant message pair.

