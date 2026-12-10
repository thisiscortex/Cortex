### Crucix App Store boundary

Crucix follows Store card -> `/api/appstore/install` ->
`lib/crucix-installer.ts` -> pinned upstream checkout. Cortex does not patch the
AGPL checkout; `.env` is the only managed file inside it. A detached
`scripts/crucix-supervisor.js` owns the worker, restart backoff, private PID/log
state, secret-scrubbed environment, and browser-open suppression. The checkout
uses a non-dot-prefixed application-data path because upstream dashboard file
serving rejects paths with dot-prefixed components.

The runtime call path is Crucix loopback HTTP/SSE -> merged `data.newsFeed`
plus direct `data.tg.urgent`, `data.tg.topPosts`, and `data.who` arrays ->
`lib/crucix-bridge.ts` -> URL/hash-deduplicated news point events in
`lib/crucix-events.ts` ->
`lib/crucix-dispatcher.ts` -> ordinary new/resumed local-session routes ->
provider CLI transcript. Direct OSINT ingestion prevents the capped ticker from
crowding Telegram/WHO items out. The first observed combined snapshot is persisted as a
no-fire baseline. Source-health, collector, macro, and count deltas are not
dispatcher inputs. The bridge records the origin of the actual inbound Next
request; the dispatcher never guesses a port. A new subscription has no
conversation until its first new ticker item, which creates a dedicated cwd
under the Crucix workspace and persists the returned slug/session ID for reuse.

`lib/crucix-turn.ts` renders the originating sweep's market snapshot once per
turn (indexes, crypto, commodities, rates/credit, and VIX), followed by bounded,
single-line, fence-sanitized title/post text, identifier-sanitized provenance,
timestamps, and credential-free validated
HTTP(S) URL when available. Complete raw feed objects are bounded,
JSON-serialized, fence-sanitized, and also delivered as runtime memory.
The per-subscription permission mode is sent explicitly to both new and resumed
session routes; unattended approval requests outside Full mode are denied.

