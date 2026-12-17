# Long-term memory

Memory stores reconciled beliefs with provenance, status, retention and
staleness. Recall injects a bounded project-aware block as untrusted runtime
memory; it explicitly says notes are not verified truth. A corrupt store never
blocks a turn.

The block rides the user message, which Claude and Codex persist. On a resumed
turn of either provider `lib/memory/delivered.ts` reads the transcript and sends
only the beliefs the current context does not already hold, so a compaction, a
rewind or a reworded belief sends them again. An unreadable transcript sends the
whole block. Typed turns and voice executor handoffs both do this. Other providers receive the whole block every turn.

Extraction is debounced and best-effort after completed turns. Explicit write/
forget tools use the same reconciliation; forget retires rather than erases.

Owners: `lib/memory/`, `app/api/memory/`, `cortex-skills/memory/`, the
`cortex_context` MCP memory tools.

Verify: memory verifier, context marker/strip tests and real recall without
visible transcript/title leakage.

Attached browser context rides the same hidden block. The renderer withholds
context a chat already received (background network traffic does not count as a
change) and sends it as `heldBrowserMemory`; the resume route attaches it again
when a Claude or Codex conversation no longer holds it, such as after `/compact`.
