## Local agent turn flow

New and existing local sessions intentionally converge on the same pipeline.

1. The composer builds a JSON or multipart request with message, provider,
   model, reasoning, hidden runtime memory, system guidance, attachments, and
   per-session tool toggles.
2. `app/api/session/new/route.ts` or
   `app/api/session/[slug]/[sessionId]/route.ts` validates and normalizes it.
3. The route resolves the live model catalog, registers an approval scope and
   active-turn controller, and emits a `turn` NDJSON event.
4. `lib/goal-loop.ts` handles `/goal` commands and possible continuation turns.
5. `lib/controlled-turn-runner.ts` runs the provider and coordinates Stop or
   steering transitions with `lib/turn-control-registry.ts`.
6. The selected `Engine` spawns or speaks to its provider, reporting text
   deltas and structured message/thinking/tool events.
7. After provider execution is accepted, the route starts supplementary Git
   capture. Its request-level `finally` finalizes an immutable done/stopped/error
   record before lease and live-broker cleanup; stream disconnect is not a turn end.
8. The route sends NDJSON to the renderer. Approval and auth failures are
   in-band once streaming starts; finalized Git turns add `change_summary`.
9. On completion, the renderer refreshes the persisted transcript, reconciles
   optimistic/live rows, retains an exactly matched live change card, and triggers
   incremental Knowledge Graph capture. Durable Git history is read from Cortex
   state rather than reconstructed from the current working tree.

The HTTP request stream remains open across interrupt-and-resume steering and
`/goal` continuation. Do not implement either as concurrent ordinary POSTs.

