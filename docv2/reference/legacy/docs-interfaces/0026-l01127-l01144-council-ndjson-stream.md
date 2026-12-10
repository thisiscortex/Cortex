## Council NDJSON stream

`POST /api/council` (`app/api/council/route.ts`) accepts `{ query }` and streams
`application/x-ndjson` `CouncilStreamEvent`s (`lib/council/types.ts`), one JSON
object per line, mirroring the session stream contract. Event order per run:
`roster` → interleaved `stage1_delta`/`stage1_done`/`stage1_error` (one member
each) → `stage2_delta`/`stage2_done` (rankings + aggregate + `labelToMemberId`,
which is what reveals anonymized member identities to the client) → `stage3_delta`
then `stage3_done` (chairman) → terminal `done`, or `error`. Every stage runs a
sessionless one-shot `getEngine(kind).runTurn` on a **local** provider; a client
disconnect aborts all in-flight turns. `GET /api/council` returns the resolved
roster (`lib/council/config.ts`) for a pre-run preview. The council event union
is owned jointly by the route and `components/CouncilView.tsx`.
The `council_*` MCP tools reuse the same roster/run/cleanup owners but replace
the renderer NDJSON stream with a bounded operation receipt. A mandatory Allow
card names the exact roster/question before any provider turn starts; cancel
aborts the shared signal and cleanup still removes temporary sessions.

