# Long-term memory

Memory stores reconciled beliefs with provenance, status, retention and
staleness. Recall injects a bounded project-aware block as untrusted runtime
memory; it explicitly says notes are not verified truth. A corrupt store never
blocks a turn.

Extraction is debounced and best-effort after completed turns. Explicit write/
forget tools use the same reconciliation; forget retires rather than erases.

Owners: `lib/memory/`, `app/api/memory/`, `cortex-skills/memory/`, the
`cortex_context` MCP memory tools.

Verify: memory verifier, context marker/strip tests and real recall without
visible transcript/title leakage.
