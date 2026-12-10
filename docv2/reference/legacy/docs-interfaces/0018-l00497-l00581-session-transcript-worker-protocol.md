## Session transcript worker protocol

This is an internal `worker_threads` protocol, not an HTTP or renderer API.
The typed host in `lib/session-transcripts/worker-probe.ts` owns one active job
and a bounded queue; every request carries protocol version 6, a host-derived
root/file capability, job/attempt IDs and a deadline enforced by the host.
The worker revalidates the regular file and revision around descriptor reads.
Root/file `dev` and `ino` are canonical unsigned 64-bit decimal strings captured
from BigInt filesystem stats, including on Windows. Numeric, noncanonical and
out-of-range IDs are rejected. Path and opened-descriptor identities are compared
exactly. Existing numeric `fileRevision` tokens remain compatible with provider
readback; they are never sufficient authority or cache keys on their own.
Worker startup data carries only the host-resolved scratch temp-directory path;
no ambient environment or credentials are forwarded, apart from the verifier's
explicit parser-oracle switch. This permits Windows compressed-history scratch
creation even with an empty worker environment.

The host parser manifest (schema 2) requires the builder's exact POSIX relative
source/artifact paths on all platforms. Native path separators are used only for
filesystem access, so Windows does not reject valid portable manifest entries.
Parser/page-contract SHA-256 and regular non-symlink checks remain mandatory;
absolute paths, traversal and alternate manifest separators are rejected.

`type: "read"` returns bounded metadata `{bytes, sha256, lineCount,
fileRevision}`. `type: "parse_digest"` additionally carries the SHA-256 of the
generated parser asset; the worker accepts it only when its static imported ESM
has that digest. Its `parse_digest_result` contains only
`{parserArtifactSha256, normalizedDigest, messageCount, openTurnCount,
sourcePasses: 0|1|2, sourceBytesRead, completeLineCount, cacheState,
cacheBytes, cacheEntryCount, parserInvocationCount, fileRevision}`. A hit has
zero source passes/bytes; an initial/full-fallback miss has two passes, while a
stable append advances worker-owned parser state with one bounded tail pass. Same
`{root/file capability, parser artifact digest, record limit}` requests coalesce in the
host before a descriptor open. Complete plain and decompressed JSONL records are
independently capped at 16 MiB; one byte above that limit fails closed as
`record_too_large`. This record ceiling is not the source-file, decoded-zstd,
normalized-cache, or response budget. The worker's in-memory normalized LRU is
bounded by 128 MiB logical accounted bytes and never crosses this message
boundary. The result's bounded `metrics` object reports RSS, heap, `rawBytes: 0`, maximum line
bytes, normalized/cache bytes, `queueBytes: 0`, cache/full/incremental mode,
append/guard bytes, cumulative append/full counts, and classified fallback
counters. Stable append verifies fixed and tail samples and rereads the previous
partial-record overlap; rewrite, truncation, rotation, oversized overlap,
compressed input, guard mismatch, or incremental failure stays in the worker and
uses a classified full parse. It never contains raw JSONL or normalized messages. A malformed/mixed/
duplicate response or stale revision is rejected by the host as a typed worker
protocol/file error. The test-only synchronization barriers are verifier-only
and are never derived from an API request.

`type: "read_page"` is also worker-only. It derives a generation-bound page
from the cached normalized/provenance parse using a numeric forward or backward
selector (default limit 200, maximum 500). Its `page_result.page` has version,
generation, selector direction, total item/entry counts, `[start,end)`,
`nextStart`, item envelopes, fragments, and update operations. The selector
walks one chronological entry stream: an item envelope appears once, then its
lossless UTF-8 field fragments and later update operations retain their own
positions. Fragment DTOs identify the item, `text`/`thinking`/serialized tool
input/image URL field (and array index when needed), byte offset, total bytes,
and stable fragment ID. The worker reserves envelope space and rejects a first
entry that cannot fit, so the complete worker response never exceeds the
requested 2 MiB ceiling. The qualified Next route derives provider/root/file
authority itself and converts the selector to a checked, revision-bound cursor;
The qualified route host-materializes bounded facts and the mounted renderer
poller consumes the opaque cursor without routing pages through legacy polling.

`type: "read_page_field"` is a separate worker-cache request for one
server-selected `{ itemId, field:"text"|"image_url" }` under the same
provider/home/session/file-revision/parser-artifact identity. It returns the
same parse/cache accounting plus that page generation and either a bounded
whole-field fact, a role-bound `field_too_large` marker, or `null` for an
unknown field. It never transfers a transcript cache or path authority. The
route aggregates bounded facts before it serializes a page, applies host policy
there, and fails closed for oversized user/image fields rather than exposing raw
hidden context; oversized ordinary assistant text remains on the pure history
path.

An MCP completion may carry one host-only `mcp_ui` fact on its positioned update
when its JSON content is at most 512 KiB and has a bounded JSON shape. The fact
is neither raw JSONL nor a cached UI reference. The worker host validates it,
then the route alone calls the existing content-addressed MCP-UI cache and
returns only `{ materialization: { mcpUi: { id, uri } } }`; the raw fact is
removed before the route response. A fact from printed Codex tool output may hold only
`{ type: 'mcp_ui_cached', uri }`, which resolves to a page already in that cache
or to nothing.

