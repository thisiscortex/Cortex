## Transcript rendering contract

Regardless of source, normalized UI messages use `ChatMessage`:

- `role` and visible `text`;
- optional images, thinking, tools, changes, usage, model, phase, and timestamp;
- ephemeral client IDs/steering flags only for optimistic UI state.

For local providers, persisted provider transcripts win after a turn. The
renderer may show optimistic/live rows during work but must reconcile them
without duplicating user messages, losing partial assistant output, or
reordering tool activity.

Session history is continuous in the renderer: all loaded messages are available
by scrolling, with no explicit older/newer page controls. Older provider or fork
archive data is fetched automatically near the top using the existing read
callback/cursor contract. New messages are never hidden behind a renderer page.
Sending from any reading position arms a one-shot return to the live tail, but
the renderer does not scroll the old transcript: it snaps only after the new
optimistic user row has mounted. A composer-collapse resize during the pending
append preserves the exact reading position rather than moving the old rows for
one frame. A real wheel, touch, pointer or keyboard scroll
cancels that pending follow, and ordinary pinned-tail behavior owns later reply
updates.
Worker page materialization preserves the identity of unchanged messages across
prepends and polls, so existing bubble memoization can reuse completed Markdown
and work detail. Changed envelopes/fragments/UI operations rebuild only their
affected messages; a replacement generation still replaces the active window.

For Codex tasks observed from another client, the same persisted-transcript
rule applies during the turn. `Conversation.activeTurn` is advisory provider
lifecycle state; it is not evidence that Cortex owns a controllable process.

Completed assistant turns show the final answer as primary content and collapse
work detail. The collapsed `Worked for ...` row is one compact line containing
duration and work counts only. Token/cost and model attribution appear after
the user expands it, alongside chronological tool/reasoning detail. Multiple
model values in one grouped turn remain chronological and de-duplicated. If a
provider adds new phases, model fields, or item types, update both its parser
and `ChatView` classification rules.

The read-only session export route operates on this normalized model rather than
copying raw provider files. It explicitly requests full history from the engine,
so Antigravity, Grok, and Kimi bypass their 240-message interactive UI windows
only for export; ordinary session reads keep those responsiveness caps.
Full-session and single-turn Markdown/JSON exports
preserve visible event chronology, redact common credentials and hidden runtime
wrappers, omit provider-private reasoning and embedded media bytes, and disclose
when a provider parser does not expose tool-result payloads. The source transcript
remains authoritative and unchanged; an active last turn remains an explicitly
partial assistant update rather than being relabeled as a final answer.

