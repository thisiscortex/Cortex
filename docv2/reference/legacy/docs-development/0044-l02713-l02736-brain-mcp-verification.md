## Brain MCP verification

`bun run verify:brain-mcp` runs isolated strict-contract, build/media lifecycle,
preference migration, domain/revision and authenticated-route checks.
`bun run verify:brain-mcp:ui` mounts the real preference hook in disposable hidden
Electron and verifies delayed-read/mutation ordering plus shared-job discovery,
queue/cancel, reload recovery, phase/error display state and selection boundaries.
`bun run verify:brain-mcp:live`
is opt-in: it runs real Codex compilation and public YouTube ingestion through the
authenticated MCP route, using temporary Brain/preferences state that it removes.
It needs working Codex authentication and network access. Keep physical packaged
UI, actual transcription and canonical provider-session selection proof separate.

If the Cortex host exports `TURBOPACK=1`, run the standard source build with
`env -u TURBOPACK -u IS_TURBOPACK_TEST NODE_ENV=production bun run build`.
The inherited selector can mix a webpack source build with Turbopack runtime
behavior; the Brain MCP verification observed a `/404` default-document prerender
failure until these host selectors were removed. This command is a source check,
not a distribution or release workflow.

`verify:brain-mcp` also captures the actual compiler inference prompt and checks
that valid 200–499 character transcripts are retained, including a short first
source followed by longer sources, while enforcing the 180,000 character budget.

