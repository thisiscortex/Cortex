# Session forks and merges

A fork creates an immutable bounded archive and a capability for exactly one
first send to a child provider/session. Draft settings move to the canonical
child only after persistence proof. Merge records link source/target context;
they do not rewrite provider history.

Owners: `lib/session-fork/`, `app/api/session-forks/`,
`app/api/session-merges/`, `components/session-fork/`,
`lib/session-metadata/`.

State: shared fork/merge lineage under `SHARED_STATE_DIR`; provider transcripts
remain in provider stores. Cross-product sharing is limited to this lineage.

Verify: fork source/service/stream/first-send and merge regressions, session
metadata verifier, typecheck, and real cross-provider child readback.

## Displaying inherited history

The inherited prefix is rendered only after the fork's own transcript is loaded
back to its first page (`forkLineagePresentation` in
`components/session-fork/lineage.ts`). Scrolling up loads the fork's older pages
first, then shows the inherited messages and their older pages. Prepending the
prefix to a partial window would hide the unloaded part of the fork between the
parent's messages and the newest page.

A provider transcript holds only a session's own turns. When the source of a
new fork is itself a fork, `lib/session-fork/inherited.ts` prepends the source's
inherited history, so each new archive is flat. Archives published before that
get their missing ancestors prepended on read (status, history pages and the
first-send bootstrap); the stored archive is not rewritten.

The archive holds only role and text. Timestamps and models for rendering
inherited messages live beside it in `message-display.json`
(`lib/session-fork/display-metadata.ts`), written when the fork is prepared. A
fork without that file resolves them from its parent transcript on first
history read; if the parent is gone, its messages render without a date. They
are not part of the archive digest or the first-send context.
