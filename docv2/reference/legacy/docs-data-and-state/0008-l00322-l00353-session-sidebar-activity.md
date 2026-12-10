## Session sidebar activity

The renderer's provider project cache contains only successful project-head and
per-project catalog pages or explicit local updates. It keeps each project's
memory-only desired depth, cursor, loading/error state and retained exact safety
rows; the initial request contains five durable rows per project and no cursor
is followed until the user asks. A failed initial request may show an empty
error placeholder, but does not store it as a valid empty provider catalog.
Request/page deadline handles remain effect-local and are cancelled on provider
changes or unmount. No cursor, depth, timeout or error state is persisted.

`lib/session-turn-gate.ts` remains the one process-memory owner for active
durable session leases. Its sidebar projection and `/api/session/activity`
expose only provider, session id, and acquisition time; they neither persist
state nor scan provider transcripts/catalogs. Quarantines, owner/process ids,
prompts, paths, output, approvals, and credentials remain outside that
projection. The renderer's derived working-key set is local component state and
expires after a short last-good TTL when the read-only route is unavailable.
The route also appends running turn-control-registry turns that already know
their provider session id, because a new session's first turn never takes a
durable lease. Pending sidebar rows for just-sent drafts are renderer-only
state (`usePendingSessionRows`): never persisted, dropped once the catalog
lists the session or 60 s after their draft stream ends.

`turn-endings.json` (in the state directory, untracked, mode 0600) holds at most
512 `{provider}:{sessionId}` markers — `running` with the owning server pid, or
`ended` with a timestamp — written by the turn-control registry for providers
whose activity is observed from a transcript Cortex cannot annotate (currently
Claude). It stores no prompt, path or output. Losing or corrupting it only
disables the stopped/crashed-turn shortcut until the next write; it is safe to
delete.

