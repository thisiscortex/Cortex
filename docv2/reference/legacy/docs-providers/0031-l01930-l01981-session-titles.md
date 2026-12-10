### Session titles

A rollout carries no title field of any kind, so a Codex session name is
resolved in three steps, Codex-only — no other provider reads any of this:

1. `threads.name` from the newest `<codex home>/state_<n>.sqlite`, which is the
   short name Codex's own app-server generates and its own UI shows. Only
   sessions a person ran in Codex itself have one; headless turns Cortex starts
   leave it null. It is provider-owned internal state with a versioned filename
   and no schema guarantee, so it is opened strictly read-only, scoped to the
   store's own Codex home — keeping the isolated Meta harness on its own index —
   and every failure is silent. `thread/name/set` also appends
   `{id, thread_name, updated_at}` to `<codex home>/session_index.jsonl`; the
   last line for an id outranks `threads.name`, because a rename can reach that
   log while the sqlite column stays empty (seen on a user's working session,
   which then never showed its new name). When the log names a thread whose
   `threads.name` is blank, Cortex fills that column with Codex's own rename
   statement (`UPDATE threads SET name = ? WHERE id = ?`, narrowed to blank
   names) — after each Cortex rename and, off the read path, once per thread
   when a catalog read finds the gap. It never inserts rows, replaces a name or
   touches other columns (`lib/engines/codex-thread-name-repair.ts`).
2. A title derived from the first user message that is not injected context.
   Entries are assembled across reads rather than cut at a byte window: a
   rollout's opening `session_meta`, developer instructions, injected context,
   and `world_state` run past 130KB, and a message carrying a pasted image is
   another ~120KB, so a fixed window used to split that one entry and lose the
   title entirely. The attachment preamble Codex prepends is stripped so the
   title is the request under the "My request" heading rather than the
   boilerplate heading above it.
3. The truncated session id.

The list and the session GET apply the same three steps, so a session reads the
same in the sidebar and in the header it opens into.
`scripts/verify-codex-title.ts` covers these steps.

Session rename uses the pinned Codex 0.154 app-server method
`thread/name/set` with `{threadId,name}` after the normal experimental-capable
initialize handshake. A throwaway isolated-home probe returned JSON-RPC
`-32600` (`thread name must not be empty`) for `name:""`; therefore Codex and
Meta resets are rejected rather than adding a second Cortex title source. Meta uses the same method with
its isolated `META_CODEX_HOME`, credential proxy environment, and blocked
secret set; it never writes the user's Codex index. The thread-name caches and
provider project caches are invalidated before the post-mutation catalog scan.
Local, Grok, Kimi, and Antigravity have no supported provider-native title
write contract, so their session display names remain in Cortex's owner-only
`display-names.json` store.
For an adopted fork, every successful Cortex rename additionally records a
fork-owned `display.json` boolean marker. The marker is not another title source:
it only prevents the sidebar's generated `<parent> (fork)` label from overriding
an explicit rename after native catalog readback collapses `title` and
`derivedTitle`. A supported reset clears it.

