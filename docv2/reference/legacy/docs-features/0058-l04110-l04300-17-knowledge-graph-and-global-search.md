## 17. Knowledge Graph and global search

The Knowledge Graph indexes conversations, source code, documents, commits, and
pull requests into typed entities and weighted relationships. Default entity
types include technologies, features, components, people, bugs, decisions,
APIs, projects, and files, while LLM extraction may introduce normalized custom
types.

Full build pipeline:

1. index bounded source documents;
2. extract entities heuristically or with optional bounded LLM enrichment;
3. build deduplicated nodes and co-occurrence/other edges;
4. write Markdown notes into the Obsidian vault; and
5. parse the vault for search/visualization.

The Obsidian notes are the persisted source of truth and may be manually edited.
A lock prevents conflicting builds/updates.

After local turns, heuristic incremental sync writes an immutable turn note.
The manual “Sync via LLM” action re-extracts a whole conversation with its own
provider and uses a contribution ledger so repeated sync does not inflate
mention counts.

The per-conversation graph button builds a standalone vault for just the open
conversation. Its result is cached on disk against a fingerprint of the messages
already folded in, and a background sync after each completed turn keeps an
already-built conversation graph current. That sync is incremental: it extracts
only the messages added since the last sync, in chunks sized to the extractor's
document limit, and appends each chunk's entities as its own segment. A segment
is also the co-occurrence window — two entities are linked because they were
discussed in the same stretch of the conversation, and an edge's weight counts
how many stretches that happened in. (Treating the whole transcript as one
document instead produced a complete graph: every entity joined to every other,
which carries no information.) The in-app view keeps the strongest links only,
ranked by weight and then by how prominent the two entities are. A rewritten
history, an extractor change, or “Rebuild” falls back to a full pass. LLM
extraction always runs on the provider's cheapest tier (Claude Haiku, or Codex's
mini/nano) rather than the user's chat model, since it fires automatically after
every turn. It runs on a background-sized timeout rather than the interactive one,
and a chunk that fails is retried once when a graph is already on screen; a
failure that survives that is reported to the user with its reason instead of
silently degrading to the heuristic. Each sync
spends a bounded number of extraction passes, so a long backlog is folded in
across several syncs rather than in one expensive burst; the leftover keeps the
cache marked stale until it is caught up. Opening the graph never blocks on
extraction: it answers from the cache even when the transcript has moved on,
then swaps in the fresh graph once the refresh behind it lands, so a click never
queues behind a running extraction. While a turn is still in flight the
transcript keeps moving, so opening the graph reports the staleness but starts
no extraction — the post-turn sync covers it. Only a conversation that has never
been graphed has to wait, and “Rebuild” forces a fresh extraction. Which extractor
runs — the offline local parser or the session's provider LLM — is chosen in
Settings → Knowledge → Knowledge graph. The local parser combines a curated technology
dictionary and code-shaped patterns with domain-agnostic concept detection
(multi-word proper nouns, acronyms, recurring capitalised terms), so prose about
subjects the dictionary has never heard of still produces a graph. Conversations that were never graphed are not synced
in the background.

The Knowledge Graph view provides entity search/context and a bounded 2D force
graph. Entity names are canvas-rendered beside their nodes and remain attached
through simulation movement, pan, zoom, and drag, but only the hovered entity's
label is shown. The layout uses additional repulsion and longer links to prevent
dense clusters from collapsing into overlapping targets. Each circle has a
small invisible pointer margin, making direct selection easier without taking
pointer ownership away from a neighboring node. Selecting a node in the shared
overview searches it in place;
selecting a node in the per-conversation popup replaces the graph inside that
popup with the shared Knowledge Graph entity context, and its back action
returns to the conversation graph without closing the popup. Related-entity
selection and the popup's persistent entity search bar stay in the same popup.
Global Search (`Cmd/Ctrl+Shift+F`) queries openable local conversation documents and side-chat
sources in separate sections. Each local result names its folder as the sidebar
does: a session moved into another folder shows that folder, otherwise its
project's current name, and a project known only by its raw slug shows none.
Every section marks the query in result titles, excerpts and folders, and a local
result's excerpt starts near its first match instead of at the document's start.
Local results open back in the correct source/provider session; ChatGPT, Claude.ai, Gemini, and Grok.com results open
the matching floating side chat. ChatGPT and Claude.ai use their account-backed
search routes, while Gemini and Grok.com use the same bounded recent-window plus
opened-body search as their side-chat popup.
Each web result shows its last-updated date and an excerpt centred on the match
(ChatGPT's search returns the whole matching message, so the server windows it
around the query rather than clipping its start). ChatGPT and Claude.ai results
also have **See more**, and so do synced local results (the transcript comes from
`/api/session/<slug>/<id>?provider=`): it loads that one conversation and lists
every message containing the query (up to 20, oldest first) with date, role and
marked excerpt; picking one opens the conversation. Local and web rows share one
component (`GlobalSearchResultRow`) and one meta line, "date · detail" (session
id for local, match kind for web).
Picking a match (a **See more** line, or a ChatGPT result's own excerpt) opens the
conversation and scrolls to that message: Global Search puts a reveal request in
the shared store (`lib/stores/slices/message-reveal-slice.ts`) and the view that
owns the conversation (`ChatShell` for local sessions, `WebConversationPopup` for
web chats) consumes it through `useMessageReveal`. The target is found by
letter/digit-normalised text plus how many later messages repeat it, never by
index, because a paged local transcript only holds a suffix; while it is not
loaded the hook reads older pages (bounded) and then smooth-scrolls to the row and
flashes it. When older pages have to be read, `MessageRevealCover` hides the
conversation behind a centred spinner (no visible page-by-page loading) and the
view jumps instantly to the message before revealing. A request for a conversation that never opens expires after 30 s.
While Global Search is open, its overlay hides the embedded native browser view
so the page cannot cover the search palette or intercept its clicks. Closing
search releases that occlusion; the browser returns when no other overlay hides it.

An authorized active local-agent turn can use the existing `cortex` MCP for
`conversation_search` and `conversation_list`. Local search reads the openable
Knowledge Graph conversation index; local listings use the provider session
catalog. ChatGPT and Claude.ai search account conversation indexes. Gemini and
Grok.com MCP search covers titles in the current 100-conversation window; the
renderer-only opened-body cache is unavailable to the host tool. Results report
each source's coverage and failure separately. History reads cover the four web
sources and read-only Cowork; source login/desktop requirements still apply.

`transcript_read` reads the complete normalized local source (all seven providers)
or a web/Cowork transcript and exports bounded JSON or Markdown content fragments.
Concatenating pages reconstructs the sanitized export. Cursors bind the exact
source and content snapshot and fail explicitly when stale. Existing export
redaction, chronological events and field caps apply; private reasoning, hidden
runtime wrappers and embedded media are omitted. `subagent_list` and an optional
`agentId` on `transcript_read` expose Claude/Codex/Meta child history without
granting send/Stop control.

`fork_create`, `conversation_import`, `merge_create` and `merge_discard` use the
existing conversation workflows after exact approval, including in Full mode.
They return operation receipts for `conversation_operation_status`. A fork
creates an immutable inactive-parent draft, with optional `forkPoints` selection
from the local JSON transcript; it does not start/adopt a child or copy a folder.
Use `session_handoff` for the current active chat. `fork_read` reports draft,
adoption or reconciliation state and portable history. Import archives the four
web sources into an exact existing-or-new project target or a parent directory and returns
completeness/report without starting a CLI turn. Merge stages newly completed
same-folder child turns for the parent's next turn; it performs no Git merge.
Readback reports consumed only when the parent history already confirms it.
`merge_list` reports pending/consumed receipts, and discard only removes pending
data. Existing active-source/child, adoption and safe-directory guards remain.
Stable request ids deduplicate retained receipts; an unknown/unavailable receipt
is never success and must not be automatically retried. See
`bun run verify:conversation-mcp` for the isolated stdio/HTTP/owner-service gate.

Fork inherited history is restored and extended with server-owned backward
cursors. Cold open reads the newest byte-bounded archive page; each upward
gesture prepends the preceding page while preserving the already-rendered row
objects and scroll anchor. The renderer never infers a cursor from message
counts, so a 64 KiB page truncation cannot repeat or strand history. A single
portable message may use up to the independent 2 MiB hard response cap.

An active resumable typed session can fan work out through
`session_delegate_start`, wait with `session_delegate_wait`, and read ordered
final answers with `session_delegate_read`. One mandatory approval covers one
to ten fresh local-provider child sessions; at most three provider processes run
at once per delegation level and the rest stay queued (a queued task can be
cancelled and never starts). Read tasks run in parallel up to that limit; tasks
marked `write` share the parent cwd and run sequentially after the reads. Cwd,
model, reasoning and permission policy are host-derived. Children receive no
Computer, Obsidian, browser or App MCP capability. They do get their own Cortex
MCP, bound to the child's turn id and limited to reading Cortex state plus
delegating once more (two levels below the parent, 25 tasks across the tree);
they cannot change sessions, folders or settings, start a Council or use the
browser, and their approval cards appear on the parent turn titled
`[subagent level N]`. Parent Stop cancels unfinished children at every level.
A whole-batch read cuts each answer to its share of one response
(`answerTruncated`); `session_delegate_read` with `taskId` returns one whole
stored answer. Antigravity is the local Gemini-backed provider; Gemini web is
not an executor. Receipts, like Council receipts, are stored on disk without
prompts: a finished batch and its `clientRequestId` survive a restart, while
work that was in flight becomes failed `host_restarted`, never success. Verify
with `bun run verify:session-delegation` and `bun run verify:subagent-cortex-access`.

`session_open` accepts an exact local provider/slug/session identity and an
optional `workspace` or `popup` surface. It validates that the provider can read
the session, then asks a private Electron loopback host to reuse the existing
workspace cold-open or one-window-per-identity popup owner. The tool never
accepts a URL, title, cwd or path, and never sends/resumes the session. Its
`accepted` result confirms native dispatch, not transcript health; ordinary
session GET/page readback owns the visible load result and recovery card.

`session_draft_open` opens a blank provider draft in the main workspace without
sending or creating provider history. Its optional cwd must already be an
absolute directory. Draft popups remain intentionally unsupported; after the
first turn creates a durable identity, `session_open` can open that session in a
regular popup. `session_rename`, `session_pin`, and `project_rename` reuse the
same native/display-state owners as the sidebar and return refreshed readback.
`session_rename({name})` queues a rename of the current chat: an attached
Cortex window shows the new title immediately, and the server applies the real
rename when the turn ends, even if the window disconnected, switched chats, or
the turn was voice/popup driven. The exact
`{provider,slug,conversationId,name}` form remains immediate and still requires
an inactive target. A first turn that never got a durable identity reports the
rename as failed rather than guessing a session.

