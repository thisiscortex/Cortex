## 16. Git change review

For local Git-backed sessions Cortex can:

- capture a server-owned baseline immediately before provider work and finalize
  an immutable record when the request-level turn ends as done, stopped, or error;
- preserve bounded per-file diffs plus the full Undo patch outside Git object
  reachability, so later turns, commits, restarts, and Git GC do not rewrite history;
- compute tracked, staged, unstaged, and untracked working-tree changes separately;
- show file/addition/deletion totals and inline or split diffs;
- navigate paginated turn history and a chat-wide tool-derived summary;
- list/switch/create branches; and
- close the Git/Turn review directly from its top-right control; and
- preflight and reverse-apply only the selected immutable turn patch to undo it.

Large/binary/untracked directory changes receive bounded placeholders. Tool-
derived change summaries in transcript parsing are a fallback/portable view;
Git baselines are the authoritative local repository diff.

The live `change_summary` stream event attaches a finalized card to the active
turn. Canonical transcript reconciliation preserves that card on the same user
turn even when provider timestamps or row layout replace the live rows. On
reload, Cortex reads bounded history pages back through the oldest mounted
message and hydrates each nonzero baseline into its owning assistant turn. Prompt and
timestamp windows disambiguate repeated prompts; an ambiguous anchor is omitted
rather than guessed onto another turn. Existing live/transcript cards win by
baseline ID, so hydration never duplicates them.

There is no global or always-visible `Last turn changes` card. Every changed turn
owns its card in chronological transcript position; a zero-file turn owns none
and does not hide cards on earlier changed turns. Running baselines never hydrate.
Stopped and failed turns with files remain reviewable on their originating turn;
summary-only zero events leave no empty assistant row or loading dots. Undo marks
only the selected baseline/turn, and stale provider/session responses cannot move
cards across conversations. The durable records survive reloads and app updates;
legacy start-only baselines remain readable in Git history but never qualify for
immutable per-turn cards or Undo.

Split diff fits its review pane without horizontal scrolling. Wide and medium
panes keep Before/After side by side with full-text wrapping; narrow panes move
the file list above the diff, and very narrow panes stack labelled Before/After
cells while remaining in Split mode. Wrapping never truncates source text.

Undo is a working-tree mutation and must preserve unrelated later changes or
fail rather than silently discarding them. Its chat action stays disabled while
a turn owns the session or the exact session route is unresolved; rejection is
shown inside the existing card without dropping keyboard focus. After a
successful Undo, the card marks that immutable baseline undone before its
durable reread, so a transient refresh failure cannot re-enable the mutation.
At a narrow card width the icon/title stay on the first row and Review/Undo move
to a second row as whole labels; font scaling never collapses either label into
single-character columns.

Each file row opens the shared current-file preview on left click; Review is the
only card action that opens change review and, for a Git-backed turn, focuses
the immutable baseline. Right-click, the keyboard Context Menu key, or Shift+F10
opens the shared local file actions menu. Preview retains the card's project
root for path containment and Windows resolution. Tool-derived cards in a
non-Git working directory remain previewable without claiming a Git baseline,
branch or Undo capability. Missing or deleted files report that they no longer
exist instead of guessing a different file or pretending the immutable turn
snapshot is current content.

An accessible close button dismisses only that rendered card immediately. The
dismissal is transient renderer state: it does not edit the transcript or Git
record, and reopening/remounting the conversation may show the card again.

