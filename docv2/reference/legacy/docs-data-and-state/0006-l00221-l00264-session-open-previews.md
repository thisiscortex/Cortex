## Session-open previews

Worker-backed session history is renderer-memory only, keyed by the session read
URL (provider/slug/session, with page/cursor parameters removed). The assembled
loaded window and its oldest opaque cursor are retained for up to eight sessions,
under a 32 MiB estimated body-cost budget (not a measured total-heap ceiling).
Accounting covers UTF-16 DTO/fragment bodies, wrapper allowances and newly
materialized fragmented fields; ordinary message fields share their DTO values
and are not charged again as a second complete body. Immutable stored items
reuse materialized message objects through weak-key caches, and an unchanged
page state reuses its snapshot. Fragment/envelope/MCP-UI replacements invalidate
the affected item; weak keys do not extend an evicted state's lifetime.
There is no time expiry while resident. Up to 64 small loaded-range hints survive
body eviction, so a return automatically rereads the previously requested range.
Source generation changes stage a fresh range before replacing visible history;
generations are never merged. An automatic backfill can overshoot the range by
one bounded page, without advancing the sticky requested boundary each refresh.
If a live poll races automatic backfill, the older read waits for that poll and
then continues with the current cursor. An unchanged poll must not strand the
staged range until another source revision arrives. Navigation cancels this
pending ownership so the previous conversation cannot fetch or publish later.
Cached content is display-only; fresh readback and settings are required for Send.
No transcript copy is written to localStorage or disk; app reload clears these
caches. The older four-page/60-second opening-preview cache remains a fallback
only until an assembled history is available.

The older-history progress record (`loading` or safety-budget `limited`, pages,
flattened entries, rendered messages and crossed user turns) is React memory
owned by the worker observer. It is cleared on navigation/reload and never
written to provider files, Cortex state, renderer localStorage or the history
body cache. It carries counts only, not transcript text or tool input.

The main chat additionally keeps a process-local conversation-view owner
`{key, epoch}` beside its React chat value. It is neither persisted nor sent to
providers. Real navigation increments the epoch; explicit draft adoption may
retain it while replacing the provisional key. History, live-tail consumers,
worker snapshots and late async writers render/update only for that exact
owner, while provider transcript files remain the durable source of truth.
`workerPageRequest.ts` additionally shares pending identical renderer GETs and
buffers their response until complete, keeping each reader's cancellation
independent. It stores no completed-response cache. The renderer's
`transcriptReady` flag means complete canonical readback plus fresh settings,
not a preview or permission to Send, and is reset on navigation.

