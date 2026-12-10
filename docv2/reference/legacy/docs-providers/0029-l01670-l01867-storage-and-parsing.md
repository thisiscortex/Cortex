### Storage and parsing

`lib/engines/codex.ts` recursively indexes rollout JSONL and optional `.zst`
files. It first parses bounded headers to list many sessions cheaply and fully
parses only a small number of recent rollouts. Full normalization is in the pure
`lib/session-transcripts/codex-parser.ts`; `codex.ts` supplies the host-only
filesystem/cache, title, attachment, pricing, change-summary and MCP-UI hooks.
`lib/engines/codex-project.ts` owns the shared catalog/rollout/page project
identity. SQLite cwd values and Windows verbatim paths are normalized before
slug generation; the existing `~/Documents/Codex` Chat grouping applies on
every read path. A genuinely unrelated project slug remains rejected.

**Paginated history segments.** A Codex `thread/revert` (Cortex Rewind, Codex
Desktop's rewind/edit) never edits a rollout. It writes
`rollout-<ts>-<threadId>_<segmentId>.jsonl[.zst]` whose `session_meta.payload`
has `history_mode: "paginated"` and `history_base: {thread_id,
end_ordinal_exclusive, end_byte_offset}`. The thread's history is the base file
before `end_byte_offset` followed by the segment's own records; the base id is a
thread id or an earlier segment id, so segments chain, and Codex only appends
to the newest segment. `lib/engines/codex-history-chain.ts` owns this:
filenames map to their thread (segments are never their own sidebar row, in
both the reader listing and the session catalog, and keep the root prompt as
title), the newest segment is the thread's file (`getSessionFilePath`), and a
chain is resolved with bounded depth, cycle detection, a record-boundary check
at each offset and an ordinal cross-check. The full reader, the page worker,
the fork source and lifecycle repair read a Cortex-owned effective file
`<state root>/codex-effective-history/<home hash>/rollout-effective-<threadId>.jsonl`
(0600): the head's `session_meta`, then each link's records. A growing head is
appended incrementally; any other change revalidates and rebuilds atomically,
and the file keeps the head's mtime for lifecycle leases. Its state is shared
across Next module copies through `globalThis`, so its revision stays stable.
An unresolvable chain degrades to the segment alone and logs
`[codex] history segment chain unresolved` once with the reason. A turn
abandoned in a segmented thread is repaired in the head, never the effective
file. Deleting a session removes the rollout, every segment and the effective
file. JSONL export (`/export?format=jsonl`) uses `getSessionExportFilePath`,
which returns that effective file, so a reverted thread exports its whole
history rather than only the newest segment. A segment without `history_base`
is a whole fresh history and is read in place. `bun run verify:codex-history-segments` covers plain, chained, `.zst`,
base-less, damaged-offset, cycle and ordinal-mismatch fixtures.
The separate transcript worker invokes the generated copy of that pure parser
through a checked descriptor. The generated parser manifest uses exact POSIX
relative paths on every platform; the host validates those portable identifiers
before resolving files with native paths and checking SHA-256. This keeps Windows
history loading compatible with artifacts built on either Windows or macOS.
History-chain materialization decodes `.zst` parents with Node's bounded native
Zstandard implementation when available and retains the existing `zstd` CLI
fallback for older runtimes, so Windows does not require a separately installed
decoder while existing macOS installations keep their current fallback.
Its digest probe returns only a semantic digest,
counts and cache accounting; its internal `read_page` probe reads the same
normalized/provenance cache and returns a 2 MiB-bounded page DTO. That DTO emits
one stable item envelope plus lossless UTF-8 fragments for oversized visible
text, reasoning, serialized tool inputs, or image URLs, with chronological
update positions. Exact same-revision requests coalesce and the worker retains
only its logical normalized LRU, never a transcript body in the host response.
Plain JSONL page sources may be up to 256 MiB. The worker streams their records
with one 16 MiB maximum per complete plain or decompressed JSONL record; larger
records fail closed as `record_too_large`. That finite record ceiling is applied
equally to full, incremental, and zstd reads and is part of parse/cache identity.
The worker also fails closed when the reduced normalized transcript plus
incremental state exceeds its independent 128 MiB cache budget. Compressed
rollout decoding retains its separate 70 MiB ceiling. This separation permits verbose discarded
tool/event records to page without turning the source-file limit into a memory
allocation budget. The normal page path performs no extra full-rollout hash or
generated-artifact directory scan; exact-session SHA-256 preservation checks
belong to explicit verifier/debug runs only.
Protocol v6 uses exact BigInt-derived decimal device/inode IDs for root/file
authority, descriptor checks, cache keys and rotation classification. This
accepts large NTFS IDs without rounding or weakening replacement checks. The
provider's existing file-revision format remains unchanged. Same-revision jobs
coalesce only when their complete root/file capabilities match.
The worker also retains worker-only incremental state. A stable append resumes
at the previous complete-record offset, carries an incomplete UTF-8/JSONL tail
forward, and verifies bounded fixed/tail guards; 64 KiB append verification on a
50 MiB rollout reads no more than the delta plus 256 KiB. A fresh full parse is
used and classified for rewrites, truncation, rotation, compressed input, guard
mismatch, excessive overlap, or incremental failure. Full and incremental
goldens retain message/tool/reasoning/usage/lifecycle/provenance order.
The dedicated page route derives matching rollout/root authority from bounded
metadata and passes only that authority into the worker; the ordinary session
GET remains on its existing full-reader contract. The worker has no host hooks.
The route re-prices the
pure parser's existing token buckets using the same host pricing policy as legacy
reads, and materializes shared attachment/text/local-image policy directly for
unfragmented fields; fragmented selected text/image fields use a bounded
whole-field worker fact and are transformed before being re-fragmented. A
bounded MCP completion candidate is the one exception at the route
boundary: the worker exposes it only as a host-validated update fact, and the
route materializes it into the existing content-addressed MCP-UI reference while
discarding the candidate before JSON serialization. Current Codex rollouts write no
`mcp_tool_call_end`, so the candidate is read from what an `exec` script printed
(`function_call_output` / `custom_tool_call_output`). When truncation cut the
HTML, the candidate is uri-only and resolves through the pointer the MCP-UI cache
wrote while the turn was live; a script that printed no resource leaves no page. A turn's serialized tool
inputs are likewise returned only as a bounded target-item fact, which the route
converts through the same host change-summary policy as legacy reads before the
fact is removed.

The worker's page source also carries only parsed cwd/session plus persisted
active-turn state and bounded open-turn IDs. The route rechecks matching
metadata revision before publishing, resolves a bounded rollout or Codex-index
title, and reconciles lifecycle with the host's provider-scoped owner PID claim
and rollout lease. A recovery write changes the rollout and forces one fresh
initial-page read; cursored reads fail stale. Failed recovery or a compressed
archive remains explicitly unavailable instead of being reported inactive. This
representation has a distinct revision from page generation, so
title/lifecycle/settings changes do not discard complete transcript rows.

Page selection measures the full requested range once when it fits the byte
budget and uses binary search only when it does not, instead of serializing each
growing prefix. Identical in-flight page reads share one worker job, keyed by
complete file/root authority, revision, selector and budgets. Readers cancel
independently; the job cancels when all readers leave. Host reconciliation stays
per request, so title/settings/lifecycle facts are not cached by this mechanism.

Codex-format token headers first use a revision-valid cached rollout or read at
most the final 1 MiB of plain JSONL for an authoritative `event_msg/token_count`.
Partial leading records and concurrent file changes are rejected. Compressed
stores or absent/invalid recent facts retain the legacy reader fallback. Context
GET skips full transcript loading/estimation when provider facts are available;
token semantics and compaction policy are unchanged.

An optional Codex-family cold-open preview reads at most the final 1 MiB of
plain JSONL after the ordinary provider/root authority check. It publishes only
the last visible user turn and subsequent complete records, bounded to 512 KiB.
If a long active turn's user boundary is outside that tail, the preview may use
the most recent complete standalone assistant text record instead; orphan tool
calls/results are not previewed. Missing safe text, compressed files, partial
records, oversized output or file changes fall back to the canonical page path.
The preview is display-only: no
cursor, settings or lifecycle authority is granted. The full worker read runs
concurrently; the bridge publishes only fully resolved windows and gates Send
until the opening request has applied fresh session settings. A source-changed
409 during opening retries at one-second intervals while that navigation lives.
Whole-field reads compute their generation directly, without rebuilding and
fragmenting the entire transcript for each field. Recent field lookups traverse
provenance from the tail and skip non-image items for image requests. Initial
page reads can retry one field-reconciliation race inside the host; revision
validation still rejects mixed page/field generations.
The observer recognizes typed `409 page_cursor_stale`/`page_source_changed`,
refreshes the latest generation and retries older history with its new cursor
once. A pending user request preserves its deeper requested range during that
rebuild. Repeated conflicts/errors remain visible and navigation aborts recovery;
there is no unbounded immediate retry or acceptance of a stale cursor.
One user-requested older-history load may follow up to twelve bounded cursor
pages or eight seconds until it crosses an earlier user-turn boundary. This
prevents fragments, updates and tool calls from consuming one scroll gesture
without visible semantic progress. The renderer exposes same-turn progress and
a Continue fallback when that safety budget is reached; fragment-repair
backfill remains a separate one-page-at-a-time path.
Image whole-field facts can return the private `field_passthrough` certificate
when every image URL in the item is already an HTTP(S), data or `/api/` URL.
These are identity transformations under host image policy: their original
bounded fragments pass through without copying complete data URLs into the
512 KiB materialization budget. Local-file/mixed image sets still require host
policy; no response-size or text-materialization limit is raised.

Important parser rules:

- only actual call event types become tool cards;
- output/status events must not become fake `tool {}` calls;
- `phase` is preserved so `final_answer` remains visible and `commentary`
  remains work detail;
- public `agent_reasoning` summaries become thinking rows, with legacy
  `response_item/reasoning.summary` fallback and turn-scoped cross-format
  de-duplication;
- `task_started`, `task_complete`, and `turn_aborted` provide read-only active
  lifecycle state, including turn-ID handling for forked/multi-agent rollouts;
- hidden environment, recommended-plugin, and repository `AGENTS.md` context is
  not shown as user content or used for session titles;
- token events are normalized into message usage; and
- local file images are proxied through the guarded local-file route.

Portable local-provider forks use the provider's full server-side session read
only during an explicit preparation request. The server rejects an active
parent, binds provider/home/slug/session plus descriptor revision and completed
prefix digest, and stores only visible `{role,text}` history. On the first child
turn, the target receives a budgeted whole-turn excerpt inside untrusted hidden
runtime memory while the current user command remains the actual prompt; later
turns resume the adopted provider session without the bootstrap. A returned ID
is not enough: the route rereads the exact target before publishing the durable
receipt/adoption event. The portable registry covers all seven local engines;
native modes remain disabled until exact-cutoff, child-ID and resume certificates
exist. Fixture 49-pair preparation is not a substitute for per-provider live
source/target certificates. The production source-adapter verifier uses each
real engine (no injected fake engine) against an isolated provider-owned store:
all seven resolve a regular exact source, retain a canary past the 240-message UI
cap, and leave the parent byte-identical. Antigravity forwards `full:true`, uses
the CLI brain JSONL for writable `agy` parents, accepts exact agent/IDE imported
files only as read-only parents, and rejects separator escapes, source symlinks,
and parents currently owned or quarantined by the process turn gate. Live secondary-provider
source and target certificates remain separate readiness-dependent evidence.
The same isolated verifier crosses those real sources with all seven target
identities and proves 49 target-bound bootstrap, exclusive-dispatch and durable
adoption contracts; it does not substitute a synthetic receipt for a live
provider first-send/resume certificate.

