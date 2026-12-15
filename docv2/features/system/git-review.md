# Git review

Git review captures before/after state for a provider turn and presents dirty,
untracked, renamed and binary changes. Undo/baseline actions operate only on
validated repository paths and preserve unrelated user changes. Selecting a deleted
file in the turn card opens that file in change review, where the captured patch
can be shown.

Owners: `lib/git-review.ts`, `lib/chat-change-summary.ts`, Git API routes and
`components/git-review/`.

Branch operations follow the repository's standing policy: current HEAD only
unless the user explicitly requests a branch change.

Verify: typecheck and dirty/untracked/rename/binary repositories, latest-turn
capture and real review/undo boundaries without destructive reset.
