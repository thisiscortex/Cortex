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
